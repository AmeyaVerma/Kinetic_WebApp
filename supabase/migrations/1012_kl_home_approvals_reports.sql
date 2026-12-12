-- 1012 Kinetic P11: Home (K01), the hazardous booking approval (K21), and the reads the NVOCC reports use.
-- Kinetic only: every function checks kl_on() (the Kinetic tenant with kinetic_rules on) and every trigger checks
-- kl_tenant(new.tenant_id), so RKS and Fedrex behave exactly as before.
--
--   1. Hazardous booking (spec section 6, edge case 16). Main already raises a 'hazardous_cargo' approval when a booking
--      is marked hazardous (bk_haz_approval, 0259). At Kinetic the CRO and the House BL now wait until an Admin approves it.
--      The approval row also gets its booking_id, so K21 links to the booking. No amount is ever put in the payload.
--   2. kl_home_fleet(p_days): boxes per port (available, out or loaded, M&R) and the boxes export bookings need in the next
--      p_days days. Counts only; Admin or the Fleet tick (kl.fleet.view).
--   3. kl_home_steps(): open NVOCC bookings with the next step that is due, for the staff Home ("Your list today",
--      "bookings by step") and the step report. No money.
--   4. kl_home_money(): this month's money for the Admin Home and the Admin report (sell, buy, rebate, agency commission,
--      profit; detention billed and waived, M&R recovered and on Kinetic's account, lease income). Admin only
--      (kl_sees_profit), never tickable.
--
-- Nothing here changes a stored row. Proof: 1012_proof.sql (BEGIN; checks; ROLLBACK;).

