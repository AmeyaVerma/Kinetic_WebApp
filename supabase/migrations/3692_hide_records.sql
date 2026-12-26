-- A second run stops here and changes nothing; 3692_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3692 and signature = '(done)') then raise exception '3692 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3692 (C8): removed with a reason instead of deleted, RKS and Kinetic (switch hide_records): freight rate lines and containers, SOA extras, slot rates and NVOCC charge lines. hide_record moves the
-- whole row, and what hangs on it, into removed_records in one step; put_back_record puts it back under the same id. The working tables stay as they are, so every count, total and check is right by itself.
-- The rights are those of today: containers, SOA extras and NVOCC charges are for Admins, slot rates for who sees profit, rate lines for the rates right. Table removed_records stays after an undo.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3692: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3692, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create table if not exists public.removed_records (id uuid primary key default gen_random_uuid(), tenant_id uuid not null, kind text not null, record_id uuid not null, parent_id uuid, name text, record jsonb not null, kids jsonb not null default '{}',
  removed_by uuid, removed_by_name text, removed_at timestamptz not null default now(), reason text not null, put_back_at timestamptz, put_back_by uuid, put_back_by_name text);
create index if not exists removed_records_parent_idx on public.removed_records (tenant_id, parent_id, kind) where put_back_at is null;
alter table public.removed_records enable row level security;
revoke all on public.removed_records from public, anon, authenticated;

create or replace function public._hide_may(p_kind text, p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select p_tenant is not null and p_tenant = public.auth_tenant_id() and public.feature_on(p_tenant, 'hide_records') and not public._portal_fenced() and case p_kind when 'rate_line' then public.is_admin() or public.can('rb.rates.use')
    when 'container' then public.is_admin() when 'soa_extra' then public.is_admin() when 'charge' then public.is_admin() and public.kl_tenant(p_tenant) when 'slot_rate' then public.kl_tenant(p_tenant) and public.kl_sees_profit() else false end $function$;

create or replace function public.hide_record(p_kind text, p_id uuid, p_reason text) returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); r jsonb; k jsonb := '{}'; v_parent uuid; v_name text; v_id uuid; v_n int;
begin
  if not public._hide_may(p_kind, v_t) then raise exception 'You have not been given permission to remove this.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 10 then raise exception 'Say why it is removed, in at least 10 letters.' using errcode = 'check_violation'; end if;
  if p_kind = 'rate_line' then
    select to_jsonb(x), x.ff_shipment_id, x.item_name into r, v_parent, v_name from public.ff_rate_lines x where x.id = p_id and x.tenant_id = v_t for update;
    k := jsonb_build_object('costs', coalesce((select jsonb_agg(to_jsonb(c)) from public.ff_rate_costs c where c.rate_line_id = p_id), '[]'));
  elsif p_kind = 'container' then
    select to_jsonb(x), x.ff_shipment_id, coalesce(nullif(x.container_no, ''), 'Container without a number') into r, v_parent, v_name from public.ff_containers x where x.id = p_id and x.tenant_id = v_t for update;
    if exists (select 1 from public.soa_dd d join public.soa_months m on m.id = d.month_id where d.container_id = p_id and m.status in ('Finalised', 'Completed')) then raise exception 'This container is on an agent statement that is already approved. Reopen the statement first.' using errcode = 'restrict_violation'; end if;
    k := jsonb_build_object('marks', coalesce((select jsonb_agg(to_jsonb(m)) from public.ff_container_activity_marks m where m.ff_shipment_id = v_parent and m.container_no = r ->> 'container_no'), '[]'),
      'repairs', coalesce((select jsonb_agg(to_jsonb(c)) from public.ff_container_repairs c where c.container_id = p_id), '[]'), 'dd', coalesce((select jsonb_agg(to_jsonb(d)) from public.soa_dd d where d.container_id = p_id), '[]'));
  elsif p_kind = 'soa_extra' then select to_jsonb(x), x.agent_id, x.narration || to_char(x.month, ' (Mon YYYY)') into r, v_parent, v_name from public.soa_agent_extras x where x.id = p_id and x.tenant_id = v_t for update;
  elsif p_kind = 'slot_rate' then select to_jsonb(x), null::uuid, concat_ws(' ', x.slot_partner, x.pol, 'to', x.pod, x.box_type) into r, v_parent, v_name from public.kl_slot_rates x where x.id = p_id and x.tenant_id = v_t for update;
    k := jsonb_build_object('used', coalesce((select jsonb_agg(c.id) from public.kl_booking_slot_costs c where c.rate_id = p_id), '[]'));
  elsif p_kind = 'charge' then select to_jsonb(x), x.booking_id, x.charge_name into r, v_parent, v_name from public.booking_charges x where x.id = p_id and x.tenant_id = v_t for update;
    k := jsonb_build_object('used', coalesce((select jsonb_agg(c.id) from public.kl_booking_slot_costs c where c.charge_id = p_id), '[]'));
  end if;
  if r is null then raise exception 'It is not there any more. Someone may have removed it already.' using errcode = 'no_data_found'; end if;
  insert into public.removed_records (tenant_id, kind, record_id, parent_id, name, record, kids, removed_by, removed_by_name, reason)
    values (v_t, p_kind, p_id, v_parent, left(v_name, 120), r, k, auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()), left(btrim(p_reason), 500)) returning id into v_id;
  -- the checks of each table run here as on every change: a closed booking, an approved statement, the rights
  if p_kind = 'rate_line' then delete from public.ff_rate_lines where id = p_id; elsif p_kind = 'container' then delete from public.ff_containers where id = p_id; elsif p_kind = 'soa_extra' then delete from public.soa_agent_extras where id = p_id;
  elsif p_kind = 'slot_rate' then delete from public.kl_slot_rates where id = p_id; else delete from public.booking_charges where id = p_id; end if;
  get diagnostics v_n = row_count;
  if v_n <> 1 then raise exception 'It could not be removed. Nothing was changed.' using errcode = 'restrict_violation'; end if;
  return v_id;
