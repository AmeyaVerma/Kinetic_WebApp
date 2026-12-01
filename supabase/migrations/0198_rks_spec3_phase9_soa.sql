-- RKS Spec v3 Phase 9: SOA rework. Reuses the SOA tables and functions of 0167 and 0168; nothing is rebuilt.
--  * Status: Draft -> Finalised (awaiting receipt) -> Completed. The old 'Final' months become Completed. Reopened stays (an editable Draft again).
--  * Receipt upload is required before Complete; Complete is the final lock and the closing balance carries forward.
--  * Reopening a Completed SOA needs a SECOND Admin (approval type soa_reopen). With only one active Admin the single approval is recorded.
--  * Agreement and agreed charges are read from the AGENT PROFILE (agent_agreed_charges, built in Phase 8), not soa_agreements.
--  * Cross-check OK / OVER / UNDER / NO RATE, accept with a reason; unmatched lines are linked or marked Overhead with a reason.
--  * Container-number rule (4 letters + 7 digits + check digit) on SOA lines and D&D rows, in the database.
--  * Section rows carry the Litco columns (container, invoice, extra fields); D&D carries three slabs and a commission.
-- Everything stays Admin only (soa_admin(), Admin RLS, Admin storage policy for <company>/soa/...).

------------------------------------------------------------ statuses
alter table public.soa_months drop constraint if exists soa_months_status_check;
do $$ begin perform set_config('app.soa_fn', '1', true); update public.soa_months set status = 'Completed' where status = 'Final'; perform set_config('app.soa_fn', '', true); end $$;
alter table public.soa_months add constraint soa_months_status_check check (status in ('Draft', 'Reopened', 'Finalised', 'Completed'));
alter table public.soa_months add column if not exists currency text not null default 'USD';
alter table public.soa_months add column if not exists receipt_path text, add column if not exists receipt_name text, add column if not exists receipt_by text, add column if not exists receipt_at timestamptz;
alter table public.soa_months add column if not exists completed_by text, add column if not exists completed_at timestamptz;

alter table public.soa_lines drop constraint if exists soa_lines_status_check;
alter table public.soa_lines add constraint soa_lines_status_check check (status in ('Matching', 'Above agreed', 'Below agreed', 'No agreed rate', 'Not matched'));
alter table public.soa_lines add column if not exists container_no text, add column if not exists invoice_no text, add column if not exists extra jsonb not null default '{}'::jsonb;
alter table public.soa_lines add column if not exists overhead boolean not null default false, add column if not exists overhead_reason text;
alter table public.soa_lines add column if not exists accepted boolean not null default false, add column if not exists accept_reason text, add column if not exists accepted_by text;
alter table public.soa_dd add column if not exists bl_no text, add column if not exists vessel text, add column if not exists slabs jsonb, add column if not exists commission_pct numeric(5,2), add column if not exists recovery numeric(14,2);

alter table public.soa_reopens drop constraint if exists soa_reopens_kind_check;
alter table public.soa_reopens add constraint soa_reopens_kind_check check (kind in ('reopen', 'chain', 'complete', 'receipt', 'reopen_completed'));

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type in (
  'bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit',
  'party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change',
  'mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','invoice_note','agent_charges',
  'soa_reopen','soa_no_carry'));

