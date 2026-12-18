-- 0804 (M6 item 42): Imports "ETA passed, not arrived" and Exports "ETD passed, not sailed" in the warnings (rks_warnings).
-- WRITTEN AND PROVED (0804_proof.sql), NOT APPLIED to live. Needs 0800 (rks_booking_stages). No data is changed.
--
-- rks_warnings is redefined whole from its live text (0503 + 0507 + 0546 + 0834). Only the ETD rule changes; every other rule, the
-- masked booking read from 0834 (ff_shipments_read(), never whole ff_shipments rows) and the caller's own rights stay as they are.
--   etd_passed  now EXPORTS only: ETD (POL ETD, else ETD, else the ETD step date) before today and no sailing fact (Sailed ticked or a
--               container's sailed date). The rule key stays 'etd_passed' because "My day" (0507) and the month-end digest (0505) count it.
--               Imports are left out: their stage moves to On the water by ETD date (0800), so "not sailed" is not a problem for them.
--   eta_passed  new, IMPORTS only: POD ETA before today and not yet Arrived (Discharged / port in / CFS in not ticked, no container
--               discharge date).
-- Both read the flags of the one stage function, so the warning, the list stage and the DSR status cannot disagree.
-- Rollback: re-run 0503's rks_warnings, then 0507's and 0546's additions, then 0834.

create or replace function public.rks_warnings()
 RETURNS TABLE(rule text, ff_id uuid, ref text, message text, fix_tab text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%') then return; end if;
  return query
  with b as (
    select f.* from public.ff_shipments_read() f
     where f.tenant_id = public.auth_tenant_id() and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
  ),
  c as (select ct.* from public.ff_containers ct join b on b.id = ct.ff_shipment_id),
  e as (select x.* from public.rks_booking_stages((select coalesce(array_agg(b.id), '{}'::uuid[]) from b)) x)
  select 'container_type', b.id, b.ref, 'Container type not set on ' || n || ' container' || case when n = 1 then '' else 's' end, 'containers'
    from b join (select ff_shipment_id, count(*) n from c where coalesce(trim(size_type), '') = '' group by 1) x on x.ff_shipment_id = b.id
  union all
  select 'container_count', b.id, b.ref, 'Containers says ' || b.number_of_containers || ' but ' || coalesce(x.n, 0) || ' container row' || case when coalesce(x.n, 0) = 1 then ' is' else 's are' end || ' entered', 'containers'
    from b left join (select ff_shipment_id, count(*) n from c group by 1) x on x.ff_shipment_id = b.id
   where b.number_of_containers ~ '^\s*[0-9]+\s*$' and trim(b.number_of_containers)::int > 0 and trim(b.number_of_containers)::int <> coalesce(x.n, 0)
  union all
  select 'dates_missing', b.id, b.ref, 'Vessel set but ' || case when coalesce(b.pol_etd, b.etd) is null and b.pod_eta is null then 'ETD and ETA are' when coalesce(b.pol_etd, b.etd) is null then 'ETD is' else 'ETA is' end || ' missing', 'overview'
    from b where coalesce(trim(b.vessel_name), '') <> '' and (coalesce(b.pol_etd, b.etd) is null or b.pod_eta is null)
  union all
  select 'route', b.id, b.ref, 'Route incomplete: ' || case when coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' and coalesce(trim(b.destination), '') = '' then 'no POL or POD' when coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' then 'no POL' else 'no POD' end, 'overview'
    from b where coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' or coalesce(trim(b.destination), '') = ''
  union all
  select 'container_check', b.id, b.ref, 'Container number ' || c.container_no || ' fails the ISO 6346 check digit', 'containers'
    from c join b on b.id = c.ff_shipment_id where coalesce(trim(c.container_no), '') <> '' and not public.iso6346_valid(c.container_no)
  union all
  select 'container_duplicate', b.id, b.ref, 'Container ' || c.container_no || ' is also on ' || (select string_agg(b2.ref, ', ') from c c2 join b b2 on b2.id = c2.ff_shipment_id where upper(trim(c2.container_no)) = upper(trim(c.container_no)) and c2.ff_shipment_id <> c.ff_shipment_id), 'containers'
    from c join b on b.id = c.ff_shipment_id
   where coalesce(trim(c.container_no), '') <> '' and exists (select 1 from c c2 where upper(trim(c2.container_no)) = upper(trim(c.container_no)) and c2.ff_shipment_id <> c.ff_shipment_id)
  union all
  select 'no_agent', b.id, b.ref, 'Import booking has no agent', 'overview'
    from b where b.booking_type = 'Import' and b.agent_ref is null and coalesce(trim(b.agent_name), '') = ''
  union all
  -- M6 42: from the stage engine (0800), so the alert, the list stage and the DSR agree.
  select 'etd_passed', b.id, b.ref, 'Export: ETD ' || to_char(e.etd, 'DD Mon') || ' has passed but Sailed is not ticked', 'overview'
    from b join e on e.ff_id = b.id where b.booking_type = 'Export' and e.etd_passed_not_sailed
  union all
  select 'eta_passed', b.id, b.ref, 'Import: ETA ' || to_char(e.eta, 'DD Mon') || ' has passed but Discharged is not ticked', 'overview'
    from b join e on e.ff_id = b.id where b.booking_type = 'Import' and e.eta_passed_not_arrived
  union all
  select 'delivered_no_invoice', b.id, b.ref, 'Delivered but no invoice raised', 'invoicing'
    from b where exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                          where t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped and s.code in ('imp_cfs_out', 'imp_empty_drop', 'exp_empty_return'))
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.deleted_at is null)
  union all
  select 'document_deleted', b.id, b.ref, 'Document for "' || s.name || '" was deleted after the step was ticked', 'documents'
    from b join public.ff_lifecycle_ticks t on t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped
    join public.lifecycle_steps s on s.id = t.step_id and s.doc_slots is not null
   where exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = any (s.doc_slots) and d.deleted_at is not null)
     and exists (select 1 from unnest(s.doc_slots) sl where not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = sl and d.deleted_at is null))
  union all
  select 'not_today', null::uuid, null::text, s.item_title || ' was put off 3 times', 'home' from public.rks_today_state s where s.user_id = auth.uid() and s.not_today_n >= 3 and not s.done
  union all
  select 'mail_not_matched', null::uuid, null::text, 'Mail not matched: ' || coalesce(left(m.subject, 80), '(no subject)'), 'inbox' from public.rks_mail_inbox m where m.tenant_id = public.auth_tenant_id() and not m.matched and not m.dismissed and (public.is_admin() or public.can('mail.inbox.view'))
  union all
  select 'fx_rate', null::uuid, null::text, 'No exchange rate entered today', 'fx'
   where extract(isodow from v_today) <> 7
     and (public.is_admin() or public.can('home.fx_rate'))
     and not exists (select 1 from public.fx_rates r where r.rate_date = v_today and r.currency = 'USD');
end $function$;
revoke all on function public.rks_warnings() from public, anon;
grant execute on function public.rks_warnings() to authenticated;
