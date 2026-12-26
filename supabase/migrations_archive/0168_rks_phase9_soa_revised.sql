-- RKS Phase 9, REVISED design (supersedes the lines-from-bookings design of 0167; the SOA tables hold no data yet).
--  * lines are typed or uploaded from the agent's Excel statement; nothing is pulled from bookings
--  * one agreement per agent PER PORT; one SOA per agent per month covering all ports
--  * a Final month can be REOPENED by an Admin with a reason (logged); re-finalising recalculates later months' brought-forward balance (logged)
-- Still Admin only, USD only.

drop function if exists public.soa_add_bill(jsonb);
drop table if exists public.soa_agent_bills;

alter table public.soa_agreements add column if not exists port text not null default '';
alter table public.soa_agreements drop constraint if exists soa_agreements_tenant_id_agent_id_ref_key;
alter table public.soa_agreements add constraint soa_agreements_tenant_agent_port_ref_key unique (tenant_id, agent_id, port, ref);

alter table public.soa_months drop constraint if exists soa_months_status_check;
alter table public.soa_months add constraint soa_months_status_check check (status in ('Draft', 'Final', 'Reopened'));

alter table public.soa_lines add column if not exists port text not null default '';
alter table public.soa_lines add column if not exists bl_no text;
alter table public.soa_lines add column if not exists line_date date;
alter table public.soa_lines add column if not exists upload_id uuid;
alter table public.soa_lines add column if not exists source_row integer;
alter table public.soa_lines drop constraint if exists soa_lines_status_check;
alter table public.soa_lines add constraint soa_lines_status_check check (status in ('Matching', 'Above agreed', 'No agreed rate', 'Not matched'));
alter table public.soa_lines drop constraint if exists soa_lines_source_check;
alter table public.soa_lines add constraint soa_lines_source_check check (source in ('typed', 'uploaded', 'dd', 'manual', 'booking', 'invoice', 'bill'));
alter table public.soa_dd add column if not exists port text not null default '';

create table if not exists public.soa_uploads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  month_id uuid not null references public.soa_months(id) on delete cascade,
  agent_id uuid not null references public.agents(id) on delete restrict,
  file_name text not null,
  checksum text not null,
  storage_path text,
  rows_total integer not null default 0,
  rows_added integer not null default 0,
  rows_not_matched integer not null default 0,
  uploaded_by text,
  uploaded_at timestamptz not null default now(),
  unique (tenant_id, agent_id, checksum)
);
create table if not exists public.soa_column_maps (
  tenant_id uuid not null,
  agent_id uuid not null references public.agents(id) on delete cascade,
  mapping jsonb not null,
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, agent_id)
);
create table if not exists public.soa_reopens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  month_id uuid not null references public.soa_months(id) on delete cascade,
  agent_id uuid not null,
  kind text not null check (kind in ('reopen', 'chain')),
  reason text,
  by_name text,
  old_opening numeric(14,2),
  new_opening numeric(14,2),
  old_net numeric(14,2),
  new_net numeric(14,2),
  caused_by_month date,
  at timestamptz not null default now()
);
alter table public.soa_uploads enable row level security;
alter table public.soa_column_maps enable row level security;
alter table public.soa_reopens enable row level security;
drop policy if exists "soa admin read" on public.soa_uploads;
drop policy if exists "soa admin read" on public.soa_column_maps;
drop policy if exists "soa admin read" on public.soa_reopens;
create policy "soa admin read" on public.soa_uploads for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_column_maps for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');
create policy "soa admin read" on public.soa_reopens for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = 'admin');

-- the statement files: private, Admin only (path: <company>/soa/<agent>/<checksum>-<name>)
drop policy if exists "soa files read" on storage.objects;
create policy "soa files read" on storage.objects for select
  using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'soa' and (select public.auth_role()) = 'admin');
drop policy if exists "soa files insert" on storage.objects;
create policy "soa files insert" on storage.objects for insert
  with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'soa' and (select public.auth_role()) = 'admin');

