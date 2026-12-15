-- 1201 RKS customer portal reads (docs/PORTAL_PLAN.md, phase 3; pack screens R02 to R07).
--
-- The RKS customer portal reads only through these functions. Each one names the columns it returns, so money,
-- the MBL, the carrier booking, the line, agents, hold reasons and internal notes cannot reach a customer by accident.
-- Every function answers only for a customer portal login of a company that runs a customer portal, and only for
-- shipments where that login's party is the booking party or the customer. A consol parent is never shown.
-- Needs 1200 (tenants.portal_kinds). Apply on a Supabase branch first and run 1201_proof.sql.

-- A. Who may read: a customer portal login of this company, and their party ---------------------------------------
create or replace function public.rks_portal_party() returns uuid
language sql stable security definer set search_path to 'public' as $function$
  select case
    when coalesce(public.portal_kind(), '') = 'customer'
     and exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and 'customer' = any (t.portal_kinds))
    then public.portal_party_id()
  end
$function$;
revoke all on function public.rks_portal_party() from public, anon, authenticated;

-- Test bookings show only to a login marked as a test login.
create or replace function public.rks_portal_is_test_login() returns boolean
language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select pa.is_test from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id()), false)
$function$;
revoke all on function public.rks_portal_is_test_login() from public, anon, authenticated;

-- B. Shipment list (R03) -----------------------------------------------------------------------------------------------
create or replace function public.rks_portal_shipments()
returns table (
  id uuid, ref text, direction text, mode text, customer_reference text, origin text, port_of_loading text, destination text,
  fpod text, etd date, eta date, workflow_status text, lc_stage text, lc_closed boolean, on_hold boolean, do_issued boolean,
  hbl_no text, container_type text, number_of_containers text, created_at timestamptz, hbl_draft_waiting boolean
)
language sql stable security definer set search_path to 'public' as $function$
  select f.id, f.ref, f.booking_type, f.mode, f.customer_reference, f.origin, f.port_of_loading, f.destination,
         f.fpod, coalesce(f.pol_etd::date, f.etd), coalesce(f.pod_eta::date, f.eta), f.workflow_status, f.lc_stage,
         f.lc_closed, f.on_hold, f.do_issued, f.hbl_no, f.container_type, f.number_of_containers::text, f.created_at,
         exists (select 1 from public.ff_hbl_draft_reviews r where r.ff_shipment_id = f.id and r.status = 'Waiting')
    from public.ff_shipments f
   where public.rks_portal_party() is not null
     and f.tenant_id = public.auth_tenant_id()
     and f.deleted_at is null
     and not f.is_consol_parent
     and (not f.is_test or public.rks_portal_is_test_login())
     and public.rks_portal_party() in (public.try_uuid(f.booking_party_id::text), public.try_uuid(f.customer_id::text))
   order by f.created_at desc
$function$;
revoke all on function public.rks_portal_shipments() from public, anon;
grant execute on function public.rks_portal_shipments() to authenticated;

-- C. One shipment (R04): details, containers and the documents published to the portal -------------------------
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
    'etd', coalesce(f.pol_etd::date, f.etd), 'eta', coalesce(f.pod_eta::date, f.eta), 'fpod_eta', f.fpod_eta,
    'workflow_status', f.workflow_status, 'lc_stage', f.lc_stage, 'lc_closed', f.lc_closed, 'on_hold', f.on_hold,
    'do_issued', f.do_issued, 'hbl_no', f.hbl_no, 'vessel_name', f.vessel_name, 'voyage_no', f.voyage_no,
    'shipper', f.shipper, 'consignee', f.consignee, 'notify_party', f.notify_party, 'commodity', f.commodity,
    'packages', f.packages::text, 'package_type', f.package_type, 'gross_weight_kg', f.gross_weight_kg::text,
    'free_days', f.free_days,
    'free_until', case when f.free_days > 0 and coalesce(f.pod_eta::date, f.eta) is not null
                       then coalesce(f.pod_eta::date, f.eta) + (f.free_days - 1) end,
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