-- ---------------------------------------------------------------------------
-- 1. Hazardous booking: approval before CRO and House BL
-- ---------------------------------------------------------------------------
create or replace function public.kl_haz_problem(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  select case
    when not exists (select 1 from public.bookings b where b.id = p_booking and b.hazmat_status = 'Haz') then null
    when exists (select 1 from public.approvals a where a.entity_type = 'hazardous_cargo' and a.entity_id = p_booking::text and a.status = 'Approved') then null
    when exists (select 1 from public.approvals a where a.entity_type = 'hazardous_cargo' and a.entity_id = p_booking::text and a.status = 'Pending')
      then 'Hazardous cargo: the CRO and the BL wait for an Admin to approve the booking (it is on Approvals).'
    else 'Hazardous cargo: an Admin declined this booking. Ask again from the booking once the cargo details are fixed.'
  end $$;
revoke all on function public.kl_haz_problem(uuid) from public, anon;
grant execute on function public.kl_haz_problem(uuid) to authenticated;

create or replace function public.kl_haz_gate_cro() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if new.status = 'Issued' and new.voided_at is null and (tg_op = 'INSERT' or old.status is distinct from 'Issued') then
    v := public.kl_haz_problem(new.booking_id);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists kl_haz_gate_cro on public.cro_documents;
create trigger kl_haz_gate_cro before insert or update of status on public.cro_documents for each row execute function public.kl_haz_gate_cro();

create or replace function public.kl_haz_gate_bl() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if not public.kl_tenant(new.tenant_id) or new.role is distinct from 'House' or new.booking_id is null then return new; end if;
  if (new.status in ('Issued', 'Released') and (tg_op = 'INSERT' or old.status is distinct from new.status))
     or (new.lifecycle in ('Approved', 'Released') and (tg_op = 'INSERT' or old.lifecycle is distinct from new.lifecycle)) then
    v := public.kl_haz_problem(new.booking_id);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
drop trigger if exists kl_haz_gate_bl on public.bls;
create trigger kl_haz_gate_bl before insert or update of status, lifecycle on public.bls for each row execute function public.kl_haz_gate_bl();

-- The approval main raises carries the booking only in entity_id and the payload; Kinetic also fills booking_id.
create or replace function public.kl_approval_booking_link() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.entity_type = 'hazardous_cargo' and new.booking_id is null and public.kl_tenant(new.tenant_id)
     and exists (select 1 from public.bookings b where b.id::text = new.entity_id and b.tenant_id = new.tenant_id) then
    new.booking_id := new.entity_id::uuid;
  end if;
  return new;
end $$;
drop trigger if exists kl_approval_booking_link on public.approvals;
create trigger kl_approval_booking_link before insert on public.approvals for each row execute function public.kl_approval_booking_link();

-- Ask again after a decline (staff with the booking open). The payload holds the UN number and class, never an amount.
create or replace function public.kl_request_haz_approval(p_booking uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b record; v_id uuid;
begin
  if not (public.kl_on() and public.can_read_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.commodity, x.hazmat_status, x.hazmat_details into b
    from public.bookings x where x.id = p_booking and x.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'Booking not found.'; end if;
  if b.hazmat_status is distinct from 'Haz' then raise exception 'This booking is not marked hazardous.'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'hazardous_cargo' and a.entity_id = p_booking::text and a.status in ('Pending', 'Approved')) then
    raise exception 'This booking already has a hazardous approval waiting or given.';
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
  values (b.tenant_id, 'hazardous_cargo', p_booking::text, p_booking, b.booking_ref,
          'Hazardous cargo on ' || b.booking_ref || ': ' || coalesce(b.commodity, ''),
          coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), auth.uid(), 'Pending',
          jsonb_build_object('booking_id', p_booking, 'un_number', b.hazmat_details ->> 'unNo', 'imo_class', b.hazmat_details ->> 'imoClass'))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_request_haz_approval(uuid) from public, anon;
grant execute on function public.kl_request_haz_approval(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Fleet by port, with the boxes export bookings need soon (counts only)
-- ---------------------------------------------------------------------------
create or replace function public.kl_home_fleet(p_days integer default 14)
returns table (port text, available integer, out_or_loaded integer, mnr integer, need integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_to date := current_date + greatest(coalesce(p_days, 14), 1);
begin
  if not (public.kl_on() and (public.is_admin() or public.can('kl.fleet.view'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  with box as (
    select public.kl_box_port(c) p, public.kl_fleet_group(c.fleet_status) g
      from public.containers c where c.tenant_id = public.auth_tenant_id()
  ), counts as (
    select b.p,
           count(*) filter (where b.g = 'Available')::int av,
           count(*) filter (where b.g in ('Out with customer', 'Laden at port', 'On water'))::int ol,
           count(*) filter (where b.g = 'M&R')::int mr
      from box b group by 1
  ), need as (
    select coalesce(nullif(trim(bk.pol), ''), '—') p,
           sum(greatest(coalesce(nullif(bk.container_qty, 0), nullif(substring(coalesce(bk.number_of_containers, '') from '\d+'), '')::int, 0)
             - (select count(*) from public.booking_containers bc where bc.booking_id = bk.id and bc.picked_at is not null
                  and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated')), 0))::int n
      from public.bookings bk
     where bk.tenant_id = public.auth_tenant_id() and bk.module = 'nvocc' and bk.direction = 'Export'
       and not coalesce(bk.cancelled, false) and not coalesce(bk.voided, false) and not coalesce(bk.is_test, false)
       and bk.etd::date between current_date and v_to
     group by 1
  ), keys as (select c.p from counts c union select n.p from need n)
  select k.p, coalesce(c.av, 0), coalesce(c.ol, 0), coalesce(c.mr, 0), coalesce(n.n, 0)
    from keys k left join counts c on c.p = k.p left join need n on n.p = k.p
   where k.p <> '—' or coalesce(n.n, 0) > 0
   order by coalesce(c.av, 0) + coalesce(c.ol, 0) + coalesce(c.mr, 0) desc, k.p;
end $$;
revoke all on function public.kl_home_fleet(integer) from public, anon;
grant execute on function public.kl_home_fleet(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Next step per open booking (no money)
-- ---------------------------------------------------------------------------
create or replace function public.kl_home_steps()
returns table (booking_id uuid, booking_ref text, direction text, customer text, status text, step text, step_label text, due_on date, detail text)
language plpgsql stable security definer set search_path to 'public' as $$
declare r record; v_status text; v_vgm text;
begin
  if not (public.kl_on() and public.can_read_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  for r in
    select b.id, b.booking_ref, b.direction, b.booking_party_name, b.etd, b.eta, b.planned_vgm_cutoff, b.planned_si_cutoff, b.planned_gate_open,
           b.pol, b.pod, b.vessel_name, b.voyage_no
      from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc'
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false)
       and (b.etd is null or b.etd > now() - interval '120 days')
  loop
    v_status := public.kl_booking_status(r.id);
    booking_id := r.id; booking_ref := r.booking_ref; direction := r.direction; customer := r.booking_party_name; status := v_status;
    step := null; step_label := null; due_on := null; detail := null;
    if v_status = 'Hold' then
      step := 'hold'; step_label := 'On hold'; detail := 'An Admin put this booking on hold';
    elsif r.direction = 'Export' and v_status = 'Booked' then
      step := 'cro'; step_label := 'Send CRO'; due_on := coalesce(r.planned_gate_open, r.etd)::date;
      detail := coalesce(r.pol, '') || ' to ' || coalesce(r.pod, '');
    elsif r.direction = 'Export' and v_status in ('CRO issued', 'Empty out', 'Gated in') then
      v_vgm := public.booking_vgm_missing(r.id);
      if v_vgm is not null then
        step := 'vgm'; step_label := 'Chase VGM or SI'; due_on := coalesce(r.planned_vgm_cutoff, r.planned_si_cutoff, r.etd)::date; detail := v_vgm;
      elsif v_status = 'Gated in' then
        step := 'hbl'; step_label := 'HBL draft with customer'; due_on := r.etd::date; detail := 'HBL not approved yet';
      end if;
    elsif v_status = 'BL approved' then
      step := 'sail'; step_label := 'Waiting to sail'; due_on := r.etd::date; detail := coalesce(r.vessel_name || ' ' || coalesce(r.voyage_no, ''), '');
    elsif v_status = 'Sailed' then
      step := 'prealert'; step_label := 'Sailed, BL not released'; due_on := r.eta::date; detail := 'Pre-alert to the agent at ' || coalesce(r.pod, 'POD');
    elsif r.direction = 'Import' and v_status in ('Booked', 'CRO issued') and r.eta is not null and r.eta::date <= current_date + 7 then
      step := 'arrival'; step_label := 'Import arriving this week'; due_on := r.eta::date; detail := coalesce(r.vessel_name || ' ' || coalesce(r.voyage_no, ''), '');
    elsif v_status in ('Arrived', 'Delivered') then
      step := 'return'; step_label := 'Empty return due'; due_on := null; detail := 'Boxes still out';
    end if;
    if step is not null then return next; end if;
  end loop;
end $$;
revoke all on function public.kl_home_steps() from public, anon;
grant execute on function public.kl_home_steps() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. This month's money (Admin only). Each currency is its own row; nothing is converted, because no exchange-rate
--    table exists and staff never type rates (question 42).
-- ---------------------------------------------------------------------------
create or replace function public.kl_home_money(p_month date default null)
returns table (section text, line text, currency text, amount numeric, note text)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_from date := date_trunc('month', coalesce(p_month, current_date))::date; v_to date;
begin
  if not (public.kl_on() and public.kl_sees_profit()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_to := (v_from + interval '1 month')::date;
  return query
  with bk as (
    select b.id from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and not coalesce(b.is_test, false)
       and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)
       and b.etd >= v_from and b.etd < v_to
  ), ch as (
    select c.currency cur,
           sum(case when c.type = 'sell' and c.charge_name not ilike '%rebate%' then c.amount else 0 end) sell,
           sum(case when c.type = 'buy' and c.charge_name not ilike '%rebate%' then c.amount else 0 end) buy,
           sum(case when c.charge_name ilike '%rebate%' then c.amount else 0 end) rebate
      from public.booking_charges c join bk on bk.id = c.booking_id group by 1
  ), com as (
    select s.currency cur, sum(coalesce(l.agent_due, 0)) amt
      from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
     where s.tenant_id = public.auth_tenant_id() and s.month = v_from and l.kind = 'commission' and not coalesce(l.removed, false)
     group by 1
  ), cur as (select ch.cur from ch union select com.cur from com)
  select 'month', x.line, x.cur, x.amt, null::text from (
    select c.cur, 1 o, 'Sell' line, coalesce(ch.sell, 0) amt from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 2, 'Buy (slots, depot, haulage)', coalesce(ch.buy, 0) from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 3, 'Rebate', coalesce(ch.rebate, 0) from cur c left join ch on ch.cur = c.cur
    union all select c.cur, 4, 'Agency commission', coalesce(com.amt, 0) from cur c left join com on com.cur = c.cur
    union all select c.cur, 5, 'Profit', coalesce(ch.sell, 0) - coalesce(ch.buy, 0) - coalesce(ch.rebate, 0) - coalesce(com.amt, 0)
      from cur c left join ch on ch.cur = c.cur left join com on com.cur = c.cur
  ) x order by x.cur, x.o;

  return query
  select 'dnd', 'Detention billed', d.currency, sum(d.amount), count(*)::text || ' box lines'
    from public.dnd_billing d
   where d.tenant_id = public.auth_tenant_id() and d.status <> 'cancelled' and d.created_at >= v_from and d.created_at < v_to
   group by d.currency;

  return query
  select 'dnd', 'Detention waived', null::text, null::numeric,
         coalesce(sum(w.days), 0)::text || ' days, ' || count(*)::text || ' approvals'
    from public.dnd_waivers w
   where w.tenant_id = public.auth_tenant_id() and w.created_at >= v_from and w.created_at < v_to
  having count(*) > 0;

  return query
  select 'dnd', case when e.charge_to = 'kinetic' then 'M&R on Kinetic''s own account' else 'M&R recovered from customers and agents' end,
         lc.currency, sum(lc.amount), count(distinct e.id)::text || ' estimates'
    from public.mnr_estimates e
    join public.approvals a on a.id = e.approval_id and a.status = 'Approved' and a.decided_at >= v_from and a.decided_at < v_to
    join public.mnr_estimate_lines l on l.estimate_id = e.id
    join public.mnr_estimate_line_costs lc on lc.line_id = l.id
   where e.tenant_id = public.auth_tenant_id()
   group by 1, 2, 3;

  return query
  select 'dnd', 'Lease income', l.currency,
         sum(coalesce(l.per_diem, 0) * greatest(0, least(coalesce(lb.off_at::date, current_date + 1), v_to, current_date + 1) - greatest(lb.on_at::date, v_from))),
         count(distinct lb.container_id)::text || ' boxes out'
    from public.kl_leases l join public.kl_lease_boxes lb on lb.lease_id = l.id
   where l.tenant_id = public.auth_tenant_id() and l.direction = 'out'
     and lb.on_at::date < v_to and (lb.off_at is null or lb.off_at::date >= v_from)
   group by l.currency;
end $$;
revoke all on function public.kl_home_money(date) from public, anon;
grant execute on function public.kl_home_money(date) to authenticated;