-- the guards: a Final month is locked, except through the SOA functions (which set app.soa_fn) for a reopen or a chain update
create or replace function public.soa_month_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(current_setting('app.soa_fn', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if old.status = 'Final' then raise exception 'A Final month cannot be deleted.' using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if old.status = 'Final' then raise exception 'This month is Final and cannot be changed. An Admin can reopen it with a reason.' using errcode = 'restrict_violation'; end if;
  return new;
end $fn$;

create or replace function public.soa_agreement_on(p_agent uuid, p_port text, p_day date) returns uuid language sql stable security definer set search_path to 'public' as $$
  select id from public.soa_agreements where agent_id = p_agent and tenant_id = public.auth_tenant_id() and lower(trim(port)) = lower(trim(p_port))
     and valid_from <= p_day and (valid_to is null or valid_to >= p_day)
   order by valid_from desc, created_at desc limit 1
$$;

create or replace function public.soa_save_agreement(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_id uuid; v_agent uuid := (p ->> 'agent_id')::uuid; r jsonb; v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = v_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p ->> 'ref'), '') = '' then raise exception 'The agreement needs a reference.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p ->> 'port'), '') = '' then raise exception 'Choose the port this agreement is for.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_agreements (tenant_id, agent_id, port, ref, valid_from, valid_to, created_by)
  values (v_ten, v_agent, trim(p ->> 'port'), trim(p ->> 'ref'), (p ->> 'valid_from')::date, nullif(p ->> 'valid_to', '')::date, v_me) returning id into v_id;
  for r in select * from jsonb_array_elements(coalesce(p -> 'rates', '[]'::jsonb)) loop
    insert into public.soa_agreement_rates (agreement_id, charge_name, item_id, container, rate) values (v_id, trim(r ->> 'charge_name'), nullif(r ->> 'item_id', '')::uuid, r ->> 'container', (r ->> 'rate')::numeric);
  end loop;
  for r in select * from jsonb_array_elements(coalesce(p -> 'dd', '[]'::jsonb)) loop
    insert into public.soa_agreement_dd (agreement_id, container, free_days, rate_per_day) values (v_id, r ->> 'container', (r ->> 'free_days')::int, (r ->> 'rate_per_day')::numeric);
  end loop;
  return v_id;
end $fn$;
revoke all on function public.soa_save_agreement(jsonb) from public, anon;
grant execute on function public.soa_save_agreement(jsonb) to authenticated;

-- a month opens with last month's net payable brought forward when that month is Final (the first month waits for the Admin to type it once)
create or replace function public.soa_open(p_agent uuid, p_month date) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_id uuid; v_prev public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;
  if v_id is null then
    select name into v_me from public.profiles where id = auth.uid();
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = (v_m - interval '1 month')::date and status = 'Final';
    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by) values (v_ten, p_agent, v_m, case when v_prev.id is not null then v_prev.net_payable end, v_me) returning id into v_id;
  end if;
  return v_id;
end $fn$;

-- the status of a line: compared with the agreement of ITS port valid on the booking date (or the line date); an uploaded line with no booking is Not matched
create or replace function public.soa_line_status(p_agent uuid, p_port text, p_day date, p_charge text, p_cont text, p_qty numeric, p_billed numeric, p_unmatched boolean) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_agr uuid; v_rate numeric; v_agreed numeric; v_status text;
begin
  if p_unmatched then return jsonb_build_object('agreed', null, 'status', 'Not matched'); end if;
  v_agr := public.soa_agreement_on(p_agent, p_port, p_day);
  v_rate := case when v_agr is null or p_cont is null then null else public.soa_rate_of(v_agr, p_charge, p_cont) end;
  v_agreed := case when v_rate is null then null else round(v_rate * p_qty, 2) end;
  v_status := public.soa_status(p_billed, v_agreed);
  return jsonb_build_object('agreed', v_agreed, 'status', v_status);
end $fn$;

