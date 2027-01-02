-- 4082 (kr/157, siddharth's changes of January 2027, nos. 1, 2, 3, 6 and 20; the formulas were approved on 2 Jan 2027). RKS and Kinetic, freight forwarding and NVOCC.
--  1. sell_rate stays the final sell and incentive_rate the part of it that is incentive: ocean freight = final sell - incentive. No saved sell changes.
--  2. Payable to line = buy + rebate, worked out here on every save; six saved rates are put right. Admins are told when the line's invoices come to more.
--  3. A buy is entered once. Once saved nobody changes it, whatever the screen sends.
--  6. Ancillary profit, one amount for the booking, on its own. 20. The Incentive paid mark, only after the booking is closed.
-- Kinetic NVOCC: the buy is the slot cost and the sell the ocean freight per container; its incentive and rebate per container are kept in booking_rate_parts, as is the ancillary profit of both kinds of booking.
-- After 4081. Undo: 4082_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4082) then raise exception '4082 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4081) then raise exception 'Run 4081 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4082: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4082, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- the rates as they were, for the undo
create table public._data_before_4082 as select r.id, r.line_paid_rate, r.updated_at from public.ff_agent_rates r;
alter table public._data_before_4082 enable row level security;
revoke all on public._data_before_4082 from public, anon, authenticated;

alter table public.ff_agent_rates
  add column buy_by uuid, add column buy_by_name text, add column buy_at timestamptz;

create table public.incentive_payments ( -- one mark per booking; a mark taken back stays in the record
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  ff_shipment_id uuid references public.ff_shipments (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  amount numeric not null check (amount > 0), currency text not null,
  paid_on date not null, how text not null check (how in ('Credit note', 'Commission expense')),
  marked_by uuid not null, marked_by_name text, marked_at timestamptz not null default clock_timestamp(),
  undone_at timestamptz, undone_by uuid, undone_by_name text,
  check (num_nonnulls(ff_shipment_id, booking_id) = 1));
create unique index incentive_payments_ff on public.incentive_payments (ff_shipment_id) where undone_at is null and ff_shipment_id is not null;
create unique index incentive_payments_bk on public.incentive_payments (booking_id) where undone_at is null and booking_id is not null;
alter table public.incentive_payments enable row level security;
revoke all on public.incentive_payments from public, anon, authenticated;
grant select on public.incentive_payments to authenticated;
create policy "incentive payments: admins read" on public.incentive_payments for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()) and public.money_visible(tenant_id));

create table public.booking_rate_parts ( -- one row per booking; the rates of a freight booking itself stay in ff_agent_rates
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id),
  ff_shipment_id uuid unique references public.ff_shipments (id) on delete cascade,
  booking_id uuid unique references public.bookings (id) on delete cascade,
  incentive_rate numeric not null default 0 check (incentive_rate >= 0),
  rebate_rate numeric not null default 0 check (rebate_rate >= 0),
  ancillary numeric not null default 0 check (ancillary >= 0), ancillary_cur text not null default 'USD' check (ancillary_cur in ('USD', 'INR')),
  updated_at timestamptz not null default clock_timestamp(), updated_by uuid,
  check (num_nonnulls(ff_shipment_id, booking_id) = 1), check (ff_shipment_id is null or incentive_rate = 0 and rebate_rate = 0));
alter table public.booking_rate_parts enable row level security;
revoke all on public.booking_rate_parts from public, anon, authenticated;
grant select on public.booking_rate_parts to authenticated;
create policy "booking rate parts: admins read" on public.booking_rate_parts for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()) and public.money_visible(tenant_id));
create trigger booking_rate_parts_history after insert or update or delete on public.booking_rate_parts for each row execute function public.money_history_line();
create trigger incentive_payments_history after insert or update or delete on public.incentive_payments for each row execute function public.money_history_line();

