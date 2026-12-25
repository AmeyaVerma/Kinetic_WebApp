-- 1590 (RKS change 11 of the 19 Dec list, approved by Siddharth 19 Dec: "Start the 11 builds"): BL pending.
--
-- His words: "whoever hasnt surrender/released their bl or submitted, will be shown to us as a list".
-- Approved spec: a "BL pending" list under Bookings and a count card on the Admin home.
--   Export: HBL/MBL issued but not surrendered, telexed or seaway released (customer to chase).
--   Import: consignee OBL not handed in, or the line's MBL not released.
--   Columns: booking, customer, BL no, type (OBL/Telex/Seaway), status, ETA POD, days pending.
--   Red: export 3 days before ETA POD if not surrendered; import on arrival if the OBL is not in.
--   Staff mark Surrendered / Released / OBL received and upload the surrender copy or OBL scan; the row drops and the date is
--   saved on the lifecycle.
--
-- No new table. The list reads the lifecycle:
--   Export: "BL released" (exp_bl_released, already on every export). Its Original / Telex / SWB choice (ff_step_dates.choice)
--           is the BL type. The row drops when that step is ticked.
--   Import: a new optional step "OBL received or MBL released (optional)" (imp_obl_received, seq 75, before "DO order raised on
--           the line's portal") on RKS's Sea FCL and Sea LCL import lists, with the same Original / Telex / SWB choice. Optional, so
--           no booking's step count changes. The row drops when it is ticked, or once DO received / DO release to CHA is ticked.
--   The surrender copy or OBL scan is a file on that step (add_ff_step_file, slot STEP_FILE), so it shows on the lifecycle step.
--   Unticking the step on the lifecycle brings the row back.
--
-- 1) the new import step (RKS only; Kinetic adds its own when it builds this change)
-- 2) rks_bl_pending(): the list (any company; reads only the caller's company)
-- 3) rks_bl_pending_set_type(p_ff, p_choice): sets the BL type (Original, Telex, SWB) without ticking
-- 4) rks_bl_pending_mark(p_ff, p_choice, p_date, p_note): saves the type and ticks the step with the date (tick_ff_step rules apply)
-- Undo: 1590_undo.sql.
begin;

-- 1) the import step, RKS (tenant 1aca8f16), Sea FCL and Sea LCL
insert into public.lifecycle_steps (tenant_id, direction, mode, seq, name, code, kind, optional, owner_role, active)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid, 'Import', m.mode, 75, 'OBL received or MBL released (optional)', 'imp_obl_received', 'choice', true, 'Documentation', true
  from (values ('Sea FCL'), ('Sea LCL')) as m(mode)
 where exists (select 1 from public.tenants t where t.id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid)
   and not exists (select 1 from public.lifecycle_steps x where x.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
                     and x.direction = 'Import' and x.mode = m.mode and x.code = 'imp_obl_received');

-- the type label and the status text, one place
create or replace function public.rks_bl_type_label(p_choice text)
returns text language sql immutable set search_path to 'public' as $$
  select case p_choice when 'Original' then 'OBL' when 'Telex' then 'Telex' when 'SWB' then 'Seaway' else 'Not set' end
$$;