create or replace function public.soa_add_line(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; v_id uuid; v_billed numeric := (p ->> 'billed_usd')::numeric; v_cont text := nullif(p ->> 'container', ''); v_qty numeric := coalesce(nullif(p ->> 'qty', '')::numeric, 1);
  v_ff uuid := nullif(p ->> 'ff_shipment_id', '')::uuid; v_day date; v_st jsonb; v_sec text := p ->> 'section';
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = (p ->> 'month_id')::uuid and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final. Reopen it first (Admin, with a reason).' using errcode = 'restrict_violation'; end if;
  if coalesce(upper(trim(p ->> 'currency')), 'USD') <> 'USD' then raise exception 'The Statement of Account is in USD only. Convert it and enter the USD amount.' using errcode = 'restrict_violation'; end if;
  if v_sec not in ('A', 'B', 'C', 'D', 'E') or (p ->> 'kind') not in ('collection', 'expense') then raise exception 'Choose a section and collection or expense.' using errcode = 'restrict_violation'; end if;
  if v_billed is null or v_billed < 0 then raise exception 'Enter the billed USD amount.' using errcode = 'restrict_violation'; end if;
  if v_ff is not null and not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = v_ten) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  v_day := coalesce(nullif(p ->> 'line_date', '')::date, m.month);
  v_st := public.soa_line_status(m.agent_id, coalesce(p ->> 'port', ''), v_day, coalesce(p ->> 'charge', ''), v_cont, v_qty, v_billed, false);
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note, port, bl_no, line_date)
  values (v_ten, m.id, m.agent_id, v_ff, v_sec, p ->> 'kind', coalesce(nullif(trim(p ->> 'charge'), ''), 'Charge'), v_cont, v_qty, v_billed, (v_st ->> 'agreed')::numeric, v_st ->> 'status', 'typed', gen_random_uuid(),
          nullif(trim(p ->> 'note'), ''), coalesce(trim(p ->> 'port'), ''), nullif(trim(p ->> 'bl_no'), ''), v_day) returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.soa_add_line(jsonb) from public, anon;
grant execute on function public.soa_add_line(jsonb) to authenticated;