-- the lock, the worked-out payable, and who entered the buy
create function public.tg_agent_rates_rules() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_free boolean := coalesce(current_setting('app.buy_unlock', true), '') = '1';
begin
  if tg_op = 'DELETE' then
    -- a booking that is deleted, or cleared whole to be used again, takes its rates with it
    if old.buy_rate > 0 and not v_free and coalesce(current_setting('app.ff_flag', true), '') <> '1' and exists (select 1 from public.ff_shipments s where s.id = old.ff_shipment_id) then
      raise exception 'The buy of % is saved and cannot be taken off.', old.container_type using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' and not v_free then
    if old.buy_rate > 0 and (new.buy_rate is distinct from old.buy_rate or new.currency is distinct from old.currency or new.ff_shipment_id is distinct from old.ff_shipment_id or new.container_type is distinct from old.container_type) then
      raise exception 'The buy of % is saved as % % and cannot be changed by anyone.', old.container_type, old.currency, trim(to_char(old.buy_rate, 'FM999,999,990.99'), '.') using errcode = 'restrict_violation'; end if;
    if new.incentive_rate is distinct from old.incentive_rate and exists (select 1 from public.incentive_payments p where p.ff_shipment_id = old.ff_shipment_id and p.undone_at is null) then
      raise exception 'The incentive of this booking is marked as paid. Take the mark back before you change it.' using errcode = 'restrict_violation'; end if;
  end if;
  if new.buy_rate > 0 and (tg_op = 'INSERT' or old.buy_rate = 0) then
    new.buy_by := auth.uid(); new.buy_at := clock_timestamp(); new.buy_by_name := (select p.name from public.profiles p where p.id = auth.uid());
  end if;
  new.line_paid_rate := case when new.buy_rate > 0 then new.buy_rate + new.rebate_rate end; -- never typed
  return new;
end $f$;
revoke all on function public.tg_agent_rates_rules() from public, anon, authenticated;

-- every saved rate: payable to line = buy + rebate; who entered the buy, from the history
update public.ff_agent_rates r set line_paid_rate = r.buy_rate + r.rebate_rate where r.buy_rate > 0 and r.line_paid_rate is distinct from r.buy_rate + r.rebate_rate;
update public.ff_agent_rates r set line_paid_rate = null where r.buy_rate = 0 and r.line_paid_rate is not null;
update public.ff_agent_rates r set buy_by = a.changed_by, buy_at = a.changed_at, buy_by_name = p.name
  from (select distinct on (x.ff_shipment_id, x.container_type) x.ff_shipment_id, x.container_type, x.changed_by, x.changed_at from public.ff_agent_rates_audit x
         where x.field = 'Buy per unit' and coalesce(x.new_value, '0')::numeric > 0 or x.field = 'Added' and x.new_value ~ 'buy [0-9.]*[1-9]' order by x.ff_shipment_id, x.container_type, x.changed_at desc) a
  left join public.profiles p on p.id = a.changed_by
 where r.ff_shipment_id = a.ff_shipment_id and r.container_type = a.container_type and r.buy_rate > 0;
create trigger aa_agent_rates_rules before insert or update or delete on public.ff_agent_rates for each row execute function public.tg_agent_rates_rules();

select pg_temp.swap('public.save_agent_rates(uuid, jsonb, text)', $a$  -- 1164: Payable to line per unit as typed (a blank clears it: no rebate). Rows without the key (older screens) keep theirs.
  update public.ff_agent_rates a
     set line_paid_rate = x.paid, updated_at = now()
    from (select nullif(trim(e->>'container_type'), '') as t, nullif(e->>'line_paid_rate', '')::numeric as paid
            from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) e where e ? 'line_paid_rate') x
   where a.ff_shipment_id = p_ship and a.container_type = x.t and a.line_paid_rate is distinct from x.paid;$a$,
$b$  -- 4082: payable to line is never taken from the screen, tg_agent_rates_rules works it out$b$);

