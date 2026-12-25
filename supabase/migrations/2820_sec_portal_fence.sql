-- 2820: portal fence (security audit 22 Dec, finding H3; portal handoff PDF section 3 "Never shown on any outside screen").
--
-- The problem. Customer and agent portal logins could read bookings, bl_state, invoices and invoice_lines (and more, see below) straight from the
-- API, round the portal screens, through policies such as "portal reads its own bookings". Every column came back, including MBL, shipping
-- line, hold/cancel/void reasons, internal invoice notes and rate sources. Section 3 forbids all of these on any outside screen.
--
-- The fix, in one line: a portal login reads these tables only through named-column SECURITY DEFINER functions, which check party, agent and
-- company themselves. A direct read returns no rows.
--
-- Why a RESTRICTIVE policy and not a column REVOKE. Staff and portal logins share the one Postgres role `authenticated`, so a column REVOKE
-- would take the columns from staff too, and re-granting them would need a second role and a change to every staff screen. A RESTRICTIVE
-- policy is ANDed with every other policy on the table, so it closes the portal door whatever permissive policy exists now or is added later,
-- and for staff it is always true, so staff screens see exactly the rows they saw before. The portal functions are owned by postgres, which
-- bypasses RLS (no table here has FORCE ROW LEVEL SECURITY), so they keep working unchanged.
--
-- Who is fenced: _portal_fenced() is true when the login holds a portal account in the company it is using now (portal_kind(), which follows
-- the x-sd-company header), or when its role in that company is customer or agent (old-style profile-only portal logins). A person who is
-- staff in RKS and a customer of Kinetic is staff on the RKS address and fenced on the Kinetic one.
--
-- Fenced tables (direct SELECT returns no rows for a portal login):
--   bookings            mbl_no, mbl_date, shipping_line, hold_reason, cancel_reason, void_reason, costing_later
--   bl_state            mbl_number
--   bls                 mbl_number, carrier_name, carrier_booking_no, cancel_reason, master_bl_id (house BLs were portal-readable)
--   invoices            notes, remarks, rate_source_note, delete_reason, tax_override_reason, zoho_exception_reason, note_reason*;
--                       also TDS-held invoices (the old policy checked only published_to_portal)
--   invoice_lines       rate_source (and the whole line, which no portal screen reads)
--   booking_containers  release_reason, cro_id
--   kl_delivery_orders  void_reason, released_by_override
--   parties             remarks, sanctions_note, credit_limit_*, sales_person, opening_balance, tds_section ... (own party row)
--   booking_documents   "Line MBL release copy" and any other internal document; the TDS letter
--   booking_milestones  nothing secret; fenced so that every booking-scoped read goes one way, through portal_my_milestones()
-- Left open on purpose (checked, nothing from section 3): booking_messages (internal = false only), booking_amendments (only the portal writes
-- them; the reason is the customer's own), container_activities, the customer's own requests and uploads (booking_requests,
-- document_requests, bl_draft_inputs, customer_uploads, hs_code_requests, portal_login_requests), its own portal_accounts row, hs_* lists.
--
-- New functions (named columns only, portal logins only):
--   portal_my_bookings()                     the booking list the old generic portal and the Kinetic Documents tab read directly
--   portal_my_milestones()                   booking_id, key, completed_at
--   portal_my_documents()                    booking documents the portal may show (no TDS letter, no MBL or line copy, no invoice)
--   portal_my_invoices()                     the invoices the company's own portal list already shows (rks_portal_invoices / kl_customer_invoices)
--   portal_booking_document_file(p_doc)      for the portal-download edge function: one document's file, same rule as portal_my_documents
--   portal_invoice_file(p_invoice)           for the portal-download edge function: one invoice's PDF / receipt, same rule as portal_my_invoices
-- Changed: storage policy "portal adds customer files" looked up bookings inline, which the fence would empty; it now asks
-- portal_can_see_booking() directly. Same rule as before.
--
-- Builds on 1620 (applied on live 22 Dec) and works with or without 1650. Neither file is edited.
-- Undo: 2820_undo.sql. Proof: 2820_proof.sql (after applying) and 2820_dryrun_test_only.sql (one transaction, always rolled back).

-- 1. Who is fenced ---------------------------------------------------------------------------------------------------------------------------
create or replace function public._portal_fenced() returns boolean
language sql stable security definer set search_path to 'public' as $fn$
  select public.portal_kind() is not null or coalesce(public.auth_role(), '') in ('customer', 'agent')
$fn$;
revoke all on function public._portal_fenced() from public, anon;
grant execute on function public._portal_fenced() to authenticated;

-- 2. The fence ------------------------------------------------------------------------------------------------------------------------------
do $do$
declare t text;
begin
  foreach t in array array['bookings', 'bl_state', 'bls', 'invoices', 'invoice_lines', 'booking_containers', 'kl_delivery_orders',
                           'parties', 'booking_documents', 'booking_milestones'] loop
    execute format('drop policy if exists "portal fence: no direct reads" on public.%I', t);
    execute format('create policy "portal fence: no direct reads" on public.%I as restrictive for select to authenticated '
                   'using (not (select public._portal_fenced()))', t);
  end loop;
end $do$;

-- 3. Documents a portal may see -------------------------------------------------------------------------------------------------------------
-- Deny-list, matching how staff name internal papers today (the doc type is free text from the checklists). Kept in one place so that the list
-- and the download agree.
create or replace function public._portal_doc_hidden(p_doc_type text) returns boolean
language sql immutable set search_path to 'public' as $fn$
  select p_doc_type is null
      or upper(p_doc_type) = 'TDS_LETTER'
      or p_doc_type ~* '(invoice|\mmbl\M|master|line .*release|\mbuy\M|cost|rebate|margin|profit|commission|internal|tds)'
$fn$;
revoke all on function public._portal_doc_hidden(text) from public, anon;

-- 4. Read functions -------------------------------------------------------------------------------------------------------------------------
create or replace function public.portal_my_bookings()
returns table (id uuid, booking_ref text, direction text, pol text, pod text, vessel_name text, voyage_no text,
               etd timestamptz, eta timestamptz, container_qty integer, commodity text, cancelled boolean)
language sql stable security definer set search_path to 'public' as $fn$
  select b.id, b.booking_ref, b.direction, b.pol, b.pod, b.vessel_name, b.voyage_no, b.etd, b.eta, b.container_qty, b.commodity,
         coalesce(b.cancelled, false)
    from public.bookings b
   where public.portal_kind() is not null
     and b.tenant_id = public.auth_tenant_id()
     and public.portal_can_see_booking(b.id)
   order by b.created_at desc
$fn$;

create or replace function public.portal_my_milestones()
returns table (booking_id uuid, key text, completed_at timestamptz)
language sql stable security definer set search_path to 'public' as $fn$
  select m.booking_id, m.key, m.completed_at
    from public.booking_milestones m
   where public.portal_kind() is not null
     and public.portal_can_see_booking(m.booking_id)
$fn$;

create or replace function public.portal_my_documents()
returns table (id uuid, booking_id uuid, doc_type text, status text, uploaded_at timestamptz, has_file boolean)
language sql stable security definer set search_path to 'public' as $fn$
  select d.id, d.booking_id, d.doc_type, d.status, d.uploaded_at, d.storage_path is not null
    from public.booking_documents d
   where public.portal_kind() is not null
     and public.portal_can_see_booking(d.booking_id)
     and not public._portal_doc_hidden(d.doc_type)
   order by d.uploaded_at desc nulls last
$fn$;

-- The ids of the invoices this login's own portal list shows. The rule stays with each company's list function, so this can never show more.
create or replace function public._portal_invoice_ids() returns setof uuid
language plpgsql stable security definer set search_path to 'public' as $fn$
begin
  if public.portal_kind() is distinct from 'customer' then return; end if;
  if public.rks_portal_party() is not null then
    return query select x.id from public.rks_portal_invoices() x;
  elsif public.kl_tenant(public.auth_tenant_id()) then
    begin
      return query select x.invoice_id from public.kl_customer_invoices(null::uuid) x;
    exception when others then return;
    end;
  end if;
end $fn$;
revoke all on function public._portal_invoice_ids() from public, anon, authenticated;

create or replace function public.portal_my_invoices()
returns table (id uuid, invoice_no text, invoice_date date, due_date date, total_inr numeric, subtotal numeric, grand_total numeric,
               currency text, status text, doc_kind text, published_to_portal boolean, has_pdf boolean, has_receipt boolean, paid_at timestamptz)
language sql stable security definer set search_path to 'public' as $fn$
  select i.id, coalesce(i.zoho_invoice_number, i.invoice_no), i.invoice_date, i.due_date, i.total_inr, i.subtotal, i.grand_total,
         coalesce(i.currency, 'INR'), i.status, i.doc_kind, coalesce(i.published_to_portal, false), i.pdf_path is not null,
         i.receipt_path is not null, i.paid_at
    from public.invoices i
   where i.id in (select public._portal_invoice_ids())
   order by i.invoice_date desc nulls last
$fn$;

-- 5. File lookups for the portal-download edge function (it calls these with the customer's own token) -------------------------------------
create or replace function public.portal_booking_document_file(p_doc uuid)
returns table (tenant_id uuid, doc_type text, storage_path text)
language sql stable security definer set search_path to 'public' as $fn$
  select d.tenant_id, d.doc_type, d.storage_path
    from public.booking_documents d
   where d.id = p_doc
     and public.portal_kind() is not null
     and public.portal_can_see_booking(d.booking_id)
     and not public._portal_doc_hidden(d.doc_type)
$fn$;

create or replace function public.portal_invoice_file(p_invoice uuid)
returns table (tenant_id uuid, label text, pdf_path text, receipt_path text, receipt_name text, paid_at timestamptz)
language sql stable security definer set search_path to 'public' as $fn$
  select i.tenant_id, coalesce(i.zoho_invoice_id, i.invoice_no), i.pdf_path, i.receipt_path, i.receipt_name, i.paid_at
    from public.invoices i
   where i.id = p_invoice
     and i.id in (select public._portal_invoice_ids())
$fn$;

do $do$
declare f text;
begin
  foreach f in array array['portal_my_bookings()', 'portal_my_milestones()', 'portal_my_documents()', 'portal_my_invoices()',
                           'portal_booking_document_file(uuid)', 'portal_invoice_file(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $do$;

-- 6. Customer file upload: same rule, no inline read of bookings (which the fence would now empty) ------------------------------------------
drop policy if exists "portal adds customer files" on storage.objects;
create policy "portal adds customer files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-documents'
    and (storage.foldername(name))[2] = 'customer'
    and public.portal_kind() is not null
    and public.portal_can_see_booking(public.try_uuid((storage.foldername(name))[1]))
  );