-- link an unmatched line to a booking by hand (Draft or Reopened month)
create or replace function public.soa_link_line(p_line uuid, p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare l public.soa_lines%rowtype; s public.ff_shipments%rowtype; v_st jsonb; m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into l from public.soa_lines where id = p_line and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That line does not exist.' using errcode = 'no_data_found'; end if;
  select * into m from public.soa_months where id = l.month_id;
  if m.status = 'Final' then raise exception 'This month is Final. Reopen it first.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  v_st := public.soa_line_status(l.agent_id, l.port, public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at), l.charge, l.container, l.qty, l.billed_usd, false);
  update public.soa_lines set ff_shipment_id = s.id, section = case when s.booking_type = 'Import' then 'B' else 'A' end, agreed_usd = (v_st ->> 'agreed')::numeric, status = v_st ->> 'status' where id = l.id;
end $fn$;
revoke all on function public.soa_link_line(uuid, uuid) from public, anon;
grant execute on function public.soa_link_line(uuid, uuid) to authenticated;

-- import an uploaded statement: the browser parsed the file and applied the saved mapping; the server matches, checks and stores. Same file twice is refused.
create or replace function public.soa_import(p jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; v_up uuid; r jsonb; s public.ff_shipments%rowtype; v_me text; v_added int := 0; v_nm int := 0; v_total int := 0;
  v_cont text; v_qty numeric; v_amt numeric; v_kind text; v_sec text; v_port text; v_day date; v_st jsonb; v_unmatched boolean; v_ref text; v_bl text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = (p ->> 'month_id')::uuid and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final. Reopen it first.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.soa_uploads where tenant_id = v_ten and agent_id = m.agent_id and checksum = p ->> 'checksum') then raise exception 'This file was already uploaded for this agent.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_uploads (tenant_id, month_id, agent_id, file_name, checksum, storage_path, uploaded_by) values (v_ten, m.id, m.agent_id, p ->> 'file_name', p ->> 'checksum', nullif(p ->> 'storage_path', ''), v_me) returning id into v_up;
  for r in select * from jsonb_array_elements(coalesce(p -> 'rows', '[]'::jsonb)) loop
    v_total := v_total + 1;
    if coalesce(upper(trim(r ->> 'currency')), 'USD') <> 'USD' then raise exception 'Row %: the statement is USD only (this row is %).', r ->> 'row', r ->> 'currency' using errcode = 'restrict_violation'; end if;
    v_amt := (r ->> 'amount')::numeric;
    if v_amt is null or v_amt < 0 then raise exception 'Row %: the amount is not a valid number.', r ->> 'row' using errcode = 'restrict_violation'; end if;
    v_qty := coalesce(nullif(r ->> 'qty', '')::numeric, 1);
    v_cont := public.soa_feet(coalesce(r ->> 'container', ''));
    v_kind := case when lower(coalesce(r ->> 'kind', '')) in ('collection', 'credit', 'cr', 'c') then 'collection' else 'expense' end;
    v_ref := nullif(trim(r ->> 'booking_no'), ''); v_bl := nullif(trim(r ->> 'bl_no'), '');
    s := null;
    if v_ref is not null then select * into s from public.ff_shipments where tenant_id = v_ten and deleted_at is null and lower(ref) = lower(v_ref) limit 1; end if;
    if s.id is null and v_bl is not null then select * into s from public.ff_shipments where tenant_id = v_ten and deleted_at is null and (lower(coalesce(hbl_no, '')) = lower(v_bl) or lower(coalesce(mbl_no, '')) = lower(v_bl)) limit 1; end if;
    v_unmatched := s.id is null;
    v_day := coalesce(nullif(r ->> 'date', '')::date, case when s.id is not null then public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) end, m.month);
    v_sec := case when s.id is null then 'E' when s.booking_type = 'Import' then 'B' else 'A' end;
    v_port := coalesce(nullif(trim(r ->> 'port'), ''), case when s.id is not null then case when s.booking_type = 'Import' then s.destination else s.port_of_loading end end, '');
    v_st := public.soa_line_status(m.agent_id, v_port, v_day, coalesce(r ->> 'charge', ''), v_cont, v_qty, v_amt, v_unmatched);
    insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note, port, bl_no, line_date, upload_id, source_row)
    values (v_ten, m.id, m.agent_id, s.id, v_sec, v_kind, coalesce(nullif(trim(r ->> 'charge'), ''), 'Charge'), v_cont, v_qty, round(v_amt, 2), (v_st ->> 'agreed')::numeric, v_st ->> 'status', 'uploaded', gen_random_uuid(),
            case when v_unmatched then 'Not matched: ' || coalesce(v_ref, v_bl, 'no reference') else null end, v_port, coalesce(v_bl, s.hbl_no, s.mbl_no), v_day, v_up, (r ->> 'row')::int);
    v_added := v_added + 1; if v_unmatched then v_nm := v_nm + 1; end if;
  end loop;
  update public.soa_uploads set rows_total = v_total, rows_added = v_added, rows_not_matched = v_nm where id = v_up;
  return jsonb_build_object('upload_id', v_up, 'added', v_added, 'not_matched', v_nm);
end $fn$;
revoke all on function public.soa_import(jsonb) from public, anon;
grant execute on function public.soa_import(jsonb) to authenticated;

create or replace function public.soa_remove_upload(p_upload uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare u public.soa_uploads%rowtype; m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into u from public.soa_uploads where id = p_upload and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That upload does not exist.' using errcode = 'no_data_found'; end if;
  select * into m from public.soa_months where id = u.month_id;
  if m.status = 'Final' then raise exception 'This month is Final. Reopen it first.' using errcode = 'restrict_violation'; end if;
  delete from public.soa_lines where upload_id = u.id;
  delete from public.soa_uploads where id = u.id;
end $fn$;
revoke all on function public.soa_remove_upload(uuid) from public, anon;
grant execute on function public.soa_remove_upload(uuid) to authenticated;

create or replace function public.soa_save_mapping(p_agent uuid, p_mapping jsonb) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = public.auth_tenant_id()) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.soa_column_maps (tenant_id, agent_id, mapping, updated_by) values (public.auth_tenant_id(), p_agent, p_mapping, v_me)
  on conflict (tenant_id, agent_id) do update set mapping = excluded.mapping, updated_by = excluded.updated_by, updated_at = now();