end $function$;

-- one or more kept rows back into their table, every column but the ones the database works out itself (ff_rate_lines.amount)
create or replace function public._put_rows(p_table regclass, p_rows jsonb, p_skip_known boolean default false) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_cols text := (select string_agg(quote_ident(a.attname), ', ' order by a.attnum) from pg_attribute a where a.attrelid = p_table and a.attnum > 0 and not a.attisdropped and a.attgenerated = '');
begin
  execute format('insert into %s (%s) select %s from jsonb_populate_recordset(null::%s, $1)%s', p_table, v_cols, v_cols, p_table, case when p_skip_known then ' on conflict do nothing' else '' end) using p_rows;
end $function$;
create or replace function public.put_back_record(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); x public.removed_records%rowtype; n int; v_no int;
begin
  select * into x from public.removed_records where id = p_id and tenant_id = v_t for update;
  if not found or not public._hide_may(x.kind, v_t) then raise exception 'You have not been given permission to put this back.' using errcode = 'insufficient_privilege'; end if;
  if x.put_back_at is not null then raise exception 'It is already back.' using errcode = 'restrict_violation'; end if;
  if x.kind = 'rate_line' then perform public._put_rows('public.ff_rate_lines', jsonb_build_array(x.record));
    -- the buy that went out with the line comes back with it, also when staff put it back: they neither see it nor type it
    perform set_config('app.unlock_fn', '1', true); perform public._put_rows('public.ff_rate_costs', x.kids -> 'costs'); perform set_config('app.unlock_fn', '', true);
  elsif x.kind = 'container' then
    -- the number on the booking went down with it; a container that was right for the booking then is not judged again
    select count(*) + 1 into n from public.ff_containers where ff_shipment_id = x.parent_id; select left(nullif(regexp_replace(coalesce(s.number_of_containers, ''), '[^0-9]', '', 'g'), ''), 4)::int into v_no from public.ff_shipments s where s.id = x.parent_id;
    if v_no is not null and n > v_no then update public.ff_shipments set number_of_containers = n::text where id = x.parent_id; end if;
    perform set_config('app.put_back', '1', true);
    perform public._put_rows('public.ff_containers', jsonb_build_array(x.record));
    perform public._put_rows('public.ff_container_activity_marks', x.kids -> 'marks', true);
    perform public._put_rows('public.ff_container_repairs', x.kids -> 'repairs');
    insert into public.soa_dd select d.* from jsonb_populate_recordset(null::public.soa_dd, x.kids -> 'dd') d where exists (select 1 from public.soa_months m where m.id = d.month_id and m.status not in ('Finalised', 'Completed')) on conflict do nothing;
    perform set_config('app.put_back', '', true);
    if v_no is not null and n > v_no then update public.ff_shipments set number_of_containers = n::text where id = x.parent_id; end if; -- the number on the booking went down with it
  elsif x.kind = 'soa_extra' then perform public._put_rows('public.soa_agent_extras', jsonb_build_array(x.record));
  elsif x.kind = 'slot_rate' then perform public._put_rows('public.kl_slot_rates', jsonb_build_array(x.record)); update public.kl_booking_slot_costs set rate_id = x.record_id where rate_id is null and tenant_id = v_t and to_jsonb(id) <@ (x.kids -> 'used');
  else perform public._put_rows('public.booking_charges', jsonb_build_array(x.record)); update public.kl_booking_slot_costs set charge_id = x.record_id where charge_id is null and tenant_id = v_t and to_jsonb(id) <@ (x.kids -> 'used'); end if;
  update public.removed_records set put_back_at = now(), put_back_by = auth.uid(), put_back_by_name = (select p.name from public.profiles p where p.id = auth.uid()) where id = p_id;
