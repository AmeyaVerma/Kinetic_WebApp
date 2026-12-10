-- 0503 (RKS 10 Dec spec, A2): the Warning tab. One function that works the warnings out live from the data, so a warning cannot be dismissed or
-- marked read: it is there until the problem is fixed in the data. Runs as the caller (security invoker), so a person only gets warnings for
-- bookings their own rows let them open (Admin sees all). RKS company only; test, deleted, cancelled and closed bookings never raise one.
-- Rules (the 11 from the spec): container type not set; container count differs from container rows; vessel without ETD or ETA; route incomplete;
-- container number fails ISO 6346; same container on two open bookings; import without an agent; ETD passed but sailing not ticked;
-- delivered (CFS out or empty drop off ticked) with no invoice; a step's document deleted after the step was ticked; no exchange rate today
-- (Monday to Saturday, only for people who may enter it).
create or replace function public.rks_warnings()
returns table (rule text, ff_id uuid, ref text, message text, fix_tab text)
language plpgsql stable security invoker set search_path to 'public'
as $$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%') then return; end if;
  return query
  with b as (
    select f.* from public.ff_shipments f
     where f.tenant_id = public.auth_tenant_id() and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
  ),
  c as (select ct.* from public.ff_containers ct join b on b.id = ct.ff_shipment_id)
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
  select 'etd_passed', b.id, b.ref, 'ETD ' || to_char(coalesce(b.pol_etd, b.etd)::date, 'DD Mon') || ' has passed but On board / sailed is not ticked', 'overview'
    from b where coalesce(b.pol_etd, b.etd) is not null and coalesce(b.pol_etd, b.etd)::date < v_today
     and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                      where t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped and s.code in ('exp_sailed', 'imp_on_board', 'imp_sailed'))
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
  select 'fx_rate', null::uuid, null::text, 'No exchange rate entered today', 'fx'
   where extract(isodow from v_today) <> 7
     and (public.is_admin() or public.can('home.fx_rate'))
     and not exists (select 1 from public.fx_rates r where r.rate_date = v_today and r.currency = 'USD');
end $$;
revoke all on function public.rks_warnings() from public, anon;
grant execute on function public.rks_warnings() to authenticated;