end $fn$;
revoke all on function public.soa_save_mapping(uuid, jsonb) from public, anon;
grant execute on function public.soa_save_mapping(uuid, jsonb) to authenticated;

-- Detention and demurrage: one row per container of the bookings that this month's lines are tied to; free days and rate from the PORT's agreement
create or replace function public.soa_refresh(p_month uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; c record; v_agr uuid; v_feet text; v_free integer; v_rate numeric; v_days integer;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is Final. Reopen it first.' using errcode = 'restrict_violation'; end if;
  for c in
    select ct.id as cid, ct.container_no, ct.size_type, s.id as sid, s.booking_type, public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) as day,
           (select max(l.port) from public.soa_lines l where l.month_id = m.id and l.ff_shipment_id = s.id and l.port <> '') as port
      from public.ff_containers ct join public.ff_shipments s on s.id = ct.ff_shipment_id
     where s.tenant_id = v_ten and s.deleted_at is null and s.id in (select ff_shipment_id from public.soa_lines where month_id = m.id and ff_shipment_id is not null)
  loop
    v_agr := public.soa_agreement_on(m.agent_id, coalesce(c.port, ''), c.day);
    v_feet := public.soa_feet(c.size_type); v_free := null; v_rate := null; v_days := null;
    select d.free_days, d.rate_per_day into v_free, v_rate from public.soa_agreement_dd d where d.agreement_id = v_agr and d.container = v_feet;
    select (r.done_on - a.done_on) into v_days
      from (select done_on from public.ff_lifecycle_ticks where ff_shipment_id = c.sid and step_name = 'Arrived at POD' and unticked_at is null order by ticked_at desc limit 1) a,
           (select done_on from public.ff_lifecycle_ticks where ff_shipment_id = c.sid and step_name = 'Empty returned' and unticked_at is null order by ticked_at desc limit 1) r;
    insert into public.soa_dd (tenant_id, month_id, ff_shipment_id, container_id, container_no, container, free_days, days_used, rate_per_day, amount, port)
    values (v_ten, m.id, c.sid, c.cid, c.container_no, v_feet, v_free, v_days, v_rate, case when v_rate is null or v_free is null or v_days is null then null else greatest(v_days - v_free, 0) * v_rate end, coalesce(c.port, ''))
    on conflict (month_id, container_id) do update set free_days = excluded.free_days, rate_per_day = excluded.rate_per_day, container = excluded.container, port = excluded.port,
      days_used = coalesce(public.soa_dd.days_used, excluded.days_used),
      amount = case when excluded.rate_per_day is null or excluded.free_days is null or coalesce(public.soa_dd.days_used, excluded.days_used) is null then null else greatest(coalesce(public.soa_dd.days_used, excluded.days_used) - excluded.free_days, 0) * excluded.rate_per_day end;
  end loop;
  delete from public.soa_lines where month_id = m.id and source = 'dd' and source_ref not in (select id from public.soa_dd where month_id = m.id and amount is not null and amount > 0);
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note, port)
  select v_ten, m.id, m.agent_id, d.ff_shipment_id, 'D', 'expense', 'Detention / demurrage ' || d.container_no, d.container, 1, d.amount, d.amount, 'Matching', 'dd', d.id, 'Days used ' || coalesce(d.days_used::text, '-') || ', free ' || coalesce(d.free_days::text, '-'), d.port
    from public.soa_dd d where d.month_id = m.id and d.amount is not null and d.amount > 0
  on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, agreed_usd = excluded.agreed_usd, note = excluded.note, port = excluded.port where public.soa_lines.source = 'dd';
  return jsonb_build_object('ok', true);
end $fn$;

