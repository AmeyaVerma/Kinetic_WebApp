-- RKS Spec v3 Phase 10: agent give-backs and SOA extras (Part G, G1 to G15). Builds on the Phase 9 SOA (0198/0199); nothing second is built.
--  * soa_giveback (+ history) and agent_year_statement: Admin RLS, no direct writes, audited, locked with the SOA (Finalised/Completed read-only).
--  * G14 carry-forward: new fields on soa_months; an unsettled SOA is brought forward into the next one and closed when that one is Completed.
--  * G12 disputes, G15 prior-period lines, G11 "Agents to settle" (+ an email job that stays OFF and only queues), G13 year-end statement.
-- Everything is Admin only (soa_admin()). Storage: files live under <company>/soa/, already limited to Admins by 0199.

------------------------------------------------------------ SOA fields
alter table public.soa_months
  add column if not exists carried_to_soa_id uuid references public.soa_months(id) on delete set null,
  add column if not exists carry_excluded boolean not null default false,
  add column if not exists carry_exclude_reason text, add column if not exists carry_exclude_by text, add column if not exists carry_exclude_at timestamptz,
  add column if not exists carry_closed boolean not null default false,
  add column if not exists status_before_carry text,
  add column if not exists bf_snapshot jsonb,
  add column if not exists disputed_carried boolean not null default false;
alter table public.soa_lines add column if not exists original_month date;   -- G15: the month a late line belongs to, for reporting
alter table public.soa_reopens drop constraint if exists soa_reopens_kind_check;
alter table public.soa_reopens add constraint soa_reopens_kind_check check (kind in ('reopen', 'chain', 'complete', 'receipt', 'reopen_completed', 'giveback_import', 'no_carry', 'carry_close'));
alter table public.soa_reopens add column if not exists file_path text;

------------------------------------------------------------ tables
create table if not exists public.soa_giveback (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  soa_id uuid not null references public.soa_months(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete restrict,
  booking_id uuid references public.ff_shipments(id) on delete set null,
  booking_ref text,
  container_no text,
  type text not null default 'Rate difference' check (type in ('Rate difference', 'Detention', 'Demurrage', 'Other', 'Prior period')),
  containers integer not null default 1 check (containers >= 1),
  agent_rate numeric(14,2), line_billed_rate numeric(14,2),
  days integer, rate_per_day numeric(14,2), reason text,
  currency text not null default 'USD' check (currency = 'USD'),
  owed_amount numeric(14,2) not null check (owed_amount > 0),
  line_invoice_no text, invoice_file_path text,
  matched boolean not null default false,
  other_agent_ok boolean not null default false,
  dispute_status text not null default 'Agreed' check (dispute_status in ('Agreed', 'Disputed')),
  dispute_note text check (dispute_note is null or char_length(dispute_note) <= 300),
  original_month date check (original_month is null or original_month = date_trunc('month', original_month)::date),
  carried_from_id uuid references public.soa_giveback(id) on delete set null,
  created_by text, created_at timestamptz not null default now()
);
create index if not exists soa_giveback_soa_idx on public.soa_giveback (soa_id);
create index if not exists soa_giveback_booking_idx on public.soa_giveback (booking_id);
create unique index if not exists soa_giveback_container_uq on public.soa_giveback (soa_id, type, container_no) where container_no is not null;
create unique index if not exists soa_giveback_carried_uq on public.soa_giveback (carried_from_id) where carried_from_id is not null;

create table if not exists public.soa_giveback_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  giveback_id uuid not null references public.soa_giveback(id) on delete cascade,
  by_name text, at timestamptz not null default now(), status text not null, note text
);
create table if not exists public.agent_year_statement (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete restrict,
  financial_year text not null check (financial_year ~ '^[0-9]{4}-[0-9]{2}$'),
  version integer not null default 1,
  file_path text, generated_by text, generated_at timestamptz not null default now(),
  signed_file_path text, confirmed_at timestamptz, confirmed_by text,
  unique (tenant_id, agent_id, financial_year, version)
);
create table if not exists public.soa_nothing_to_settle (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null, agent_id uuid not null references public.agents(id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date), reason text not null, by_name text, at timestamptz not null default now(),
  unique (tenant_id, agent_id, month)
);
create table if not exists public.soa_settle_email_queue (   -- G11: the job only QUEUES; nothing is sent until the email sender is set up
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null, subject text not null, body text not null, rows_open integer not null default 0,
  created_at timestamptz not null default now(), sent_at timestamp with time zone
);
insert into public.security_settings (key, value) values ('soa_settle_emails', 'false'::jsonb) on conflict (key) do nothing;