------------------------------------------------------------ locks: Finalised and Completed are read-only
create or replace function public.soa_month_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if coalesce(current_setting('app.soa_fn', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if old.status in ('Finalised', 'Completed') then raise exception 'A Finalised or Completed month cannot be deleted.' using errcode = 'restrict_violation'; end if;
    return old;
  end if;
  if old.status in ('Finalised', 'Completed') then raise exception 'This month is % and cannot be changed. An Admin can reopen it.', old.status using errcode = 'restrict_violation'; end if;
  return new;
end $fn$;
create or replace function public.soa_lock_guard() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare v_month uuid; v_status text;
begin
  v_month := case when tg_op = 'DELETE' then old.month_id else new.month_id end;
  select status into v_status from public.soa_months where id = v_month;
  if v_status in ('Finalised', 'Completed') then raise exception 'This month is % and cannot be changed. An Admin can reopen it.', v_status using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $fn$;

------------------------------------------------------------ container number rule
create or replace function public.soa_container_guard() returns trigger language plpgsql set search_path to 'public' as $fn$
declare v_p text;
begin
  if new.container_no is null or trim(new.container_no) = '' then new.container_no := null; return new; end if;
  if tg_op = 'UPDATE' and new.container_no is not distinct from old.container_no then return new; end if;
  new.container_no := upper(regexp_replace(new.container_no, '[\s-]', '', 'g'));
  v_p := public.iso6346_problem(new.container_no);
  if v_p is not null then raise exception 'Container %: %', new.container_no, v_p using errcode = 'check_violation'; end if;
  return new;
end $fn$;
drop trigger if exists soa_lines_container on public.soa_lines;
create trigger soa_lines_container before insert or update on public.soa_lines for each row execute function public.soa_container_guard();
drop trigger if exists soa_dd_container on public.soa_dd;
create trigger soa_dd_container before insert or update on public.soa_dd for each row execute function public.soa_container_guard();

------------------------------------------------------------ the cross-check reads the agent profile
create or replace function public.soa_status(p_billed numeric, p_agreed numeric) returns text language sql immutable as $$
  select case when p_agreed is null then 'No agreed rate' when p_billed > p_agreed + 0.004 then 'Above agreed' when p_billed < p_agreed - 0.004 then 'Below agreed' else 'Matching' end
$$;
create or replace function public.soa_line_status(p_agent uuid, p_port text, p_day date, p_charge text, p_cont text, p_qty numeric, p_billed numeric, p_unmatched boolean) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_rate numeric; v_agreed numeric;
begin
  if p_unmatched then return jsonb_build_object('agreed', null, 'status', 'Not matched'); end if;
  select c.rate into v_rate from public.agent_agreed_charges c
   where c.agent_id = p_agent and c.tenant_id = public.auth_tenant_id() and c.currency = 'USD' and lower(trim(c.charge)) = lower(trim(coalesce(p_charge, '')))
     and (c.size = 'Any' or c.size = p_cont) and c.valid_from <= p_day and (c.valid_to is null or c.valid_to >= p_day)
   order by (c.size = p_cont) desc, c.valid_from desc limit 1;
  v_agreed := case when v_rate is null then null else round(v_rate * p_qty, 2) end;
  return jsonb_build_object('agreed', v_agreed, 'status', public.soa_status(p_billed, v_agreed));
end $fn$;

------------------------------------------------------------ opening, add line
create or replace function public.soa_set_opening(p_month uuid, p_amount numeric) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This month is % and cannot be changed.', m.status using errcode = 'restrict_violation'; end if;
  update public.soa_months set opening_balance = round(p_amount, 2), opening_typed = true where id = m.id;
end $fn$;

create or replace function public.soa_add_line(p jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; v_id uuid; v_billed numeric := (p ->> 'billed_usd')::numeric; v_cont text := nullif(p ->> 'container', ''); v_qty numeric := coalesce(nullif(p ->> 'qty', '')::numeric, 1);
  v_ff uuid := nullif(p ->> 'ff_shipment_id', '')::uuid; v_day date; v_st jsonb; v_sec text := p ->> 'section'; v_unm boolean;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = (p ->> 'month_id')::uuid and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This month is %. Reopen it first.', m.status using errcode = 'restrict_violation'; end if;
  if coalesce(upper(trim(p ->> 'currency')), 'USD') <> 'USD' then raise exception 'The Statement of Account is in USD only. Convert it and enter the USD amount.' using errcode = 'restrict_violation'; end if;
  if v_sec not in ('A', 'B', 'C', 'D', 'E') or (p ->> 'kind') not in ('collection', 'expense') then raise exception 'Choose a section and collection or expense.' using errcode = 'restrict_violation'; end if;
  if v_billed is null or v_billed < 0 then raise exception 'Enter the billed USD amount.' using errcode = 'restrict_violation'; end if;
  if v_ff is not null and not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = v_ten) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  v_day := coalesce(nullif(p ->> 'line_date', '')::date, m.month);
  -- no booking given: try the B/L number, then the container number
  if v_ff is null and nullif(trim(p ->> 'bl_no'), '') is not null then
    select id into v_ff from public.ff_shipments where tenant_id = v_ten and deleted_at is null and (lower(coalesce(hbl_no, '')) = lower(trim(p ->> 'bl_no')) or lower(coalesce(mbl_no, '')) = lower(trim(p ->> 'bl_no'))) limit 1;
  end if;
  if v_ff is null and nullif(trim(p ->> 'container_no'), '') is not null then
    select ct.ff_shipment_id into v_ff from public.ff_containers ct join public.ff_shipments s on s.id = ct.ff_shipment_id
     where s.tenant_id = v_ten and s.deleted_at is null and upper(ct.container_no) = upper(regexp_replace(p ->> 'container_no', '[\s-]', '', 'g')) limit 1;
  end if;
  v_unm := v_ff is null and v_sec <> 'E';
  v_st := public.soa_line_status(m.agent_id, coalesce(p ->> 'port', ''), v_day, coalesce(p ->> 'charge', ''), v_cont, v_qty, v_billed, v_unm);
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note, port, bl_no, line_date, container_no, invoice_no, extra)
  values (v_ten, m.id, m.agent_id, v_ff, v_sec, p ->> 'kind', coalesce(nullif(trim(p ->> 'charge'), ''), 'Charge'), v_cont, v_qty, v_billed, (v_st ->> 'agreed')::numeric, v_st ->> 'status', 'typed', gen_random_uuid(),
          nullif(trim(p ->> 'note'), ''), coalesce(trim(p ->> 'port'), ''), nullif(trim(p ->> 'bl_no'), ''), v_day, nullif(trim(p ->> 'container_no'), ''), nullif(trim(p ->> 'invoice_no'), ''), coalesce(p -> 'extra', '{}'::jsonb)) returning id into v_id;
  return v_id;
end $fn$;
revoke all on function public.soa_add_line(jsonb) from public, anon;
grant execute on function public.soa_add_line(jsonb) to authenticated;

-- re-run the cross-check on every line of an open month (after the agent's agreed charges changed)
create or replace function public.soa_recheck(p_month uuid) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; l public.soa_lines%rowtype; v_st jsonb; v_n integer := 0;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This month is %. Reopen it first.', m.status using errcode = 'restrict_violation'; end if;
  for l in select * from public.soa_lines where month_id = m.id and source <> 'dd' and (ff_shipment_id is not null or status <> 'Not matched') loop
    v_st := public.soa_line_status(l.agent_id, l.port, coalesce(l.line_date, m.month), l.charge, l.container, l.qty, l.billed_usd, false);
    update public.soa_lines set agreed_usd = (v_st ->> 'agreed')::numeric, status = v_st ->> 'status', accepted = case when v_st ->> 'status' = 'Matching' then false else accepted end where id = l.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $fn$;
revoke all on function public.soa_recheck(uuid) from public, anon;
grant execute on function public.soa_recheck(uuid) to authenticated;

-- accept a difference (OVER, UNDER or NO RATE) with a reason
create or replace function public.soa_accept_line(p_line uuid, p_reason text, p_on boolean default true) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare v_me text;
begin
  perform public.soa_admin();
  if p_on and coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for accepting this difference.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.soa_lines set accepted = p_on, accept_reason = case when p_on then trim(p_reason) end, accepted_by = case when p_on then v_me end
   where id = p_line and tenant_id = public.auth_tenant_id() and status in ('Above agreed', 'Below agreed', 'No agreed rate');
  if not found then raise exception 'Only a line that is OVER, UNDER or NO RATE can be accepted.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.soa_accept_line(uuid, text, boolean) from public, anon;
grant execute on function public.soa_accept_line(uuid, text, boolean) to authenticated;

-- an unmatched line is either linked to a booking (soa_link_line) or marked Overhead by the Admin with a reason
create or replace function public.soa_set_overhead(p_line uuid, p_reason text, p_on boolean default true) returns void
language plpgsql security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  if p_on and coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason this line is an overhead.' using errcode = 'restrict_violation'; end if;
  update public.soa_lines set overhead = p_on, overhead_reason = case when p_on then trim(p_reason) end
   where id = p_line and tenant_id = public.auth_tenant_id() and status = 'Not matched';
  if not found then raise exception 'Only an unmatched line can be marked Overhead.' using errcode = 'restrict_violation'; end if;
end $fn$;
revoke all on function public.soa_set_overhead(uuid, text, boolean) from public, anon;
grant execute on function public.soa_set_overhead(uuid, text, boolean) to authenticated;

-- lines of this month that the same agent also has, for the same booking/container/B-L and charge, in another SOA
create or replace function public.soa_duplicates(p_month uuid) returns table (line_id uuid, other_month date, other_status text)
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  return query
    select a.id, m2.month, m2.status
      from public.soa_lines a join public.soa_months m1 on m1.id = a.month_id
      join public.soa_lines b on b.agent_id = a.agent_id and b.month_id <> a.month_id and lower(trim(b.charge)) = lower(trim(a.charge))
       and ((a.ff_shipment_id is not null and a.ff_shipment_id = b.ff_shipment_id and coalesce(a.container_no, '') = coalesce(b.container_no, ''))
         or (a.container_no is not null and a.container_no = b.container_no))
      join public.soa_months m2 on m2.id = b.month_id
     where a.month_id = p_month and m1.tenant_id = public.auth_tenant_id() and a.source <> 'dd';
end $fn$;
revoke all on function public.soa_duplicates(uuid) from public, anon;
grant execute on function public.soa_duplicates(uuid) to authenticated;

------------------------------------------------------------ D&D: three slabs, commission
create or replace function public.soa_set_dd_slabs(p_id uuid, p_slabs jsonb, p_commission numeric) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare s jsonb; v_rec numeric := 0; v_days integer := 0;
begin
  perform public.soa_admin();
  if jsonb_typeof(p_slabs) <> 'array' or jsonb_array_length(p_slabs) > 3 then raise exception 'There are at most three slabs.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_commission, 0) < 0 or coalesce(p_commission, 0) > 100 then raise exception 'Commission is a percentage from 0 to 100.' using errcode = 'restrict_violation'; end if;
  for s in select * from jsonb_array_elements(p_slabs) loop
    if coalesce((s ->> 'days')::numeric, -1) < 0 or coalesce((s ->> 'rate')::numeric, -1) < 0 then raise exception 'Slab days and rate cannot be negative.' using errcode = 'restrict_violation'; end if;
    v_rec := v_rec + (s ->> 'days')::numeric * (s ->> 'rate')::numeric; v_days := v_days + (s ->> 'days')::integer;
  end loop;
  update public.soa_dd set slabs = p_slabs, commission_pct = p_commission, recovery = round(v_rec, 2), days_used = v_days + coalesce(free_days, 0),
         amount = round(v_rec * (1 - coalesce(p_commission, 0) / 100), 2)
   where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That row does not exist.' using errcode = 'no_data_found'; end if;
  delete from public.soa_lines where source = 'dd' and source_ref = p_id and exists (select 1 from public.soa_dd d where d.id = p_id and coalesce(d.amount, 0) <= 0);
  insert into public.soa_lines (tenant_id, month_id, agent_id, ff_shipment_id, section, kind, charge, container, qty, billed_usd, agreed_usd, status, source, source_ref, note, port, bl_no, container_no)
  select d.tenant_id, d.month_id, m.agent_id, d.ff_shipment_id, 'D', 'collection', 'Detention / demurrage ' || d.container_no, d.container, 1, d.amount, d.amount, 'Matching', 'dd', d.id,
         'Recovery ' || coalesce(d.recovery, 0)::text || ', commission ' || coalesce(d.commission_pct, 0)::text || '%', d.port, d.bl_no, d.container_no
    from public.soa_dd d join public.soa_months m on m.id = d.month_id where d.id = p_id and d.amount > 0
  on conflict (month_id, source, source_ref) do update set billed_usd = excluded.billed_usd, agreed_usd = excluded.agreed_usd, note = excluded.note;
end $fn$;
revoke all on function public.soa_set_dd_slabs(uuid, jsonb, numeric) from public, anon;
grant execute on function public.soa_set_dd_slabs(uuid, jsonb, numeric) to authenticated;

-- refresh keeps the slabs an Admin typed (the lock guard now covers Finalised/Completed)
create or replace function public.soa_refresh(p_month uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); m public.soa_months%rowtype; c record; v_free integer; v_rate numeric; v_days integer; v_feet text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = v_ten;
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status in ('Finalised', 'Completed') then raise exception 'This month is %. Reopen it first.', m.status using errcode = 'restrict_violation'; end if;
  for c in
    select ct.id as cid, ct.container_no, ct.size_type, s.id as sid, s.hbl_no, s.vessel_name, public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) as day,
           (select max(l.port) from public.soa_lines l where l.month_id = m.id and l.ff_shipment_id = s.id and l.port <> '') as port
      from public.ff_containers ct join public.ff_shipments s on s.id = ct.ff_shipment_id
     where s.tenant_id = v_ten and s.deleted_at is null and s.id in (select ff_shipment_id from public.soa_lines where month_id = m.id and ff_shipment_id is not null)
  loop
    v_feet := public.soa_feet(c.size_type);
    select (select (ct2.done_on) from public.ff_lifecycle_ticks ct2 where ct2.ff_shipment_id = c.sid and ct2.step_name = 'Empty returned' and ct2.unticked_at is null order by ct2.ticked_at desc limit 1)
         - (select (ct1.done_on) from public.ff_lifecycle_ticks ct1 where ct1.ff_shipment_id = c.sid and ct1.step_name = 'Arrived at POD' and ct1.unticked_at is null order by ct1.ticked_at desc limit 1) into v_days;
    select cc.rate into v_rate from public.agent_agreed_charges cc
     where cc.agent_id = m.agent_id and cc.tenant_id = v_ten and cc.currency = 'USD' and lower(cc.charge) like '%detention%' and (cc.size = 'Any' or cc.size = v_feet)
       and cc.valid_from <= c.day and (cc.valid_to is null or cc.valid_to >= c.day) order by (cc.size = v_feet) desc, cc.valid_from desc limit 1;
    v_free := null;
    insert into public.soa_dd (tenant_id, month_id, ff_shipment_id, container_id, container_no, container, free_days, days_used, rate_per_day, amount, port, bl_no, vessel)
    values (v_ten, m.id, c.sid, c.cid, c.container_no, v_feet, v_free, v_days, v_rate, null, coalesce(c.port, ''), c.hbl_no, c.vessel_name)
    on conflict (month_id, container_id) do update set container = excluded.container, port = excluded.port, bl_no = excluded.bl_no, vessel = excluded.vessel;
  end loop;
  return jsonb_build_object('ok', true);
end $fn$;

------------------------------------------------------------ opening a month, carrying the balance (only Completed months carry)
create or replace function public.soa_open(p_agent uuid, p_month date) returns uuid
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; v_id uuid; v_prev public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  if not exists (select 1 from public.agents where id = p_agent and tenant_id = v_ten) then raise exception 'That agent does not exist.' using errcode = 'no_data_found'; end if;
  select id into v_id from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = v_m;
  if v_id is null then
    select name into v_me from public.profiles where id = auth.uid();
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month = (v_m - interval '1 month')::date and status = 'Completed';
    insert into public.soa_months (tenant_id, agent_id, month, opening_balance, created_by) values (v_ten, p_agent, v_m, case when v_prev.id is not null then v_prev.net_payable end, v_me) returning id into v_id;
  end if;
  return v_id;
end $fn$;

-- does an SOA already exist (the screen asks "Create SOA for ...?" before making one)
create or replace function public.soa_exists(p_agent uuid, p_month date) returns boolean
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  perform public.soa_admin();
  return exists (select 1 from public.soa_months where tenant_id = public.auth_tenant_id() and agent_id = p_agent and month = date_trunc('month', p_month)::date);
end $fn$;
revoke all on function public.soa_exists(uuid, date) from public, anon;
grant execute on function public.soa_exists(uuid, date) to authenticated;

create or replace function public.soa_chain(p_agent uuid, p_from date) returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ten uuid := public.auth_tenant_id(); x public.soa_months%rowtype; v_prev public.soa_months%rowtype; v_new_open numeric; v_coll numeric; v_exp numeric; v_new_net numeric; v_n integer := 0; v_me text;
begin
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  for x in select * from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month > p_from order by month loop
    select * into v_prev from public.soa_months where tenant_id = v_ten and agent_id = p_agent and month < x.month order by month desc limit 1;
    exit when v_prev.id is null or v_prev.status <> 'Completed' or x.opening_typed;
    v_new_open := v_prev.net_payable;
    if v_new_open is distinct from x.opening_balance then
      if x.status in ('Finalised', 'Completed') then
        select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = x.id;
        v_new_net := round(v_coll - v_exp + v_new_open, 2);
      else v_new_net := x.net_payable; end if;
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

------------------------------------------------------------ Finalise, receipt, Complete, Reopen
drop function if exists public.soa_finalise(uuid);
create or replace function public.soa_finalise(p_month uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_coll numeric; v_exp numeric; v_net numeric; v_me text; v_unm integer; v_nr integer;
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
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_coll, v_exp from public.soa_lines where month_id = m.id;
  v_net := round(v_coll - v_exp + m.opening_balance, 2);
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Finalised', net_payable = v_net, finalised_by = coalesce(v_me, 'Admin'), finalised_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  return v_net;
end $fn$;
revoke all on function public.soa_finalise(uuid) from public, anon;
grant execute on function public.soa_finalise(uuid) to authenticated;

create or replace function public.soa_attach_receipt(p_month uuid, p_path text, p_name text) returns void
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status <> 'Finalised' then raise exception 'A receipt is attached to a Finalised SOA.' using errcode = 'restrict_violation'; end if;
  if p_path is null or split_part(p_path, '/', 1) <> m.tenant_id::text or split_part(p_path, '/', 2) <> 'soa' then raise exception 'The receipt must be uploaded to the SOA folder.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set receipt_path = p_path, receipt_name = p_name, receipt_by = v_me, receipt_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name) values (m.tenant_id, m.id, m.agent_id, 'receipt', 'Payment receipt attached: ' || coalesce(p_name, ''), v_me);
end $fn$;
revoke all on function public.soa_attach_receipt(uuid, text, text) from public, anon;
grant execute on function public.soa_attach_receipt(uuid, text, text) to authenticated;

create or replace function public.soa_complete(p_month uuid) returns numeric
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status <> 'Finalised' then raise exception 'Only a Finalised SOA can be completed.' using errcode = 'restrict_violation'; end if;
  if m.receipt_path is null then raise exception 'Upload the payment receipt before completing this SOA.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Completed', completed_by = coalesce(v_me, 'Admin'), completed_at = now() where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net, new_net) values (m.tenant_id, m.id, m.agent_id, 'complete', 'Completed. Closing balance carried forward.', v_me, m.net_payable, m.net_payable);
  perform public.soa_chain(m.agent_id, m.month);
  return m.net_payable;
end $fn$;
revoke all on function public.soa_complete(uuid) from public, anon;
grant execute on function public.soa_complete(uuid) to authenticated;

create or replace function public.soa_later_final(p_month uuid) returns table (month date) language plpgsql stable security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype;
begin
  perform public.soa_admin();
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  return query select x.month from public.soa_months x where x.tenant_id = m.tenant_id and x.agent_id = m.agent_id and x.month > m.month and x.status in ('Finalised', 'Completed') order by x.month;
end $fn$;

-- number of other Admins who could be the second approver (active, same company)
create or replace function public.soa_other_admins() returns integer language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.profiles p where p.role = 'admin' and p.status = 'Active' and p.id <> auth.uid() and (p.tenant_id = public.auth_tenant_id() or p.active_tenant_id = public.auth_tenant_id())
$$;
revoke all on function public.soa_other_admins() from public, anon;
grant execute on function public.soa_other_admins() to authenticated;

-- Reopen: Finalised -> Reopened by an Admin with a reason. Completed -> needs a second Admin (approval); with no other Admin, one approval is recorded.
drop function if exists public.soa_reopen(uuid, text);
create or replace function public.soa_reopen(p_month uuid, p_reason text) returns text
language plpgsql security definer set search_path to 'public' as $fn$
declare m public.soa_months%rowtype; v_me text; v_ag text;
begin
  perform public.soa_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for reopening this SOA.' using errcode = 'restrict_violation'; end if;
  select * into m from public.soa_months where id = p_month and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That month does not exist.' using errcode = 'no_data_found'; end if;
  if m.status not in ('Finalised', 'Completed') then raise exception 'Only a Finalised or Completed SOA can be reopened.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if m.status = 'Completed' and public.soa_other_admins() > 0 then
    if exists (select 1 from public.approvals where entity_type = 'soa_reopen' and entity_id = m.id::text and status = 'Pending') then raise exception 'A reopen of this SOA is already waiting for a second Admin.' using errcode = 'restrict_violation'; end if;
    select name into v_ag from public.agents where id = m.agent_id;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (m.tenant_id, 'soa_reopen', m.id::text, v_ag || ' ' || to_char(m.month, 'Mon YYYY'), 'Reopen the Completed SOA of ' || v_ag || ', ' || to_char(m.month, 'Mon YYYY'), coalesce(v_me, 'Admin'), auth.uid(), 'Pending',
            jsonb_build_object('soaMonthId', m.id, 'reason', trim(p_reason)));
    return 'approval';
  end if;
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
  perform set_config('app.soa_fn', '1', true);
  update public.soa_months set status = 'Reopened', completed_by = null, completed_at = null where id = m.id;
  perform set_config('app.soa_fn', '', true);
  insert into public.soa_reopens (tenant_id, month_id, agent_id, kind, reason, by_name, old_net)
  values (m.tenant_id, m.id, m.agent_id, 'reopen_completed', (a.payload ->> 'reason') || ' (requested by ' || a.requested_by || ', approved by ' || coalesce(v_me, 'Admin') || ')', a.requested_by, m.net_payable);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $fn$;
revoke all on function public.decide_soa_reopen(uuid, boolean, text) from public, anon;
grant execute on function public.decide_soa_reopen(uuid, boolean, text) to authenticated;

-- the new tables and columns stay behind the same Admin-only rules; re-assert the audit trail on the month
drop trigger if exists soa_months_audit on public.soa_months;
create trigger soa_months_audit after insert or update on public.soa_months for each row execute function public.audit_row_change();
