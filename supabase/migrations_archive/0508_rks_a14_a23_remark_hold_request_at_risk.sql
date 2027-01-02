-- 0508 (RKS 10 Dec spec, A14 + A23).
-- A14: Remark column on bookings (edited inline in the Bookings list; every edit is already written to History by the ff_shipments audit trigger), and a
--      Hold REQUEST for non-Admins: request_booking_hold files an approval ('booking_hold'), approve_booking_hold applies it. Admin still holds at once (set_ff_flag).
-- A23: rks_at_risk(): one row per open booking with the list of the four rules that fired. Admin, or people Admin gives the 'rb.at_risk.view' tick.
alter table public.ff_shipments add column if not exists remark text;

-- the approvals table only accepts the listed types; add 'booking_hold'
do $c$ declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'approvals_entity_type_check' and conrelid = 'public.approvals'::regclass;
  if d is not null and position('booking_hold' in d) = 0 then
    alter table public.approvals drop constraint approvals_entity_type_check;
    execute 'alter table public.approvals add constraint approvals_entity_type_check ' || replace(d, '''booking_resume''::text,', '''booking_resume''::text, ''booking_hold''::text,');
  end if;
end $c$;

create or replace function public.request_booking_hold(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path to 'public'
as $$
declare s public.ff_shipments%rowtype;
begin
  if not public.acc_gate('rb.hold.use', false) then raise exception 'You do not have access to hold a booking. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if s.on_hold then raise exception 'This booking is already on hold.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'booking_hold' and a.entity_id = p_id::text and a.status = 'Pending') then raise exception 'A hold request is already waiting.' using errcode = 'restrict_violation'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'booking_hold', p_id::text, s.ref, 'Hold booking ' || s.ref || ': ' || trim(p_reason), coalesce((select name from public.profiles where id = auth.uid()), 'Staff'), 'Pending', jsonb_build_object('reason', trim(p_reason)));
end $$;
revoke all on function public.request_booking_hold(uuid, text) from public, anon;
grant execute on function public.request_booking_hold(uuid, text) to authenticated;

create or replace function public.approve_booking_hold(p_approval uuid)
returns void language plpgsql security definer set search_path to 'public'
as $$
declare a public.approvals%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_hold' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a hold.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set on_hold = true, hold_reason = coalesce(a.payload->>'reason', 'Hold') where id = a.entity_id::uuid and tenant_id = a.tenant_id and not on_hold;
  perform set_config('app.ff_flag', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;
revoke all on function public.approve_booking_hold(uuid) from public, anon;
grant execute on function public.approve_booking_hold(uuid) to authenticated;

do $fix$ declare d text := pg_get_functiondef('public.approval_matrix'::regproc);
begin
  if position('booking_hold' in d) = 0 then
    execute replace(d, '(''booking_resume'',''Resume a held booking'',false),', '(''booking_resume'',''Resume a held booking'',false), (''booking_hold'',''Hold a booking'',false),');
  end if;
end $fix$;

create or replace function public.rks_at_risk()
returns table (ff_id uuid, reasons text[])
language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not exists (select 1 from public.tenants t where t.id = v_t and t.name ilike 'rks%') then return; end if;
  if not (public.is_admin() or public.can('rb.at_risk.view')) then return; end if;
  return query
  select r.id, r.rs from (
    select f.id,
      array_remove(array[
        case when coalesce(f.pol_etd, f.etd)::date <= v_today + 1
              and public.rks_step_docs_missing(f.id, array['imp_si_draft', 'exp_si'])
             then 'ETD is tomorrow or earlier and the SI draft is not uploaded' end,
        case when (select count(*) from public.audit_log l where l.table_name = 'ff_shipments' and l.record_id::text = f.id::text and l.action = 'UPDATE'
                    and l.old_data->>'pod_eta' is not null and l.old_data->>'pod_eta' is distinct from l.new_data->>'pod_eta') >= 3
             then 'ETA has moved 3 or more times' end,
        case when coalesce(f.lc_last_at, f.created_at) < now() - interval '7 days' then 'Lifecycle has not moved in 7 days' end,
        case when exists (select 1 from public.approvals a where a.entity_type = 'booking_hold' and a.entity_id = f.id::text and a.status = 'Pending' and a.created_at < now() - interval '24 hours')
             then 'Hold has waited for Admin approval for over 24 hours' end
      ], null) as rs
    from public.ff_shipments f
   where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
  ) r where cardinality(r.rs) > 0;
end $$;
revoke all on function public.rks_at_risk() from public, anon;
grant execute on function public.rks_at_risk() to authenticated;

-- can(key) answers false for a key that is not in access_catalogue, even for Admin. Register the keys this build added (A3, A4, A14, A23).
-- Nobody but Admin holds them until Admin ticks them in Users & Roles.
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('mail.arrival.use', 'rks', 'Home', 'Queue arrival notices to customers (sending is off): do', 'use', 'home.page.view', 2081),
  ('mail.digest.use', 'rks', 'Home', 'Month-end checklist and queue the Monday digest (sending is off): do', 'use', 'home.page.view', 2082),
  ('rb.at_risk.view', 'rks', 'Booking (RKS)', 'At-risk badge and filter on bookings: see', 'view', null, 2083),
  ('appr.type.booking_hold.view', 'rks', 'Approvals', 'Approval type: Booking hold: see', 'view', null, 2084),
  ('appr.type.booking_hold.use', 'rks', 'Approvals', 'Approval type: Booking hold: do', 'use', 'appr.type.booking_hold.view', 2085)
on conflict (key) do nothing;