do $do$ declare t text; begin
  foreach t in array array['soa_giveback', 'soa_giveback_notes', 'agent_year_statement', 'soa_nothing_to_settle', 'soa_settle_email_queue'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "soa admin read" on public.%I', t);
    execute format($p$create policy "soa admin read" on public.%I for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin')$p$, t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
  end loop;
  foreach t in array array['soa_giveback', 'agent_year_statement', 'soa_nothing_to_settle'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $do$;

-- a give-back is read-only once its SOA is Finalised or Completed (functions that must change one set app.soa_fn)
create or replace function public.soa_gb_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_status text; v_id uuid;
begin
  if coalesce(current_setting('app.soa_fn', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  v_id := case when tg_op = 'DELETE' then old.soa_id else new.soa_id end;
  select status into v_status from public.soa_months where id = v_id;
  if v_status in ('Finalised', 'Completed') then raise exception 'This SOA is % and its give-backs cannot be changed. An Admin can reopen it.', v_status using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $fn$;
drop trigger if exists soa_giveback_lock on public.soa_giveback;
create trigger soa_giveback_lock before insert or update or delete on public.soa_giveback for each row execute function public.soa_gb_guard();
drop trigger if exists soa_giveback_container on public.soa_giveback;
create trigger soa_giveback_container before insert or update on public.soa_giveback for each row execute function public.soa_container_guard();

------------------------------------------------------------ internal helpers (not callable from the browser)
-- amount payable before brought-forward lines: collections - expenses + opening - give-backs that are Agreed (Disputed rows are not deducted)
create or replace function public._soa_own_net(p_month uuid) returns numeric language plpgsql stable security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_c numeric; v_e numeric; v_g numeric;
begin
  select * into m from public.soa_months where id = p_month;
  if not found then return 0; end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_c, v_e from public.soa_lines where month_id = m.id;
  select coalesce(sum(owed_amount), 0) into v_g from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';
  return round(v_c - v_e + coalesce(m.opening_balance, 0) - v_g, 2);
end $fn$;
revoke all on function public._soa_own_net(uuid) from public, anon, authenticated;

-- check one give-back row: link, rules, owed amount. Returns {ok, chip, reason, owed, ...}. chip: LINKED, NOT MATCHED, ERROR or SKIPPED
create or replace function public._soa_gb_eval(p_ten uuid, p_agent uuid, p jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_type text := coalesce(nullif(trim(p ->> 'type'), ''), 'Rate difference'); v_ref text := nullif(trim(p ->> 'booking_ref'), ''); v_cont text := nullif(upper(regexp_replace(coalesce(p ->> 'container_no', ''), '[\s-]', '', 'g')), '');
  v_n integer; v_ar numeric; v_lb numeric; v_days numeric; v_rpd numeric; v_owed numeric; v_reason text := nullif(trim(p ->> 'reason'), ''); v_problem text;
  s public.ff_shipments%rowtype; v_ids uuid[]; v_bn integer; v_agent_name text; v_info jsonb := '{}'::jsonb; v_ok_other boolean := coalesce((p ->> 'other_agent_ok')::boolean, false);
begin
  if v_type not in ('Rate difference', 'Detention', 'Demurrage', 'Other', 'Prior period') then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'The type must be Rate difference, Detention, Demurrage or Other.'); end if;
  if v_cont is not null then
    v_problem := public.iso6346_problem(v_cont);
    if v_problem is not null then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Container ' || v_cont || ': ' || v_problem); end if;
  end if;
  begin v_n := nullif(p ->> 'containers', '')::integer; v_ar := nullif(p ->> 'agent_rate', '')::numeric; v_lb := nullif(p ->> 'line_billed', '')::numeric;
        v_days := nullif(p ->> 'days', '')::numeric; v_rpd := nullif(p ->> 'rate_per_day', '')::numeric; v_owed := nullif(p ->> 'owed', '')::numeric;
  exception when others then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Amounts must be numbers.'); end;
  if v_ref is null and v_cont is null then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Type a booking no. or a container no.'); end if;
  -- link: booking no. first, else the container no. (one booking, or the Admin picks)
  if v_ref is not null then
    select * into s from public.ff_shipments where tenant_id = p_ten and deleted_at is null and lower(ref) = lower(v_ref) limit 1;
  else
    select array_agg(distinct ct.ff_shipment_id) into v_ids from public.ff_containers ct join public.ff_shipments x on x.id = ct.ff_shipment_id where x.tenant_id = p_ten and x.deleted_at is null and upper(ct.container_no) = v_cont;
    if coalesce(array_length(v_ids, 1), 0) > 1 then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'That container is on more than one booking. Type the booking no.'); end if;
    if coalesce(array_length(v_ids, 1), 0) = 1 then select * into s from public.ff_shipments where id = v_ids[1]; end if;
  end if;
  if s.id is not null then
    select count(*)::int into v_bn from public.ff_containers where ff_shipment_id = s.id;
    v_info := jsonb_build_object('booking_ref', s.ref, 'customer', s.customer_name, 'lane', coalesce(s.port_of_loading, s.origin, '') || ' to ' || coalesce(s.destination, ''), 'containers', v_bn, 'freight_terms', s.freight_terms);
    if s.agent_ref is not null and s.agent_ref <> p_agent then
      select name into v_agent_name from public.agents where id = s.agent_ref;
      v_info := v_info || jsonb_build_object('other_agent', coalesce(v_agent_name, 'another agent'));
      if not v_ok_other then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'This booking belongs to ' || coalesce(v_agent_name, 'another agent') || ', not this SOA''s agent. Tick to continue.', 'booking_id', s.id, 'matched', true, 'info', v_info); end if;
    end if;
    if lower(coalesce(s.freight_terms, '')) like 'prepaid%' then v_info := v_info || jsonb_build_object('prepaid', true); end if;
  end if;
  -- the amount
  if v_type = 'Rate difference' then
    if v_n is null then v_n := case when v_cont is not null then 1 when s.id is not null and coalesce(v_bn, 0) > 0 then v_bn else null end; end if;
    if v_n is null or v_n < 1 then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Enter the number of containers.'); end if;
    if v_ar is null or v_lb is null or v_ar < 0 or v_lb < 0 then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Enter the agent rate and the line billed rate.'); end if;
    if v_lb <= v_ar then return jsonb_build_object('ok', false, 'chip', 'SKIPPED', 'reason', 'No difference: the line billed is not higher than the agent rate.', 'info', v_info); end if;
    v_owed := round((v_lb - v_ar) * v_n, 2);
  elsif v_type in ('Detention', 'Demurrage') then
    if v_cont is null then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', v_type || ' needs the container no.'); end if;
    if coalesce(v_days, 0) <= 0 or coalesce(v_rpd, -1) < 0 then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Enter the days (above 0) and the rate per day.'); end if;
    v_n := coalesce(v_n, 1); v_owed := round(v_days * v_rpd, 2);
    if v_owed <= 0 then return jsonb_build_object('ok', false, 'chip', 'SKIPPED', 'reason', 'The amount owed is zero.', 'info', v_info); end if;
  else
    if v_reason is null then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'A reason is required for ' || v_type || '.'); end if;
    if v_owed is null or v_owed <= 0 then return jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'Type the amount owed (above 0).'); end if;
    v_n := coalesce(v_n, 1); v_owed := round(v_owed, 2);
  end if;
  return jsonb_build_object('ok', true, 'chip', case when s.id is not null then 'LINKED' else 'NOT MATCHED' end, 'reason', null, 'owed', v_owed, 'containers', v_n,
    'booking_id', s.id, 'matched', s.id is not null, 'container_no', v_cont, 'info', v_info);
end $fn$;
revoke all on function public._soa_gb_eval(uuid, uuid, jsonb) from public, anon, authenticated;

-- a disputed row is carried into the next month's Give-backs tab as Disputed until it is settled
create or replace function public._soa_pull_disputed(p_new uuid) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare n public.soa_months%rowtype; pm public.soa_months%rowtype;
begin
  select * into n from public.soa_months where id = p_new;
  select * into pm from public.soa_months where tenant_id = n.tenant_id and agent_id = n.agent_id and month = (n.month - interval '1 month')::date and disputed_carried;
  if not found or n.status in ('Finalised', 'Completed') then return; end if;
  perform set_config('app.soa_fn', '1', true);
  insert into public.soa_giveback (tenant_id, soa_id, agent_id, booking_id, booking_ref, container_no, type, containers, agent_rate, line_billed_rate, days, rate_per_day, reason, owed_amount,
                                   line_invoice_no, invoice_file_path, matched, other_agent_ok, dispute_status, dispute_note, original_month, carried_from_id, created_by)
  select r.tenant_id, n.id, n.agent_id, r.booking_id, r.booking_ref, r.container_no, r.type, r.containers, r.agent_rate, r.line_billed_rate, r.days, r.rate_per_day, r.reason, r.owed_amount,
         r.line_invoice_no, r.invoice_file_path, r.matched, r.other_agent_ok, 'Disputed', r.dispute_note, coalesce(r.original_month, pm.month), r.id, r.created_by
    from public.soa_giveback r where r.soa_id = pm.id and r.dispute_status = 'Disputed' and not exists (select 1 from public.soa_giveback c where c.carried_from_id = r.id)
      and not exists (select 1 from public.soa_giveback d where d.soa_id = n.id and d.type = r.type and d.container_no is not distinct from r.container_no and r.container_no is not null);
  perform set_config('app.soa_fn', '', true);
end $fn$;
revoke all on function public._soa_pull_disputed(uuid) from public, anon, authenticated;

-- reopening a SOA takes back what it pushed forward: the disputed copies in an open next month, and the earlier SOAs it had closed
create or replace function public._soa_undo_forward(p_month uuid) returns void language plpgsql security definer set search_path to 'public' as $fn$
begin
  perform set_config('app.soa_fn', '1', true);
  delete from public.soa_giveback c where c.carried_from_id in (select id from public.soa_giveback where soa_id = p_month)
     and c.soa_id in (select id from public.soa_months where status in ('Draft', 'Reopened'));
  update public.soa_months set disputed_carried = false, bf_snapshot = null where id = p_month;
  update public.soa_months set status = coalesce(status_before_carry, 'Finalised'), carry_closed = false, completed_by = null, completed_at = null, status_before_carry = null
   where carried_to_soa_id = p_month and carry_closed;
  perform set_config('app.soa_fn', '', true);
end $fn$;
revoke all on function public._soa_undo_forward(uuid) from public, anon, authenticated;

------------------------------------------------------------ give-backs: preview, save, delete, dispute
-- preview a batch (the Excel import and the single-row form): one result per row, nothing is saved
create or replace function public.soa_gb_preview(p_month uuid, p_rows jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; r jsonb; v jsonb; v_out jsonb := '[]'::jsonb; v_seen text[] := '{}'; v_key text; v_i integer := 0;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 500 then raise exception 'Send at most 500 rows.' using errcode = 'restrict_violation'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1;
    v := public._soa_gb_eval(m.tenant_id, m.agent_id, r);
    if (v ->> 'ok')::boolean and v ->> 'container_no' is not null then
      v_key := coalesce(nullif(trim(r ->> 'type'), ''), 'Rate difference') || '|' || (v ->> 'container_no');
      if v_key = any (v_seen) or exists (select 1 from public.soa_giveback g where g.soa_id = m.id and g.type = coalesce(nullif(trim(r ->> 'type'), ''), 'Rate difference') and g.container_no = v ->> 'container_no' and g.id is distinct from nullif(r ->> 'id', '')::uuid)
        then v := jsonb_build_object('ok', false, 'chip', 'ERROR', 'reason', 'This container is already on a give-back of this type.', 'info', v -> 'info');
        else v_seen := array_append(v_seen, v_key); end if;
    end if;
    v_out := v_out || jsonb_build_array(v || jsonb_build_object('row', coalesce((r ->> 'row')::integer, v_i)));
  end loop;
  return v_out;
end $fn$;
revoke all on function public.soa_gb_preview(uuid, jsonb) from public, anon;
grant execute on function public.soa_gb_preview(uuid, jsonb) to authenticated;

create or replace function public._soa_gb_write(m public.soa_months, p jsonb, v jsonb, p_me text) returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare v_id uuid := nullif(p ->> 'id', '')::uuid; v_type text := coalesce(nullif(trim(p ->> 'type'), ''), 'Rate difference'); v_orig date := nullif(p ->> 'original_month', '')::date;
begin
  if v_type = 'Prior period' then
    if v_orig is null then raise exception 'Choose the original month this row belongs to.' using errcode = 'restrict_violation'; end if;
    v_orig := date_trunc('month', v_orig)::date;
    if v_orig >= m.month then raise exception 'The original month must be before this SOA''s month.' using errcode = 'restrict_violation'; end if;
  elsif v_orig is not null then v_orig := date_trunc('month', v_orig)::date; end if;
  if v_id is null then
    insert into public.soa_giveback (tenant_id, soa_id, agent_id, booking_id, booking_ref, container_no, type, containers, agent_rate, line_billed_rate, days, rate_per_day, reason, owed_amount,
                                     line_invoice_no, invoice_file_path, matched, other_agent_ok, original_month, created_by)
    values (m.tenant_id, m.id, m.agent_id, nullif(v ->> 'booking_id', '')::uuid, nullif(trim(p ->> 'booking_ref'), ''), v ->> 'container_no', v_type, (v ->> 'containers')::integer,
            case when v_type = 'Rate difference' then (p ->> 'agent_rate')::numeric end, case when v_type = 'Rate difference' then (p ->> 'line_billed')::numeric end,
            case when v_type in ('Detention', 'Demurrage') then (p ->> 'days')::integer end, case when v_type in ('Detention', 'Demurrage') then (p ->> 'rate_per_day')::numeric end,
            nullif(trim(p ->> 'reason'), ''), (v ->> 'owed')::numeric, nullif(trim(p ->> 'line_invoice_no'), ''), nullif(p ->> 'invoice_file_path', ''), (v ->> 'matched')::boolean,
            coalesce((p ->> 'other_agent_ok')::boolean, false), v_orig, p_me) returning id into v_id;
  else
    update public.soa_giveback set booking_id = nullif(v ->> 'booking_id', '')::uuid, booking_ref = nullif(trim(p ->> 'booking_ref'), ''), container_no = v ->> 'container_no', type = v_type,
           containers = (v ->> 'containers')::integer, agent_rate = case when v_type = 'Rate difference' then (p ->> 'agent_rate')::numeric end, line_billed_rate = case when v_type = 'Rate difference' then (p ->> 'line_billed')::numeric end,
           days = case when v_type in ('Detention', 'Demurrage') then (p ->> 'days')::integer end, rate_per_day = case when v_type in ('Detention', 'Demurrage') then (p ->> 'rate_per_day')::numeric end,
           reason = nullif(trim(p ->> 'reason'), ''), owed_amount = (v ->> 'owed')::numeric, line_invoice_no = nullif(trim(p ->> 'line_invoice_no'), ''),
           invoice_file_path = coalesce(nullif(p ->> 'invoice_file_path', ''), invoice_file_path), matched = (v ->> 'matched')::boolean, other_agent_ok = coalesce((p ->> 'other_agent_ok')::boolean, false), original_month = v_orig
     where id = v_id and soa_id = m.id and tenant_id = m.tenant_id;
    if not found then raise exception 'That give-back does not exist in this SOA.' using errcode = 'no_data_found'; end if;
  end if;
  return v_id;
end $fn$;
revoke all on function public._soa_gb_write(public.soa_months, jsonb, jsonb, text) from public, anon, authenticated;

create or replace function public.soa_gb_save(p jsonb) returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v jsonb; v_me text; v_arr jsonb; v_inv text := nullif(p ->> 'invoice_file_path', '');
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = (p ->> 'month_id')::uuid and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This SOA is %. A Completed month takes no new lines: add the row as a Prior period in the open month. Reopen a Finalised one first.', m.status using errcode = 'restrict_violation'; end if;
  if v_inv is not null and (split_part(v_inv, '/', 1) <> m.tenant_id::text or split_part(v_inv, '/', 2) <> 'soa') then raise exception 'The invoice copy must be uploaded to the SOA folder.' using errcode = 'restrict_violation'; end if;
  v_arr := public.soa_gb_preview(m.id, jsonb_build_array(p));
  v := v_arr -> 0;
  if not (v ->> 'ok')::boolean then raise exception '%', coalesce(v ->> 'reason', 'This row cannot be saved.') using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  return public._soa_gb_write(m, p, v, coalesce(v_me, 'Admin'));
end $fn$;
revoke all on function public.soa_gb_save(jsonb) from public, anon;
grant execute on function public.soa_gb_save(jsonb) to authenticated;

create or replace function public.soa_gb_delete(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  delete from public.soa_giveback where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That give-back does not exist.' using errcode = 'no_data_found'; end if;
end $fn$;
revoke all on function public.soa_gb_delete(uuid) from public, anon;
grant execute on function public.soa_gb_delete(uuid) to authenticated;

-- G10: import the rows the Admin kept ticked in the preview (ERROR and SKIPPED rows are never imported)
create or replace function public.soa_gb_import(p_month uuid, p_rows jsonb, p_file_name text, p_keep_path text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_prev jsonb; r jsonb; v jsonb; v_me text; v_added int := 0; v_flag int := 0; v_skip int := 0; v_err int := 0; v_i int := 0;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This SOA is %. Reopen it first.', m.status using errcode = 'restrict_violation'; end if;
  if p_keep_path is not null and (split_part(p_keep_path, '/', 1) <> m.tenant_id::text or split_part(p_keep_path, '/', 2) <> 'soa') then raise exception 'The file copy must be in the SOA folder.' using errcode = 'restrict_violation'; end if;
  v_prev := public.soa_gb_preview(m.id, p_rows);
  select name into v_me from public.profiles where id = auth.uid();
  for r in select * from jsonb_array_elements(p_rows) loop
    v_i := v_i + 1; v := v_prev -> (v_i - 1);
    if not (v ->> 'ok')::boolean then if v ->> 'chip' = 'SKIPPED' then v_skip := v_skip + 1; else v_err := v_err + 1; end if; continue; end if;
    perform public._soa_gb_write(m, r - 'id', v, coalesce(v_me, 'Admin'));
    v_added := v_added + 1; if not (v ->> 'matched')::boolean then v_flag := v_flag + 1; end if;
  end loop;
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, file_path)
  values (m.tenant_id, m.id, m.agent_id, 'giveback_import', 'Imported ' || v_added || ' give-back row(s) from ' || coalesce(p_file_name, 'a file') || ' (' || v_flag || ' not matched, ' || v_skip || ' skipped, ' || v_err || ' with errors)', coalesce(v_me, 'Admin'), p_keep_path);
  return jsonb_build_object('added', v_added, 'flagged', v_flag, 'skipped', v_skip, 'errors', v_err);
end $fn$;
revoke all on function public.soa_gb_import(uuid, jsonb, text, text) from public, anon;
grant execute on function public.soa_gb_import(uuid, jsonb, text, text) to authenticated;

-- G12: Agreed / Disputed with a note and its history
create or replace function public.soa_gb_set_dispute(p_id uuid, p_status text, p_note text) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare g public.soa_giveback%rowtype; v_me text; v_status text;
begin
  perform public.soa_admin();
  if p_status not in ('Agreed', 'Disputed') then raise exception 'The status is Agreed or Disputed.' using errcode = 'restrict_violation'; end if;
  if char_length(coalesce(p_note, '')) > 300 then raise exception 'The note is at most 300 characters.' using errcode = 'restrict_violation'; end if;
  if p_status = 'Disputed' and coalesce(trim(p_note), '') = '' then raise exception 'Write a note for a Disputed row.' using errcode = 'restrict_violation'; end if;
  select * into g from public.soa_giveback where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That give-back does not exist.' using errcode = 'no_data_found'; end if;
  select status into v_status from public.soa_months where id = g.soa_id;
  if v_status in ('Finalised', 'Completed') then raise exception 'This SOA is %. Reopen it first.', v_status using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.soa_giveback set dispute_status = p_status, dispute_note = nullif(trim(p_note), '') where id = g.id;
  insert into public.soa_giveback_notes (tenant_id, giveback_id, by_name, status, note) values (g.tenant_id, g.id, coalesce(v_me, 'Admin'), p_status, nullif(trim(p_note), ''));
end $fn$;
revoke all on function public.soa_gb_set_dispute(uuid, text, text) from public, anon;
grant execute on function public.soa_gb_set_dispute(uuid, text, text) to authenticated;

-- G15: put a late ordinary line on its original month (the line sits in this open month, reports count it in the original month)
create or replace function public.soa_mark_prior(p_line uuid, p_original date) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare l public.soa_lines%rowtype; m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into l from public.soa_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That line does not exist.' using errcode = 'no_data_found'; end if;
  select * into m from public.soa_months where id = l.month_id;
  if m.status in ('Finalised', 'Completed') then raise exception 'This SOA is %. Reopen it first.', m.status using errcode = 'restrict_violation'; end if;
  if p_original is not null and date_trunc('month', p_original)::date >= m.month then raise exception 'The original month must be before this SOA''s month.' using errcode = 'restrict_violation'; end if;
  update public.soa_lines set original_month = case when p_original is null then null else date_trunc('month', p_original)::date end where id = l.id;
end $fn$;
revoke all on function public.soa_mark_prior(uuid, date) from public, anon;
grant execute on function public.soa_mark_prior(uuid, date) to authenticated;

------------------------------------------------------------ G14 carry-forward
-- the "Brought forward from <month>" lines of a SOA: computed, never typed. Once a SOA is Finalised the list is frozen (bf_snapshot).
create or replace function public.soa_carry_list(p_month uuid) returns table (soa_id uuid, month date, amount numeric, status text, excluded boolean)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  if m.status in ('Finalised', 'Completed') and m.bf_snapshot is not null then
    return query select (e ->> 'soa_id')::uuid, (e ->> 'month')::date, (e ->> 'amount')::numeric, e ->> 'status', false from jsonb_array_elements(m.bf_snapshot) e order by 2;
    return;
  end if;
  return query select x.id, x.month, public._soa_own_net(x.id), x.status, false from public.soa_months x
   where x.tenant_id = m.tenant_id and x.agent_id = m.agent_id and x.month < m.month and x.status <> 'Completed' and not x.carry_excluded and public._soa_own_net(x.id) <> 0 order by x.month;
end $fn$;
revoke all on function public.soa_carry_list(uuid) from public, anon;
grant execute on function public.soa_carry_list(uuid) to authenticated;

-- Do not carry forward: an Admin with a reason; a second Admin approves when one exists
create or replace function public.soa_no_carry(p_month uuid, p_reason text) returns text language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text; v_ag text;
begin
  perform public.soa_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for not carrying this SOA forward.' using errcode = 'restrict_violation'; end if;
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Completed' then raise exception 'A Completed SOA is settled and is never carried.' using errcode = 'restrict_violation'; end if;
  if m.carry_excluded then raise exception 'This SOA is already excluded from carry-forward.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if public.soa_other_admins() > 0 then
    if exists (select 1 from public.approvals where entity_type = 'soa_no_carry' and entity_id = m.id::text and status = 'Pending') then raise exception 'This is already waiting for a second Admin.' using errcode = 'restrict_violation'; end if;
    select name into v_ag from public.agents where id = m.agent_id;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (m.tenant_id, 'soa_no_carry', m.id::text, v_ag || ' ' || to_char(m.month, 'Mon YYYY'), 'Do not carry forward the SOA of ' || v_ag || ', ' || to_char(m.month, 'Mon YYYY') || ': ' || trim(p_reason), coalesce(v_me, 'Admin'), auth.uid(), 'Pending',
            jsonb_build_object('soaMonthId', m.id, 'reason', trim(p_reason)));
    return 'approval';
  end if;
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set carry_excluded = true, carry_exclude_reason = trim(p_reason) || ' (single approval: no other Admin is active)', carry_exclude_by = coalesce(v_me, 'Admin'), carry_exclude_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name) values (m.tenant_id, m.id, m.agent_id, 'no_carry', 'Not carried forward: ' || trim(p_reason), coalesce(v_me, 'Admin'));
  return 'excluded';
end $fn$;
revoke all on function public.soa_no_carry(uuid, text) from public, anon;
grant execute on function public.soa_no_carry(uuid, text) to authenticated;

create or replace function public.decide_soa_no_carry(p_approval uuid, p_approve boolean, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text; m public.soa_months%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'soa_no_carry' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_admin() then raise exception 'Only a second Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if a.requested_by_user = auth.uid() or lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this request; a second Admin has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for rejecting.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = trim(p_reason) where id = a.id;
    return;
  end if;
  select * into m from public.soa_months where id = (a.payload ->> 'soaMonthId')::uuid;
  if not found or m.status = 'Completed' then raise exception 'That SOA is already Completed.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set carry_excluded = true, carry_exclude_reason = (a.payload ->> 'reason') || ' (requested by ' || a.requested_by || ', approved by ' || coalesce(v_me, 'Admin') || ')', carry_exclude_by = a.requested_by, carry_exclude_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name) values (m.tenant_id, m.id, m.agent_id, 'no_carry', 'Not carried forward: ' || (a.payload ->> 'reason') || ' (approved by ' || coalesce(v_me, 'Admin') || ')', a.requested_by);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $fn$;
revoke all on function public.decide_soa_no_carry(uuid, boolean, text) from public, anon;
grant execute on function public.decide_soa_no_carry(uuid, boolean, text) to authenticated;

------------------------------------------------------------ opening a month: brought-forward and disputed rows
create or replace function public.soa_open(p_agent uuid, p_month date) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_id uuid; v_prev public.soa_months%rowtype; v_me text; v_open numeric; v_new boolean := false;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;
  if v_id is null then
    select name into v_me from public.profiles where id = auth.uid();
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = (v_m - interval '1 month')::date;
    v_open := case when v_prev.id is null then null
                   when v_prev.status = 'Completed' and not v_prev.carry_closed then v_prev.net_payable
                   when v_prev.status <> 'Completed' and not v_prev.carry_excluded then 0      -- unsettled: it comes in as a Brought forward line instead
                   else null end;
    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by) values (v_ten, p_agent, v_m, v_open, v_me) returning id into v_id;
    v_new := true;
  end if;
  if v_new then
    perform set_config('app.soa_fn', '1', true);
    update public.soa_months set carried_to_soa_id = v_id where tenant_id = v_ten and agent_id = p_agent and month < v_m and status <> 'Completed' and not carry_excluded;
    perform set_config('app.soa_fn', '', true);
    perform public._soa_pull_disputed(v_id);
  end if;
  return v_id;
end $fn$;

create or replace function public.soa_chain(p_agent uuid, p_from date) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); x public.soa_months%rowtype; v_prev public.soa_months%rowtype; v_new_open numeric; v_new_net numeric; v_n integer := 0; v_me text;
begin
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  for x in select * from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month > p_from order by month loop
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month < x.month order by month desc limit 1;
    exit when v_prev.id is null or v_prev.status <> 'Completed' or v_prev.carry_closed or x.opening_typed;
    v_new_open := v_prev.net_payable;
    if v_new_open is distinct from x.opening_balance then
      if x.status in ('Finalised', 'Completed') then v_new_net := round(coalesce(x.net_payable, 0) + v_new_open - coalesce(x.opening_balance, 0), 2); else v_new_net := x.net_payable; end if;
      insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_opening, new_opening, old_net, new_net, caused_by_month)
      values (v_ten, x.id, p_agent, 'chain', 'Brought-forward balance recalculated after ' || to_char(p_from, 'Mon YYYY') || ' changed', v_me, x.opening_balance, v_new_open, x.net_payable, v_new_net, p_from);
      update public.soa_months set opening_balance = v_new_open, net_payable = v_new_net where id = x.id;
      v_n := v_n + 1;
    end if;
  end loop;
  perform set_config('app.soa_fn', '', true);
  return v_n;