-- Kinetic NVOCC: the slot cost per container is the buy. Once saved its rate and currency stay; the number of containers follows the booking.
create function public._nv_box_types(p_booking uuid) returns text[] language sql stable security definer set search_path = '' as $f$ -- "20GP", "40HC" as slotBoxType in klSlotRules.ts writes them
  with t as (select coalesce(nullif(btrim(e ->> 'containerType'), ''), b.container_type) v from public.bookings b cross join lateral jsonb_array_elements(case jsonb_typeof(b.container_details) when 'array' then b.container_details else '[]' end) e
               where b.id = p_booking and btrim(concat(e ->> 'containerType', e ->> 'containerNo')) <> ''),
  a as (select v from t union all select b.container_type from public.bookings b where b.id = p_booking and not exists (select 1 from t)),
  n as (select upper(regexp_replace(a.v, '\s+', '', 'g')) v from a where btrim(coalesce(a.v, '')) <> '')
  select coalesce(array_agg(distinct coalesce(substring(n.v from '^(20|40|45)') || case when x.k in ('', 'HD', 'DV', 'DC', 'ST') then 'GP' when x.k in ('REF', 'RH', 'RE') then 'RF' else x.k end, n.v)), '{}')
    from n cross join lateral (select regexp_replace(regexp_replace(n.v, '^(20|40|45)', ''), '''|FT|FEET', '', 'g') k) x $f$;
select pg_temp.swap('public.kl_set_booking_slot_costs(uuid, jsonb)', $a$  delete from public.booking_charges c using public.kl_booking_slot_costs s$a$,
$b$  if coalesce(current_setting('app.buy_unlock', true), '') <> '1' then -- 4082
    -- a container type that is no longer on the booking goes with its rate
    select s.box_type into v_name from public.kl_booking_slot_costs s where s.booking_id = p_booking and s.rate > 0 and (s.box_type = any (public._nv_box_types(p_booking)) or cardinality(public._nv_box_types(p_booking)) = 0)
       and not exists (select 1 from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x where upper(trim(x->>'box_type')) = s.box_type and coalesce((x->>'boxes')::int, 0) > 0
                         and (x->>'rate')::numeric = s.rate and upper(coalesce(nullif(x->>'currency', ''), 'USD')) = s.currency) limit 1;
    if v_name is not null then raise exception 'The buy of % is saved and cannot be changed by anyone.', v_name using errcode = 'restrict_violation'; end if;
  end if;
  perform set_config('app.buy_fn', '1', true);
  delete from public.booking_charges c using public.kl_booking_slot_costs s$b$);
select pg_temp.swap('public.kl_set_booking_slot_costs(uuid, jsonb)', $a$    n := n + 1;
  end loop;$a$, $b$    n := n + 1;
  end loop;
  perform set_config('app.buy_fn', '', true);$b$);
create function public.tg_slot_line_locked() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if old.type = 'buy' and old.amount > 0 and public._kl_cost_part(old.charge_name) = 'slot' and coalesce(current_setting('app.buy_fn', true), '') <> '1' and coalesce(current_setting('app.buy_unlock', true), '') <> '1'
     and exists (select 1 from public.bookings b where b.id = old.booking_id and public.kl_tenant(b.tenant_id)) then
    if tg_op = 'DELETE' then raise exception 'The buy is saved and cannot be taken off.' using errcode = 'restrict_violation'; end if;
    if (new.type, new.amount, new.currency, new.charge_name, new.booking_id) is distinct from (old.type, old.amount, old.currency, old.charge_name, old.booking_id) then
      raise exception 'The buy is saved and cannot be changed by anyone.' using errcode = 'restrict_violation'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $f$;
revoke all on function public.tg_slot_line_locked() from public, anon, authenticated;
create trigger aa_slot_line_locked before update or delete on public.booking_charges for each row execute function public.tg_slot_line_locked();

create function public.booking_rate_parts_save(p_ff uuid, p_booking uuid, p jsonb) returns void language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); o public.booking_rate_parts%rowtype; v_inc numeric := coalesce((p ->> 'incentive')::numeric, 0); v_reb numeric := coalesce((p ->> 'rebate')::numeric, 0); v_anc numeric := coalesce((p ->> 'ancillary')::numeric, 0); v_cur text := coalesce(p ->> 'ancillary_cur', 'USD');
begin
  if auth.uid() is null or not coalesce(public.is_company_admin(v_t), false) or not public.ff_rules_tenant(v_t) then raise exception 'Only an Admin can set rates.' using errcode = 'insufficient_privilege'; end if;
  if num_nonnulls(p_ff, p_booking) <> 1 or not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) or exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc')) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if least(v_inc, v_reb, v_anc) < 0 then raise exception 'A rate cannot be less than zero.' using errcode = 'check_violation'; end if;
  if p_ff is not null and (v_inc > 0 or v_reb > 0) then raise exception 'The incentive and the rebate of this booking stand with its rates.' using errcode = 'check_violation'; end if;
  select * into o from public.booking_rate_parts x where x.ff_shipment_id = p_ff or x.booking_id = p_booking for update;
  if coalesce(o.incentive_rate, 0) <> v_inc and exists (select 1 from public.incentive_payments i where i.booking_id = p_booking and i.undone_at is null) then
    raise exception 'The incentive of this booking is marked as paid. Take the mark back before you change it.' using errcode = 'restrict_violation'; end if;
  if o.id is null then insert into public.booking_rate_parts (tenant_id, ff_shipment_id, booking_id, incentive_rate, rebate_rate, ancillary, ancillary_cur, updated_by) values (v_t, p_ff, p_booking, v_inc, v_reb, v_anc, v_cur, auth.uid());
  else update public.booking_rate_parts set incentive_rate = v_inc, rebate_rate = v_reb, ancillary = v_anc, ancillary_cur = v_cur, updated_at = clock_timestamp(), updated_by = auth.uid() where id = o.id; end if;
end $f$;

-- what the incentive of a booking comes to, all containers, per currency
create function public._incentive_due(p_ff uuid, p_booking uuid) returns table (currency text, amount numeric) language sql stable security definer set search_path = 'public' as $f$
  select r.currency, sum(r.incentive_rate * b.n) from public.ff_agent_rates r join public.rks_booking_box_types(p_ff) b on b.size_type = r.container_type where r.ff_shipment_id = p_ff and r.incentive_rate > 0 group by 1
  union all select 'USD', k.incentive_rate * public._nv_box_count(k.booking_id) from public.booking_rate_parts k where k.booking_id = p_booking and k.incentive_rate > 0 $f$;

create function public.incentive_mark_paid(p_ff uuid, p_booking uuid, p_on date, p_how text) returns uuid language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); d record; v_id uuid; v_n int;
begin
  if auth.uid() is null or not coalesce(public.is_company_admin(v_t), false) or not public.ff_rules_tenant(v_t) then raise exception 'Only an Admin can mark an incentive as paid.' using errcode = 'insufficient_privilege'; end if;
  if num_nonnulls(p_ff, p_booking) <> 1 or not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t and s.deleted_at is null) or exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t)) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.closed_at is not null) or p_booking is not null and public._kl_closed(p_booking)) then raise exception 'The incentive is paid only after the booking is closed.' using errcode = 'restrict_violation'; end if;
  if p_how is null or p_how not in ('Credit note', 'Commission expense') then raise exception 'Choose credit note or commission expense.' using errcode = 'check_violation'; end if;
  if p_on is null or p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Type the day it was paid, not a day to come.' using errcode = 'check_violation'; end if;
  if exists (select 1 from public.incentive_payments p where p.undone_at is null and (p.ff_shipment_id = p_ff or p.booking_id = p_booking)) then raise exception 'It is already marked as paid.' using errcode = 'restrict_violation'; end if;
  select count(*) into v_n from public._incentive_due(p_ff, p_booking);
  if v_n <> 1 then raise exception 'This booking has no incentive in one currency.' using errcode = 'restrict_violation'; end if;
  select * into d from public._incentive_due(p_ff, p_booking);
  insert into public.incentive_payments (tenant_id, ff_shipment_id, booking_id, amount, currency, paid_on, how, marked_by, marked_by_name)
    values (v_t, p_ff, p_booking, d.amount, d.currency, p_on, p_how, auth.uid(), (select p.name from public.profiles p where p.id = auth.uid())) returning id into v_id;
  return v_id;
end $f$;
create function public.incentive_mark_undo(p_id uuid) returns void language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or not coalesce(public.is_company_admin(v_t), false) then raise exception 'Only an Admin can take the mark back.' using errcode = 'insufficient_privilege'; end if;
  update public.incentive_payments set undone_at = clock_timestamp(), undone_by = auth.uid(), undone_by_name = (select p.name from public.profiles p where p.id = auth.uid()) where id = p_id and tenant_id = v_t and undone_at is null;
  if not found then raise exception 'It is not marked as paid.' using errcode = 'no_data_found'; end if;
end $f$;

-- what the line billed in USD on all its invoices of a booking (each invoice once, without storage, detention, demurrage or damage), against buy + rebate
create function public._line_over(p_t uuid, p_ff uuid, p_booking uuid) returns table (id uuid, nv boolean, ref text, line text, n int, billed numeric, payable numeric, excess numeric)
language sql stable security definer set search_path = 'public' as $f$
  with d as (select distinct on (coalesce(x.ff_shipment_id, x.booking_id), coalesce(nullif(public._purchase_tight(x.vendor_invoice_no), ''), x.id::text)) coalesce(x.ff_shipment_id, x.booking_id) k, x.booking_id is not null nv, x.vendor, x.inv_read
               from public.sales_purchase_docs x where x.tenant_id = p_t and x.removed_at is null and jsonb_typeof(x.inv_read -> 'charges') = 'array' and coalesce(x.ff_shipment_id, x.booking_id) is not null
                and (p_ff is null and p_booking is null or x.ff_shipment_id = p_ff or x.booking_id = p_booking) and (x.booking_id is null or x.kind in ('freight', 'slot'))
              order by coalesce(x.ff_shipment_id, x.booking_id), coalesce(nullif(public._purchase_tight(x.vendor_invoice_no), ''), x.id::text), x.created_at),
  b as (select d.k, d.nv, max(d.vendor) line, sum((c ->> 'rate')::numeric * coalesce(nullif(c ->> 'qty', '')::numeric, 1)) usd from d cross join lateral jsonb_array_elements(d.inv_read -> 'charges') c
         where c ->> 'cur' = 'USD' and nullif(c ->> 'rate', '') is not null and coalesce(c ->> 'name', '') !~* 'STORAGE|DETENTION|DEMURRAGE|GROUND ?RENT|DAMAGE|REPAIR' group by 1, 2),
  p as (select b.k, sum(t.n)::int n, sum(t.n * r.line_paid_rate) pay, bool_and(r.currency = 'USD' and r.line_paid_rate > 0) ok from b cross join lateral public.rks_booking_box_types(b.k) t
          left join public.ff_agent_rates r on r.ff_shipment_id = b.k and r.container_type = t.size_type where not b.nv group by 1
        union all select b.k, sum(s.boxes)::int, sum(s.boxes * (s.rate + coalesce(x.rebate_rate, 0))), bool_and(s.currency = 'USD' and s.rate > 0) from b join public.kl_booking_slot_costs s on s.booking_id = b.k left join public.booking_rate_parts x on x.booking_id = b.k where b.nv group by 1)
  select b.k, b.nv, coalesce(s.ref, k.booking_ref), coalesce(nullif(s.line_name, ''), b.line), p.n, round(b.usd, 2), round(p.pay, 2), round(b.usd - p.pay, 2)
    from b join p on p.k = b.k and p.ok and p.n > 0 left join public.ff_shipments s on s.id = b.k and not b.nv left join public.bookings k on k.id = b.k and b.nv
   where b.usd - p.pay >= 1 and (s.id is null or s.deleted_at is null) $f$;
create function public.line_over_payable(p_ff uuid default null, p_booking uuid default null) returns table (id uuid, nv boolean, ref text, line text, n int, billed numeric, payable numeric, excess numeric)
language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_t is null or not coalesce(public.is_admin(), false) or not public.ff_rules_tenant(v_t) then raise exception 'This is for Admins.' using errcode = 'insufficient_privilege'; end if;
  return query select o.* from public._line_over(v_t, p_ff, p_booking) o order by o.excess desc;
end $f$;
-- the note beside an uploaded invoice says the same as the rates card
insert into public._functions_before (migration, signature, body) values (4082, 'public._purchase_buy_note(uuid)', pg_get_functiondef('public._purchase_buy_note(uuid)'::regprocedure));
create or replace function public._purchase_buy_note(p_doc uuid) returns text language sql stable security definer set search_path = 'public' as $f$
  select format('The line billed USD %s per container. That is USD %s more than buy + rebate (%s), USD %s on %s container%s.', public._inr_text(round(o.billed / o.n, 2)), public._inr_text(round(o.excess / o.n, 2)), public._inr_text(round(o.payable / o.n, 2)), public._inr_text(o.excess), o.n, case when o.n = 1 then '' else 's' end)
    from public.sales_purchase_docs d cross join lateral public._line_over(d.tenant_id, d.ff_shipment_id, d.booking_id) o
   where d.id = p_doc and num_nonnulls(d.ff_shipment_id, d.booking_id) = 1 and exists (select 1 from jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) c where c ->> 'cur' = 'USD') $f$;

revoke all on function public._nv_box_types(uuid), public._incentive_due(uuid, uuid), public._line_over(uuid, uuid, uuid), public.booking_rate_parts_save(uuid, uuid, jsonb), public.incentive_mark_paid(uuid, uuid, date, text), public.incentive_mark_undo(uuid), public.line_over_payable(uuid, uuid) from public, anon, authenticated;
grant execute on function public.booking_rate_parts_save(uuid, uuid, jsonb), public.incentive_mark_paid(uuid, uuid, date, text), public.incentive_mark_undo(uuid), public.line_over_payable(uuid, uuid) to authenticated;
insert into public._functions_before (migration, signature, body) values (4082, '(done)', 'select 1');
notify pgrst, 'reload schema';