-- recalculate the brought-forward balance of every later month after a re-finalise; a later Final month's net changes too, and each change is logged
create or replace function public.soa_chain(p_agent uuid, p_from date) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); x public.soa_months%rowtype; v_prev public.soa_months%rowtype; v_new_open numeric; v_coll numeric; v_exp numeric; v_new_net numeric; v_n integer := 0; v_me text;
begin
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  for x in select * from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month > p_from order by month loop
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month < x.month order by month desc limit 1;
    exit when v_prev.id is null or v_prev.status <> 'Final' or x.opening_typed;
    v_new_open := v_prev.net_payable;
    if v_new_open is distinct from x.opening_balance then
      if x.status = 'Final' then
        select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = x.id;
        v_new_net := round(v_coll - v_exp + v_new_open, 2);
      else v_new_net := x.net_payable; end if;
      insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_opening, new_opening, old_net, new_net, caused_by_month)
      values (v_ten, x.id, p_agent, 'chain', 'Brought-forward balance recalculated after ' || to_char(p_from, 'Mon YYYY') || ' was re-finalised', v_me, x.opening_balance, v_new_open, x.net_payable, v_new_net, p_from);
      update public.soa_months set opening_balance = v_new_open, net_payable = v_new_net where id = x.id;
      v_n := v_n + 1;
    end if;
  end loop;
  perform set_config('app.soa_fn', '', true);
  return v_n;
end $fn$;
revoke all on function public.soa_chain(uuid, date) from public, anon;

create or replace function public.soa_finalise(p_month uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_coll numeric; v_exp numeric; v_net numeric; v_me text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status = 'Final' then raise exception 'This month is already Final.' using errcode = 'restrict_violation'; end if;
  if m.opening_balance is null then raise exception 'Type the previous balance brought forward first (0.00 if there is none).' using errcode = 'restrict_violation'; end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = m.id;
  v_net := round(v_coll - v_exp + m.opening_balance, 2);
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Final', net_payable = v_net, finalised_by = coalesce(v_me, 'Admin'), finalised_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  perform public.soa_chain(m.agent_id, m.month);
  return v_net;
end $fn$;
revoke all on function public.soa_finalise(uuid) from public, anon;
grant execute on function public.soa_finalise(uuid) to authenticated;

-- the Final months a reopen would change (later months of the same agent that are already Final)
create or replace function public.soa_later_final(p_month uuid) returns table (month date) language plpgsql stable security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  return query select x.month from public.soa_months x where x.tenant_id = m.tenant_id and x.agent_id = m.agent_id and x.month > m.month and x.status = 'Final' order by x.month;
end $fn$;
revoke all on function public.soa_later_final(uuid) from public, anon;
grant execute on function public.soa_later_final(uuid) to authenticated;

create or replace function public.soa_reopen(p_month uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for reopening this month.' using errcode = 'restrict_violation'; end if;
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status <> 'Final' then raise exception 'Only a Final month can be reopened.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Reopened' where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net) values (m.tenant_id, m.id, m.agent_id, 'reopen', trim(p_reason), v_me, m.net_payable);
end $fn$;
revoke all on function public.soa_reopen(uuid, text) from public, anon;
grant execute on function public.soa_reopen(uuid, text) to authenticated;

-- editing helpers follow the new status: Draft and Reopened are editable
create or replace function public.soa_lock_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_month uuid; v_status text;
begin
  v_month := case when tg_op = 'DELETE' then old.month_id else new.month_id end;
  select status into v_status from public.soa_months where id = v_month;
  if v_status = 'Final' then raise exception 'This month is Final and cannot be changed. An Admin can reopen it with a reason.' using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $fn$;

-- a typed line can be deleted while the month is Draft or Reopened (an uploaded one is removed with its whole upload)
create or replace function public.soa_delete_line(p_line uuid) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  delete from public.soa_lines where id = p_line and tenant_id = public.auth_tenant_id() and source in ('typed', 'manual');
  if not found then raise exception 'Only a typed line can be deleted here. Remove an uploaded line with its upload.' using errcode = 'restrict_violation'; end if;
end $fn$;