-- 2) the list
create or replace function public.rks_bl_pending()
returns table (
  ff_id uuid, ref text, booking_type text, customer text, hbl_no text, mbl_no text, bl_choice text, bl_type text, status text,
  eta_pod date, arrived boolean, pending_since date, days_pending integer, red boolean, red_reason text, step_code text, on_hold boolean
)
language sql stable security definer set search_path to 'public' as $$
  with today as (select (now() at time zone 'Asia/Kolkata')::date as d),
  tk as (  -- live ticks by step code, for the caller's company
    select t.ff_shipment_id, st.code, max(t.done_on) as done_on
      from public.ff_lifecycle_ticks t
      join public.lifecycle_steps st on st.id = t.step_id
     where t.tenant_id = public.auth_tenant_id() and t.unticked_at is null and not t.skipped and st.code is not null
     group by 1, 2
  ),
  b as (
    select s.id, s.ref, s.booking_type, coalesce(nullif(btrim(s.customer_name), ''), '') as customer,
           nullif(btrim(coalesce(s.hbl_no, '')), '') as hbl_no, nullif(btrim(coalesce(s.mbl_no, '')), '') as mbl_no,
           coalesce(public.rks_ist_date(s.pod_eta), public.rks_ist_date(s.eta)) as eta_pod,
           coalesce(s.on_hold, false) as on_hold, s.hbl_date, s.mbl_date, s.dsr_actual_arrival, (s.created_at at time zone 'Asia/Kolkata')::date as created_on,
           case when s.booking_type = 'Export' then 'exp_bl_released' else 'imp_obl_received' end as step_code
      from public.ff_shipments s
     where s.tenant_id = public.auth_tenant_id()
       and s.deleted_at is null and s.parent_id is null and not coalesce(s.is_test, false)
       and coalesce(s.workflow_status, '') <> 'Cancelled'
       and not coalesce(s.lc_closed, false) and s.closed_at is null
       and s.booking_type in ('Import', 'Export')
       and coalesce(s.mode, '') like 'Sea%'
       and public.acc_gate_any(array['bookings.list.view', 'rb.overview.view', 'rb.shipment.view', 'tracker.page.view'], public.auth_role() = 'admin')
  ),
  x as (
    select b.*,
           (select d.choice from public.ff_step_dates d where d.ff_shipment_id = b.id and d.step_code = b.step_code) as bl_choice,
           -- export: the BL counts as issued once the draft is approved, the vessel has sailed or a BL number is on the booking
           -- import: once the BL is confirmed or finalised, the vessel is on board or a BL number is on the booking
           case when b.booking_type = 'Export' then
                  (select min(k.done_on) from tk k where k.ff_shipment_id = b.id and k.code in ('exp_bl_approved', 'exp_sailed'))
                else
                  (select min(k.done_on) from tk k where k.ff_shipment_id = b.id and k.code in ('imp_bl_confirm', 'imp_bl_final', 'imp_on_board'))
           end as issued_on,
           exists (select 1 from tk k where k.ff_shipment_id = b.id and k.code = b.step_code
                      or (b.booking_type = 'Import' and k.ff_shipment_id = b.id and k.code in ('imp_do_received', 'imp_do_release_cha'))) as done,
           (b.dsr_actual_arrival is not null
             or exists (select 1 from tk k where k.ff_shipment_id = b.id and k.code in ('imp_discharged', 'imp_fpod_arrived', 'exp_arrived_fpod'))) as arrived_tick
      from b
  )
  select x.id, x.ref, x.booking_type, x.customer, x.hbl_no, x.mbl_no, x.bl_choice, public.rks_bl_type_label(x.bl_choice),
         case when x.booking_type = 'Export' then
                case x.bl_choice when 'Telex' then 'Telex release not given' when 'SWB' then 'Seaway not released' else 'Not surrendered' end
              else
                case when x.bl_choice in ('Telex', 'SWB') then 'MBL not released by the line' else 'OBL not handed in' end
         end,
         x.eta_pod,
         (x.arrived_tick or (x.eta_pod is not null and x.eta_pod <= (select d from today))),
         coalesce(x.issued_on, x.hbl_date, x.mbl_date, x.created_on),
         greatest(0, (select d from today) - coalesce(x.issued_on, x.hbl_date, x.mbl_date, x.created_on))::int,
         case when x.booking_type = 'Export' then x.eta_pod is not null and (select d from today) >= x.eta_pod - 3
              else x.arrived_tick or (x.eta_pod is not null and (select d from today) >= x.eta_pod) end,
         case when x.booking_type = 'Export' then
                case when x.eta_pod is not null and (select d from today) >= x.eta_pod - 3
                     then case when (select d from today) >= x.eta_pod then 'Arrived, BL still with the customer' else 'Arrives in ' || (x.eta_pod - (select d from today)) || ' days' end end
              else
                case when x.arrived_tick or (x.eta_pod is not null and (select d from today) >= x.eta_pod) then 'Arrived, OBL not in' end
         end,
         x.step_code, x.on_hold
    from x
   where not x.done
     and (x.issued_on is not null or x.hbl_no is not null or x.mbl_no is not null)
   order by 14 desc, x.eta_pod nulls last, x.ref
$$;

-- 3) the BL type only (Original, Telex, SWB), kept on the step so the lifecycle shows it too
create or replace function public.rks_bl_pending_set_type(p_ff uuid, p_choice text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_code text; v_me text;
begin
  if not public.acc_gate('rb.lifecycle.use', false) then raise exception 'You do not have access to change a lifecycle step. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_choice, '') not in ('Original', 'Telex', 'SWB') then raise exception 'The BL type must be OBL, Telex or Seaway.' using errcode = 'check_violation'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  v_code := case when s.booking_type = 'Export' then 'exp_bl_released' else 'imp_obl_received' end;
  if not exists (select 1 from public.ff_steps_for(p_ff) x where x.code = v_code) then
    raise exception 'This booking''s lifecycle has no BL release step.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, choice, updated_by_name, source)
  values (s.tenant_id, p_ff, v_code, p_choice, coalesce(v_me, 'Staff'), 'Planned')
  on conflict (ff_shipment_id, step_code) do update
    set choice = excluded.choice, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
    where public.ff_step_dates.choice is distinct from excluded.choice;
end $$;

-- 4) mark Surrendered / Released / OBL received: the type, then the tick with the date (all tick_ff_step rules apply)
create or replace function public.rks_bl_pending_mark(p_ff uuid, p_choice text, p_date date, p_note text default null)
returns void language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_code text; v_step uuid; v_what text;
begin
  if p_date is null then raise exception 'Type the date it was done.' using errcode = 'check_violation'; end if;
  if p_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  perform public.rks_bl_pending_set_type(p_ff, p_choice);
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  v_code := case when s.booking_type = 'Export' then 'exp_bl_released' else 'imp_obl_received' end;
  select x.id into v_step from public.ff_steps_for(p_ff) x where x.code = v_code limit 1;
  if exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = v_step and t.unticked_at is null) then return; end if;
  v_what := case when s.booking_type = 'Export' then case when p_choice = 'Original' then 'Surrendered' else 'Released' end
                 else case when p_choice = 'Original' then 'OBL received' else 'Released' end end;
  perform public.tick_ff_step(p_ff, v_step, p_date,
    'BL pending: ' || v_what || ' (' || public.rks_bl_type_label(p_choice) || ')' || coalesce('. ' || nullif(btrim(p_note), ''), ''));
end $$;

revoke all on function public.rks_bl_pending() from public, anon;
revoke all on function public.rks_bl_pending_set_type(uuid, text) from public, anon;
revoke all on function public.rks_bl_pending_mark(uuid, text, date, text) from public, anon;
grant execute on function public.rks_bl_pending() to authenticated;
grant execute on function public.rks_bl_pending_set_type(uuid, text) to authenticated;
grant execute on function public.rks_bl_pending_mark(uuid, text, date, text) to authenticated;
grant execute on function public.rks_bl_type_label(text) to authenticated;

commit;