-- D. All published documents (R06) and the file behind one, for portal-download ---------------------------------
create or replace function public.rks_portal_documents()
returns table (id uuid, booking_ref text, slot text, version integer, file_name text, published_at timestamptz)
language sql stable security definer set search_path to 'public' as $function$
  select d.id, s.ref, d.slot, d.version, d.file_name, d.uploaded_at
    from public.ff_doc_files d
    join public.rks_portal_shipments() s on s.id = d.ff_shipment_id
   where d.visible_to_portal and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded' and d.slot not in ('MBL', 'JOB_ORDER')
   order by d.uploaded_at desc
$function$;
revoke all on function public.rks_portal_documents() from public, anon;
grant execute on function public.rks_portal_documents() to authenticated;

create or replace function public.rks_portal_document_file(p_file uuid)
returns table (tenant_id uuid, storage_path text, file_name text)
language sql stable security definer set search_path to 'public' as $function$
  select d.tenant_id, d.storage_path, d.file_name
    from public.ff_doc_files d
   where d.id = p_file
     and d.id in (select x.id from public.rks_portal_documents() x)
$function$;
revoke all on function public.rks_portal_document_file(uuid) from public, anon;
grant execute on function public.rks_portal_document_file(uuid) to authenticated;

-- E. Invoices published to this customer (R07). Amounts here are what the customer owes on its own invoices, never
-- sell, buy or profit. Paid comes only from staff (paid_at); "payment sent" from the customer's own report (1202).
create or replace function public.rks_portal_invoices()
returns table (id uuid, invoice_no text, doc_kind text, booking_ref text, invoice_date date, due_date date, currency text,
               amount numeric, paid_at timestamptz, has_pdf boolean)
language sql stable security definer set search_path to 'public' as $function$
  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.doc_kind, s.ref, i.invoice_date, i.due_date, i.currency,
         coalesce(i.grand_total, i.total_inr), i.paid_at, i.pdf_path is not null
    from public.invoices i
    left join public.ff_shipments s on s.id = i.ff_shipment_id
   where public.rks_portal_party() is not null
     and i.tenant_id = public.auth_tenant_id()
     and i.type = 'AR'
     and i.party_id = public.rks_portal_party()
     and i.published_to_portal
     and i.cancelled_at is null and i.deleted_at is null
   order by i.invoice_date desc
$function$;
revoke all on function public.rks_portal_invoices() from public, anon;
grant execute on function public.rks_portal_invoices() to authenticated;

-- F. Home (R02): who the portal is for, and the four counters -------------------------------------------------------
create or replace function public.rks_portal_home() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_party uuid := public.rks_portal_party();
begin
  if v_party is null then return null; end if;
  return jsonb_build_object(
    'tenant_id', public.auth_tenant_id(),
    'company_code', (select t.portal_code from public.tenants t where t.id = public.auth_tenant_id()),
    'company_name', (select t.name from public.tenants t where t.id = public.auth_tenant_id()),
    'party_name', (select coalesce(p.display_name, p.legal_name) from public.parties p where p.id = v_party),
    'portal_role', (select pa.portal_role from public.portal_accounts pa where pa.user_id = auth.uid() and pa.tenant_id = public.auth_tenant_id()),
    'active', (select count(*) from public.rks_portal_shipments() s where not s.lc_closed and coalesce(s.workflow_status, '') <> 'Cancelled'),
    'waiting', (select count(*) from public.rks_portal_shipments() s where s.hbl_draft_waiting),
    'arriving_week', (select count(*) from public.rks_portal_shipments() s
                       where not s.lc_closed and coalesce(s.workflow_status, '') <> 'Cancelled' and s.eta between current_date and current_date + 7)
  );
end $function$;
revoke all on function public.rks_portal_home() from public, anon;
grant execute on function public.rks_portal_home() to authenticated;