end $fn$;
revoke all on function public.soa_chain(uuid, date) from public, anon;

------------------------------------------------------------ Finalise, Complete, Reopen with give-backs and carry-forward
drop function if exists public.soa_finalise(uuid);
create or replace function public.soa_finalise(p_month uuid, p_with_disputed boolean default false) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_coll numeric; v_exp numeric; v_gb numeric; v_net numeric; v_bf numeric; v_snap jsonb; v_me text; v_unm integer; v_nr integer; v_disp integer; v_next uuid;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This SOA is already %.', m.status using errcode = 'restrict_violation'; end if;
  if m.opening_balance is null then raise exception 'Type the previous balance brought forward first (0.00 if there is none).' using errcode = 'restrict_violation'; end if;
  select count(*) filter (where status = 'Not matched' and not overhead), count(*) filter (where status = 'No agreed rate' and not accepted)
    into v_unm, v_nr from public.soa_lines where month_id = m.id;
  if v_unm > 0 then raise exception '% line(s) are not matched. Link each to a booking, or mark it Overhead with a reason, on the Unmatched tab.', v_unm using errcode = 'restrict_violation'; end if;
  if v_nr > 0 then raise exception '% line(s) have NO RATE. Add the agreed charge on the agent''s profile and recheck, or accept the line with a reason.', v_nr using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.soa_lines where month_id = m.id and (coalesce(trim(charge), '') = '' or billed_usd is null)) then raise exception 'Every line needs a charge and an amount.' using errcode = 'restrict_violation'; end if;
  select count(*) into v_disp from public.soa_giveback where soa_id = m.id and dispute_status = 'Disputed';
  if v_disp > 0 and not coalesce(p_with_disputed, false) then raise exception '% give-back row(s) are Disputed. Tick "Finalise with disputed rows" to carry them to next month, or settle them first.', v_disp using errcode = 'restrict_violation'; end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = m.id;
  select coalesce(sum(owed_amount), 0) into v_gb from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';
  select coalesce(jsonb_agg(jsonb_build_object('soa_id', c.soa_id, 'month', c.month, 'amount', c.amount, 'status', c.status) order by c.month), '[]'::jsonb), coalesce(sum(c.amount), 0) into v_snap, v_bf from public.soa_carry_list(m.id) c;
  v_net := round(v_coll - v_exp + m.opening_balance - v_gb + v_bf, 2);
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Finalised', net_payable = v_net, finalised_by = coalesce(v_me, 'Admin'), finalised_at = now(), bf_snapshot = v_snap, disputed_carried = v_disp > 0 where id = m.id;
  perform set_config('app.soa_fn', '', true);
  if v_disp > 0 then
    select id into v_next from public.soa_months where tenant_id = m.tenant_id and agent_id = m.agent_id and month = (m.month + interval '1 month')::date;
    if v_next is not null then perform public._soa_pull_disputed(v_next); end if;
  end if;
  return v_net;
