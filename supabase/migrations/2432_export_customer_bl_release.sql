-- 2432 (Siddharth, 21 Dec 2026, his call): "for imports, it stays the same. Just rename it for imports in like small text ... and for
-- export shipments ... make a new card for export shipments and add a new lifecycle step called customer has released the BL. And then
-- for those who haven't released, make a card".
--
-- 1) A new lifecycle step "Customer has released the BL" (exp_cust_bl_released, kind tick, owner Customer) on RKS's Sea FCL and Sea LCL
--    export lists, at seq 607, right after "BL released" (exp_bl_released, 605) and before "Pre-alert sent" (610).
-- 2) rks_export_bl_release(): open sea exports where that step is not ticked. Read by the Home card "Export BL: awaiting customer
--    release" and by Bookings > "Export BL: awaiting customer release". Same company scoping and page boxes as rks_release_hold (2130).
--    Counts and BL numbers only; no sell, rebate or profit. Closed, cancelled, test and child bookings are left out.
-- RKS only (tenant 1aca8f16). Idempotent. Undo: 2432_undo.sql.
begin;

insert into public.lifecycle_steps (tenant_id, direction, mode, seq, name, code, kind, optional, owner_role, active)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'Export', m.mode, 607, 'Customer has released the BL', 'exp_cust_bl_released', 'tick', false, 'Customer', true
  from (values ('Sea FCL'), ('Sea LCL')) as m(mode)
 where exists (select 1 from public.tenants t where t.id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
                     and x.direction = 'Export' and x.mode = m.mode and x.code = 'exp_cust_bl_released');

create or replace function public.rks_export_bl_release()
returns table(ff_id uuid, ref text, customer text, hbl_no text, mbl_no text, bl_choice text, etd date, sailed_on date,
              bl_released_on date, days_since_sailing integer, status text)
language sql stable security definer set search_path to 'public' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d),
  tk as (
    select t.ff_shipment_id, st.code, min(t.done_on) as first_on
      from public.ff_lifecycle_ticks t
      join public.lifecycle_steps st on st.id = t.step_id
     where t.tenant_id = public.auth_tenant_id() and t.unticked_at is null and not t.skipped
       and st.code in ('exp_sailed', 'exp_bl_released', 'exp_cust_bl_released')
     group by 1, 2
  ),
  b as (
    select s.id, s.ref, coalesce(nullif(btrim(s.customer_name), ''), '') as customer,
           nullif(btrim(coalesce(s.hbl_no, '')), '') as hbl_no, nullif(btrim(coalesce(s.mbl_no, '')), '') as mbl_no,
           coalesce(public.rks_ist_date(s.pol_etd), public.rks_ist_date(s.etd)) as etd
      from public.ff_shipments s
     where s.tenant_id = public.auth_tenant_id()
       and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false)
       and coalesce(s.workflow_status, '') <> 'Cancelled'
       and not coalesce(s.lc_closed, false) and s.closed_at is null
       and s.booking_type = 'Export'
       and coalesce(s.mode, '') like 'Sea%'
       and public.acc_gate_any(array['bookings.list.view', 'rb.overview.view', 'rb.shipment.view', 'tracker.page.view'], public.auth_role() = 'admin')
  ),
  x as (
    select b.*,
           (select d.choice from public.ff_step_dates d where d.ff_shipment_id = b.id and d.step_code = 'exp_bl_released') as bl_choice,
           (select k.first_on from tk k where k.ff_shipment_id = b.id and k.code = 'exp_sailed') as sailed_on,
           (select k.first_on from tk k where k.ff_shipment_id = b.id and k.code = 'exp_bl_released') as bl_released_on,
           exists (select 1 from tk k where k.ff_shipment_id = b.id and k.code = 'exp_cust_bl_released') as done
      from b
  )
  select x.id, x.ref, x.customer, x.hbl_no, x.mbl_no, x.bl_choice, x.etd, x.sailed_on, x.bl_released_on,
         case when x.sailed_on is null then null else greatest(0, (select d from today) - x.sailed_on)::int end,
         case when x.bl_released_on is not null then 'BL released, customer release awaited'
              when x.sailed_on is not null then 'Sailed, customer release awaited'
              else 'Not sailed yet' end
    from x
   where not x.done
   order by (x.sailed_on is null), x.sailed_on, x.etd nulls last, x.ref
$$;
revoke all on function public.rks_export_bl_release() from public, anon;
grant execute on function public.rks_export_bl_release() to authenticated, service_role;

commit;