end $function$;

create or replace function public.removed_records_list(p_kinds text[], p_parent uuid default null) returns table(id uuid, kind text, name text, amount text, removed_by text, removed_at timestamptz, reason text, can_put_back boolean) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_money boolean;
begin
  if v_t is null or not public.feature_on(v_t, 'hide_records') or not public.is_staff() or public._portal_fenced() then return; end if;
  v_money := public.is_admin() and public.money_visible(v_t);
  return query select x.id, x.kind, x.name, case when not v_money then null when x.kind = 'rate_line' then concat_ws(' ', x.record ->> 'currency', x.record ->> 'sell_rate', 'x', x.record ->> 'quantity') when x.kind = 'slot_rate' then concat_ws(' ', x.record ->> 'currency', x.record ->> 'rate')
      when x.kind in ('charge', 'soa_extra') then concat_ws(' ', x.record ->> 'currency', x.record ->> 'amount') end, coalesce(x.removed_by_name, 'Not recorded'), x.removed_at, x.reason, public._hide_may(x.kind, v_t)
    from public.removed_records x where x.tenant_id = v_t and x.kind = any (p_kinds) and x.parent_id is not distinct from p_parent and x.put_back_at is null
     and (public._hide_may(x.kind, v_t) or x.kind = 'container' and public.can('rb.container.view') or x.kind = 'rate_line' and public.can('rb.rates.view')) order by x.removed_at desc limit 200;
end $function$;
revoke all on function public._hide_may(text, uuid), public._put_rows(regclass, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.hide_record(text, uuid, text), public.put_back_record(uuid), public.removed_records_list(text[], uuid) from public, anon;
grant execute on function public.hide_record(text, uuid, text), public.put_back_record(uuid), public.removed_records_list(text[], uuid) to authenticated;
select pg_temp.swap('public.guard_container_iso()', $a$  if coalesce(trim(new.container_no), '') = '' then return new; end if;$a$, $b$  if coalesce(trim(new.container_no), '') = '' or coalesce(current_setting('app.put_back', true), '') = '1' then return new; end if;$b$);
select pg_temp.swap('public.guard_ff_container_dates()', $a$  if not public.date_order_rule(new.tenant_id) then return new; end if;$a$, $b$  if not public.date_order_rule(new.tenant_id) or coalesce(current_setting('app.put_back', true), '') = '1' then return new; end if;$b$);

insert into public._functions_before (migration, signature, body) values (3692, '(done)', 'select 1');
notify pgrst, 'reload schema';
