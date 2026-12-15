-- 1210 RKS portal shipment page: dates (fixes 1201 on live).
--
-- On live, ff_shipments.eta and etd are timestamptz (the repo's 0008 made them date). rks_portal_shipment() added
-- free days to coalesce(pod_eta::date, eta), which is a timestamptz on live, so the function errored on every call.
-- Same function as 1201 with every eta and etd cast to date. Works whether the columns are date or timestamptz.

-- One shipment (R04): details, containers and the documents published to the portal -------------------------
create or replace function public.rks_portal_shipment(p_ref text) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare f public.ff_shipments%rowtype;
begin
  if public.rks_portal_party() is null then return null; end if;
  select * into f from public.ff_shipments s
   where s.ref = p_ref and s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and not s.is_consol_parent
     and (not s.is_test or public.rks_portal_is_test_login())
     and public.rks_portal_party() in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text))
   limit 1;
  if not found then return null; end if;
  return jsonb_build_object(
    'id', f.id, 'ref', f.ref, 'direction', f.booking_type, 'mode', f.mode, 'customer_reference', f.customer_reference,
    'origin', f.origin, 'port_of_loading', f.port_of_loading, 'destination', f.destination, 'fpod', f.fpod,
    'etd', coalesce(f.pol_etd::date, f.etd::date), 'eta', coalesce(f.pod_eta::date, f.eta::date), 'fpod_eta', f.fpod_eta,
    'workflow_status', f.workflow_status, 'lc_stage', f.lc_stage, 'lc_closed', f.lc_closed, 'on_hold', f.on_hold,
    'do_issued', f.do_issued, 'hbl_no', f.hbl_no, 'vessel_name', f.vessel_name, 'voyage_no', f.voyage_no,
    'shipper', f.shipper, 'consignee', f.consignee, 'notify_party', f.notify_party, 'commodity', f.commodity,
    'packages', f.packages::text, 'package_type', f.package_type, 'gross_weight_kg', f.gross_weight_kg::text,
    'free_days', f.free_days,
    'free_until', case when f.free_days > 0 and coalesce(f.pod_eta::date, f.eta::date) is not null
                       then coalesce(f.pod_eta::date, f.eta::date) + (f.free_days - 1) end,
    'hbl_draft_waiting', exists (select 1 from public.ff_hbl_draft_reviews r where r.ff_shipment_id = f.id and r.status = 'Waiting'),
    'containers', coalesce((select jsonb_agg(jsonb_build_object('container_no', c.container_no, 'size_type', c.size_type,
                                                                'seal_no', coalesce(c.custom_seal_no, c.seal_no)) order by c.container_no)
                              from public.ff_containers c where c.ff_shipment_id = f.id), '[]'::jsonb),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'slot', d.slot, 'version', d.version,
                                                               'file_name', d.file_name, 'published_at', d.uploaded_at) order by d.uploaded_at desc)
                             from public.ff_doc_files d
                            where d.ff_shipment_id = f.id and d.visible_to_portal and d.deleted_at is null
                              and coalesce(d.status, '') <> 'Superseded' and d.slot not in ('MBL', 'JOB_ORDER')), '[]'::jsonb)
  );
end $function$;
revoke all on function public.rks_portal_shipment(text) from public, anon;
grant execute on function public.rks_portal_shipment(text) to authenticated;