end $fn$;
revoke all on function public.soa_finalise(uuid, boolean) from public, anon;
grant execute on function public.soa_finalise(uuid, boolean) to authenticated;

create or replace function public.soa_complete(p_month uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text; v_to date;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status <> 'Finalised' then raise exception 'Only a Finalised SOA can be completed.' using errcode = 'restrict_violation'; end if;
  if m.receipt_path is null then raise exception 'Upload the payment receipt before completing this SOA.' using errcode = 'restrict_violation'; end if;
  if m.carried_to_soa_id is not null and not m.carry_excluded then
    select month into v_to from public.soa_months where id = m.carried_to_soa_id;
    raise exception 'This SOA was carried forward into %. It closes by itself when that SOA is Completed.', to_char(v_to, 'FMMonth YYYY') using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Completed', completed_by = coalesce(v_me, 'Admin'), completed_at = now() where id = m.id;
  -- G14: the earlier unsettled SOAs this one carried are closed with it
  update public.soa_months set status_before_carry = status, status = 'Completed', carry_closed = true, completed_by = 'Closed with ' || to_char(m.month, 'FMMonth YYYY'), completed_at = now()
   where carried_to_soa_id = m.id and status <> 'Completed' and not carry_excluded;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net, new_net) values (m.tenant_id, m.id, m.agent_id, 'complete', 'Completed. Closing balance carried forward.', v_me, m.net_payable, m.net_payable);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name)
  select x.tenant_id, x.id, x.agent_id, 'carry_close', 'Closed because ' || to_char(m.month, 'FMMonth YYYY') || ' carried it and was Completed', v_me from public.soa_months x where x.carried_to_soa_id = m.id and x.carry_closed;
  perform public.soa_chain(m.agent_id, m.month);
  return m.net_payable;
