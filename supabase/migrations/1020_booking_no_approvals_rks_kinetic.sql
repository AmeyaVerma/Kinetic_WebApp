-- 1020 Bookings need no approvals, for RKS and Kinetic (freight bookings and Kinetic NVOCC bookings).
-- Ameya, 15 Dec: "remove all approvals needed for booking related things like uploading stuff and changing dates or parties,
-- the bookings section shouldnt need any approvals. For both rks and kinetic".
--
-- Freight bookings (ff_shipments). RKS already had none of these after 0837, 0838, 0839 and 1016. 1016 was written for RKS only
-- (is_rks_tenant), so on Kinetic's freight bookings these still went to Approvals. They now follow the RKS rule (ff_rules_tenant:
-- RKS, and Kinetic because tenants.ff_rks_rules is on; Fedrex is off and keeps every rule as it is). Kinetic = RKS + NVOCC (P0, 1014).
--   1. request_booking_close: staff with the "Close booking" tick close at once (same checks: last step ticked, invoices paid).
--   2. reuse_booking: staff with the "Reuse booking" tick reuse at once.
--   3. request_booking_change: without the booking Edit tick the change is refused (ask an Admin for the tick), not sent to Approvals.
--   4. guard_closed_booking: an Admin changes a closed booking directly; nobody else can (as on RKS).
--   5. request_booking_reopen: only an Admin opens a closed booking (no "Request edit" approval).
--
-- Kinetic NVOCC bookings (bookings table; only companies with kl_settings.kinetic_rules on, today Kinetic only):
--   6. Hazardous cargo: no approval is raised (bk_haz_approval), confirming the booking no longer waits for one (bk_k6_rules), and
--      the CRO and House BL no longer wait for one (kl_haz_problem). The UN number, IMO class, packing group, flash point and MSDS
--      are still required, as before. kl_request_haz_approval is refused (nothing to ask for).
--   7. Out-of-gauge cargo: no approval is raised (bk_oog_approval) and documents no longer wait for one (booking_issue_problem).
--      Length, width and height are still required.
--   8. Resume a held booking: anyone who can edit NVOCC bookings resumes it at once (nvocc_resume, nvocc_request_resume, bk_k6_rules).
--      A booking held by the credit check still waits for an Admin (credit is money, not booking work).
--   9. BL amendment after the BL is issued (POD agent, freight terms): applied at once by the person who asks, with the reason kept
--      in the BL's amendment history; the re-issue step is unchanged.
--  10. (screen only, no SQL) Booking party, shipper, consignee, notify, product and container fields: people who can edit NVOCC
--      bookings now edit them in the booking's Edit session instead of raising a "field change" approval.
--
-- Not changed (money, compliance or outside requests, not booking work): credit hold (auto_credit_hold_*), sanctions check
-- (bk_sanctions_*), BL and DO release before payment (kl_request_release), D&D waivers, detention waivers, discounts, vendor bills,
-- invoices and notes, costing lines, customer and agent portal requests (booking requests, amendments, HBL draft inputs, agent
-- HBL changes), new master entries added from a booking (usable at once already). approval_matrix() is not touched, so no row
-- is added or dropped. Existing approval rows are not touched.
--
-- How: each change reads today's live text with pg_get_functiondef, checks the exact old text is there the expected number of
-- times, swaps it and re-creates the function (owner, grants, security definer and search_path kept). If any function has drifted,
-- the whole file stops and nothing changes. Nothing in this file runs on live until Ameya says so.

create or replace function pg_temp.bk_swap(p_fn text, p_old text, p_new text, p_count int default 1) returns void
language plpgsql as $$
declare v_oid oid; d text; n int;
begin
  if position('(' in p_fn) > 0 then
    v_oid := p_fn::regprocedure;
  else
    select min(p.oid), count(*) into v_oid, n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = p_fn;
    if n <> 1 then raise exception '1020: % has % versions, name the arguments', p_fn, n; end if;
  end if;
  d := pg_get_functiondef(v_oid);
  n := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
  if n <> p_count then
    raise exception '1020: % has % copies of [%], expected %. Nothing was changed.', p_fn, n, p_old, p_count;
  end if;
  execute replace(d, p_old, p_new);
end $$;

-- ---------------------------------------------------------------------------
-- A. Freight bookings: Kinetic follows RKS (1016)
-- ---------------------------------------------------------------------------
select pg_temp.bk_swap('request_booking_close',
  $o$if public.auth_role() = 'admin' or public.is_rks_tenant(s.tenant_id) then  -- 1016: no close approval on RKS$o$,
  $n$if public.auth_role() = 'admin' or public.ff_rules_tenant(s.tenant_id) then  -- 1016: no close approval on RKS; 1020: Kinetic freight too$n$);
select pg_temp.bk_swap('reuse_booking',
  $o$if public._admin_in(s.tenant_id) or public.is_rks_tenant(s.tenant_id) then  -- 1016: no reuse approval on RKS$o$,
  $n$if public._admin_in(s.tenant_id) or public.ff_rules_tenant(s.tenant_id) then  -- 1016: no reuse approval on RKS; 1020: Kinetic freight too$n$);
select pg_temp.bk_swap('request_booking_change',
  $o$  if public.is_rks_tenant(s.tenant_id) then
    raise exception 'You do not have access to edit this booking.$o$,
  $n$  if public.ff_rules_tenant(s.tenant_id) then -- 1020: Kinetic freight too
    raise exception 'You do not have access to edit this booking.$n$);
select pg_temp.bk_swap('guard_closed_booking',
  $o$if public.is_rks_tenant((select s.tenant_id from public.ff_shipments s where s.id = v_hit)) then$o$,
  $n$if public.ff_rules_tenant((select s.tenant_id from public.ff_shipments s where s.id = v_hit)) then -- 1020: Kinetic freight too$n$);
select pg_temp.bk_swap('request_booking_reopen',
  $o$if public.is_rks_tenant(s.tenant_id) and public.auth_role() <> 'admin' then$o$,
  $n$if public.ff_rules_tenant(s.tenant_id) and public.auth_role() <> 'admin' then -- 1020: Kinetic freight too$n$);

-- ---------------------------------------------------------------------------
-- B. Kinetic NVOCC bookings
-- ---------------------------------------------------------------------------
-- 6. Hazardous cargo
select pg_temp.bk_swap('bk_haz_approval',
  $o$begin
  if new.hazmat_status = 'Haz' and not exists$o$,
  $n$begin
  if public.kl_tenant(new.tenant_id) then return null; end if; -- 1020: no hazardous approval on Kinetic NVOCC bookings
  if new.hazmat_status = 'Haz' and not exists$n$);
select pg_temp.bk_swap('bk_k6_rules',
  $o$      if not exists (select 1 from public.approvals x where x.entity_type = 'hazardous_cargo' and x.entity_id = new.id::text and x.status = 'Approved') then v_miss$o$,
  $n$      if not public.kl_tenant(new.tenant_id) and not exists (select 1 from public.approvals x where x.entity_type = 'hazardous_cargo' and x.entity_id = new.id::text and x.status = 'Approved') then v_miss$n$);
create or replace function public.kl_haz_problem(p_booking uuid) returns text
language sql stable security definer set search_path to 'public' as $$
  -- 1020: a Kinetic hazardous booking no longer waits for an Admin before its CRO or House BL. The cargo details (UN number,
  -- IMO class, MSDS) are still checked when documents are issued (booking_issue_problem, bk_k6_rules).
  select null::text where p_booking is not null
$$;
select pg_temp.bk_swap('kl_request_haz_approval',
  $o$begin
  if not (public.kl_on() and public.can_read_nvocc()) then$o$,
  $n$begin
  raise exception 'A hazardous booking needs no Admin approval now.' using errcode = 'restrict_violation'; -- 1020
  if not (public.kl_on() and public.can_read_nvocc()) then$n$);

-- 7. Out-of-gauge cargo
select pg_temp.bk_swap('bk_oog_approval',
  $o$begin
  if new.cargo_class = 'Oversize' and not exists$o$,
  $n$begin
  if public.kl_tenant(new.tenant_id) then return null; end if; -- 1020: no out-of-gauge approval on Kinetic NVOCC bookings
  if new.cargo_class = 'Oversize' and not exists$n$);
select pg_temp.bk_swap('booking_issue_problem',
  $o$    if not exists (select 1 from public.approvals x where x.entity_type = 'oog_cargo' and x.entity_id = b.id::text and x.status = 'Approved') then$o$,
  $n$    if not public.kl_tenant(b.tenant_id) and not exists (select 1 from public.approvals x where x.entity_type = 'oog_cargo' and x.entity_id = b.id::text and x.status = 'Approved') then -- 1020$n$);

-- 8. Resume a held booking
select pg_temp.bk_swap('bk_k6_rules',
  $o$      if auth.uid() is not null and public.auth_role() <> 'admin' then
        raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege'; end if;$o$,
  $n$      if auth.uid() is not null and public.auth_role() <> 'admin' then
        if public.kl_tenant(new.tenant_id) and public.can_write_nvocc() then -- 1020: Kinetic staff resume at once, except a credit hold
          if exists (select 1 from public.approvals x where x.entity_type = 'credit_hold' and x.entity_id = new.id::text and x.status = 'Pending') then
            raise exception 'This booking is on a credit hold. An Admin decides it in Approvals.' using errcode = 'insufficient_privilege'; end if;
        else
          raise exception 'Only an Admin can resume a held booking. Send a resume request.' using errcode = 'insufficient_privilege'; end if;
      end if;$n$);
select pg_temp.bk_swap('nvocc_resume',
  $o$  if public.auth_role() <> 'admin' then raise exception$o$,
  $n$  if public.auth_role() <> 'admin' and not (public.kl_on() and public.can_write_nvocc()) then raise exception$n$); -- 1020
select pg_temp.bk_swap('nvocc_request_resume',
  $o$  if exists (select 1 from public.approvals a where a.entity_type = 'booking_resume'$o$,
  $n$  if public.kl_tenant(b.tenant_id) and public.can_write_nvocc() then perform public.nvocc_resume(p_id); return; end if; -- 1020: no resume approval on Kinetic
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_resume'$n$);

-- 9. BL amendment after issue: applied at once on Kinetic
select pg_temp.bk_swap('request_bl_amendment',
  $o$  insert into public.bl_amendments (id, bl_id, booking_id, reason, changes, requested_by)
  values (v_id, p_bl, v_bl.booking_id, trim(p_reason), v_changes, coalesce(v_me, 'Staff'));
$o$,
  $n$  insert into public.bl_amendments (id, bl_id, booking_id, reason, changes, requested_by)
  values (v_id, p_bl, v_bl.booking_id, trim(p_reason), v_changes, coalesce(v_me, 'Staff'));
  if public.kl_tenant(v_bl.tenant_id) then -- 1020: Kinetic applies the amendment at once, no approval; the BL is then re-issued as before
    perform set_config('app.amendment_apply', 'on', true);
    update public.bookings
       set pod_agent_id  = coalesce((v_changes -> 'pod_agent_id' ->> 'to')::uuid, pod_agent_id),
           freight_terms = coalesce(v_changes -> 'freight_terms' ->> 'to', freight_terms)
     where id = v_bl.booking_id;
    perform set_config('app.amendment_apply', '', true);
    update public.bl_amendments set status = 'Approved', decided_by = coalesce(v_me, 'Staff'), decided_at = now() where id = v_id;
    return v_id;
  end if;
$n$);

drop function pg_temp.bk_swap(text, text, text, int);