end $fn$;
revoke all on function public.soa_complete(uuid) from public, anon;
grant execute on function public.soa_complete(uuid) to authenticated;

create or replace function public.soa_reopen(p_month uuid, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text; v_ag text;
begin
  perform public.soa_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for reopening this SOA.' using errcode = 'restrict_violation'; end if;
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Finalised', 'Completed') then raise exception 'Only a Finalised or Completed SOA can be reopened.' using errcode = 'restrict_violation'; end if;
  if m.carry_closed then raise exception 'This SOA was closed because a later SOA carried it. Reopen that SOA instead.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if m.status = 'Completed' and public.soa_other_admins() > 0 then
    if exists (select 1 from public.approvals where entity_type = 'soa_reopen' and entity_id = m.id::text and status = 'Pending') then raise exception 'A reopen of this SOA is already waiting for a second Admin.' using errcode = 'restrict_violation'; end if;
    select name into v_ag from public.agents where id = m.agent_id;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (m.tenant_id, 'soa_reopen', m.id::text, v_ag || ' ' || to_char(m.month, 'Mon YYYY'), 'Reopen the Completed SOA of ' || v_ag || ', ' || to_char(m.month, 'Mon YYYY'), coalesce(v_me, 'Admin'), auth.uid(), 'Pending',
            jsonb_build_object('soaMonthId', m.id, 'reason', trim(p_reason)));
    return 'approval';
  end if;
  perform public._soa_undo_forward(m.id);
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Reopened', completed_by = null, completed_at = null where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net)
  values (m.tenant_id, m.id, m.agent_id, case when m.status = 'Completed' then 'reopen_completed' else 'reopen' end,
          trim(p_reason) || case when m.status = 'Completed' then ' (single approval: no other Admin is active)' else '' end, v_me, m.net_payable);
  return 'reopened';
end $fn$;
revoke all on function public.soa_reopen(uuid, text) from public, anon;
grant execute on function public.soa_reopen(uuid, text) to authenticated;

create or replace function public.decide_soa_reopen(p_approval uuid, p_approve boolean, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare a public.approvals%rowtype; v_me text; m public.soa_months%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'soa_reopen' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.is_admin() then raise exception 'Only a second Admin can decide this.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if a.requested_by_user = auth.uid() or lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this request; a second Admin has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for rejecting.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = trim(p_reason) where id = a.id;
    return;
  end if;
  select * into m from public.soa_months where id = (a.payload ->> 'soaMonthId')::uuid;
  if not found or m.status <> 'Completed' then raise exception 'That SOA is no longer Completed.' using errcode = 'restrict_violation'; end if;
  perform public._soa_undo_forward(m.id);
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Reopened', completed_by = null, completed_at = null where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net)
  values (m.tenant_id, m.id, m.agent_id, 'reopen_completed', (a.payload ->> 'reason') || ' (requested by ' || a.requested_by || ', approved by ' || coalesce(v_me, 'Admin') || ')', a.requested_by, m.net_payable);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $fn$;
revoke all on function public.decide_soa_reopen(uuid, boolean, text) from public, anon;
grant execute on function public.decide_soa_reopen(uuid, boolean, text) to authenticated;

------------------------------------------------------------ G11 Agents to settle
create or replace function public._soa_settle_rows(p_ten uuid) returns table (agent_id uuid, agent_name text, month date, status text, days_since integer, soa_id uuid)
language sql stable security definer set search_path to 'public' as $$
  with months as (select (date_trunc('month', current_date) - (n || ' month')::interval)::date as mo from generate_series(1, 6) n),
  act as (
    select a.id as aid, a.name as aname, mo.mo as mo from public.agents a cross join months mo
     where a.tenant_id = p_ten and (
       exists (select 1 from public.soa_months x join public.soa_lines l on l.month_id = x.id where x.agent_id = a.id and x.month = mo.mo)
       or exists (select 1 from public.ff_shipments s where s.tenant_id = p_ten and s.deleted_at is null and s.agent_ref = a.id and date_trunc('month', public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at)) = mo.mo)
       or exists (select 1 from public.soa_months x where x.agent_id = a.id and x.month = mo.mo and x.status <> 'Completed'))
  )
  select act.aid, act.aname, act.mo,
         case when sm.id is null then 'No SOA' when sm.status in ('Draft', 'Reopened') then 'Draft' else 'Awaiting receipt' end,
         (current_date - ((act.mo + interval '1 month')::date - 1))::int, sm.id
    from act left join public.soa_months sm on sm.tenant_id = p_ten and sm.agent_id = act.aid and sm.month = act.mo
   where (sm.id is null or (sm.status <> 'Completed' and not sm.carry_excluded))
     and not exists (select 1 from public.soa_nothing_to_settle n where n.tenant_id = p_ten and n.agent_id = act.aid and n.month = act.mo)
   order by act.mo, act.aname
$$;
revoke all on function public._soa_settle_rows(uuid) from public, anon, authenticated;

create or replace function public.soa_agents_to_settle() returns table (agent_id uuid, agent_name text, month date, status text, days_since integer, soa_id uuid)
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  return query select * from public._soa_settle_rows(public.auth_tenant_id());
end $fn$;
revoke all on function public.soa_agents_to_settle() from public, anon;
grant execute on function public.soa_agents_to_settle() to authenticated;

create or replace function public.soa_mark_nothing(p_agent uuid, p_month date, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  perform public.soa_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason (for example: no activity).' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = public.auth_tenant_id()) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_nothing_to_settle (tenant_id, agent_id, month, reason, by_name) values (public.auth_tenant_id(), p_agent, date_trunc('month', p_month)::date, trim(p_reason), coalesce(v_me, 'Admin'))
  on conflict (tenant_id, agent_id, month) do update set reason = excluded.reason, by_name = excluded.by_name, at = now();
end $fn$;
revoke all on function public.soa_mark_nothing(uuid, date, text) from public, anon;
grant execute on function public.soa_mark_nothing(uuid, date, text) to authenticated;

-- The email job: on the 7th and the 25th it QUEUES one summary per company while any row is open, but only if the setting is ON (it is OFF).
-- Nothing is ever sent from here; a sender reads the queue once Siddharth's email is set up. Not callable from the browser.
create or replace function public.soa_settle_email_run(p_today date default current_date) returns integer language plpgsql security definer set search_path to 'public' as $fn$
declare t record; v_n integer; v_made integer := 0; v_body text;
begin
  if coalesce((select value from public.security_settings where key = 'soa_settle_emails'), 'false'::jsonb) <> 'true'::jsonb then return 0; end if;
  if extract(day from p_today) not in (7, 25) then return 0; end if;
  for t in select distinct tenant_id from public.soa_months loop
    select count(*)::int, string_agg(r.agent_name || ' ' || to_char(r.month, 'Mon YYYY') || ' (' || r.status || ', ' || r.days_since || ' days)', E'\n') into v_n, v_body from public._soa_settle_rows(t.tenant_id) r;
    if v_n > 0 then insert into public.soa_settle_email_queue (tenant_id, subject, body, rows_open) values (t.tenant_id, 'Agents to settle: ' || v_n || ' open', v_body, v_n); v_made := v_made + 1; end if;
  end loop;
  return v_made;
end $fn$;
revoke all on function public.soa_settle_email_run(date) from public, anon, authenticated;

------------------------------------------------------------ G13 year-end statement
create or replace function public.soa_year_statement_data(p_agent uuid, p_fy text) returns table (month date, soa_id uuid, status text, opening numeric, soa_total numeric, giveback numeric, net_payable numeric, receipt_name text, receipt_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_y integer;
begin
  perform public.soa_admin();
  if p_fy !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'The financial year looks like 2026-27.' using errcode = 'restrict_violation'; end if;
  v_y := substr(p_fy, 1, 4)::int;
  return query
    select gs.mo::date, sm.id, coalesce(sm.status, 'No SOA'), case when sm.status = 'Completed' then sm.opening_balance end,
           case when sm.status = 'Completed' then (select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0) - coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) from public.soa_lines where month_id = sm.id) end,
           case when sm.status = 'Completed' then (select coalesce(sum(owed_amount), 0) from public.soa_giveback where soa_id = sm.id and dispute_status = 'Agreed') end,
           case when sm.status = 'Completed' then sm.net_payable end, case when sm.status = 'Completed' then sm.receipt_name end, case when sm.status = 'Completed' then sm.receipt_at end
      from generate_series(make_date(v_y, 4, 1), make_date(v_y + 1, 3, 1), interval '1 month') gs(mo)
      left join public.soa_months sm on sm.tenant_id = public.auth_tenant_id() and sm.agent_id = p_agent and sm.month = gs.mo::date
     order by 1;
end $fn$;
revoke all on function public.soa_year_statement_data(uuid, text) from public, anon;
grant execute on function public.soa_year_statement_data(uuid, text) to authenticated;

create or replace function public.soa_year_stmt_record(p_agent uuid, p_fy text, p_path text) returns uuid language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_v integer; v_id uuid; v_me text;
begin
  perform public.soa_admin();
  if p_fy !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'The financial year looks like 2026-27.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if p_path is not null and (split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> 'soa') then raise exception 'The statement file must be in the SOA folder.' using errcode = 'restrict_violation'; end if;
  select coalesce(max(version), 0) + 1 into v_v from public.agent_year_statement where tenant_id = v_ten and agent_id = p_agent and financial_year = p_fy;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.agent_year_statement (tenant_id, agent_id, financial_year, version, file_path, generated_by) values (v_ten, p_agent, p_fy, v_v, p_path, coalesce(v_me, 'Admin')) returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.soa_year_stmt_record(uuid, text, text) from public, anon;
grant execute on function public.soa_year_stmt_record(uuid, text, text) to authenticated;

create or replace function public.soa_year_stmt_sign(p_id uuid, p_path text) returns void language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_me text;
begin
  perform public.soa_admin();
  if p_path is null or split_part(p_path, '/', 1) <> v_ten::text or split_part(p_path, '/', 2) <> 'soa' then raise exception 'The signed copy must be uploaded to the SOA folder.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.agent_year_statement set signed_file_path = p_path, confirmed_at = now(), confirmed_by = coalesce(v_me, 'Admin') where id = p_id and tenant_id = v_ten;
  if not found then raise exception 'That statement does not exist.' using errcode = 'no_data_found'; end if;
end $fn$;
revoke all on function public.soa_year_stmt_sign(uuid, text) from public, anon;
grant execute on function public.soa_year_stmt_sign(uuid, text) to authenticated;
