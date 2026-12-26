-- A second run stops here and changes nothing; 3801_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3801 and signature = '(done)') then raise exception '3801 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3801 (Siddharth, 26 Dec 2026): invoices made in the ERP get a PDF on the RKS customer portal. After 3800.
-- The ERP builds invoice PDFs in the staff browser, so nothing was stored for the customer. Now the customer's copy is saved when staff press "Send to customer".
-- Its file name carries a stamp of what is printed (figures, lines, party, number, kind, PO number). Once any of that changes the old copy is no longer
-- handed out, and the next time staff open the booking's Invoicing tab a new one is saved. The portal-download function needs no change.
insert into public._functions_before (migration, signature, body)
select 3801, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('rks_portal_invoices', 'portal_invoice_file') on conflict do nothing;

-- waiting for the three approvals again (a proforma changed after it was approved): not for the customer until it is approved
create or replace function public._portal_invoice_unapproved(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select i.locked_at is null and public._rks_appr_on(i.tenant_id, i.doc_kind) and not public._rks_appr_ok(i.id, i.doc_kind) from public.invoices i where i.id = p_inv $$;
-- the path the customer's copy must have right now; null when this invoice has none
create or replace function public._portal_pdf_path(p_inv uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select i.ff_shipment_id || '/portal-invoices/' || i.id || '/' || md5(concat_ws('|', public._rks_appr_fingerprint(i.id), i.doc_kind, i.locked_at is not null, i.invoice_no, i.erp_ref, i.zoho_invoice_number, i.customer_po_number)) || '.pdf'
    from public.invoices i where i.id = p_inv and i.made_in_erp and i.type = 'AR' and i.ff_shipment_id is not null and i.published_to_portal and i.deleted_at is null
     and i.cancelled_at is null and public.is_rks_tenant(i.tenant_id) $$;
-- a stored copy that no longer matches is not handed out; PDFs attached by hand (Zoho) are left alone
create or replace function public._portal_pdf_current(p_inv uuid, p_path text) returns text language sql stable security definer set search_path to 'public' as $$
  select case when p_path like '%/portal-invoices/%' and p_path is distinct from public._portal_pdf_path(p_inv) then null else p_path end $$;
create or replace function public._portal_pdf_may(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.auth_role() not in ('customer', 'agent'), false) and p_tenant = public.auth_tenant_id() and public.can('acc.invoice.publish.use') $$;
revoke all on function public._portal_invoice_unapproved(uuid), public._portal_pdf_path(uuid), public._portal_pdf_current(uuid, text), public._portal_pdf_may(uuid) from public, anon, authenticated;

-- staff: which of these invoices still need a copy saved, and under which path
create or replace function public.rks_portal_pdf_wanted(p_ids uuid[]) returns table(invoice_id uuid, path text) language sql stable security definer set search_path to 'public' as $$
  select i.id, w.path from public.invoices i cross join lateral (select public._portal_pdf_path(i.id) path) w
   where i.id = any (p_ids[1:200]) and public._portal_pdf_may(i.tenant_id) and w.path is not null and i.pdf_path is distinct from w.path
     and (i.pdf_path is null or i.pdf_path like '%/portal-invoices/%') and not public._portal_invoice_unapproved(i.id) $$;

create or replace function public._portal_pdf_may_save(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i where i.id = public.try_uuid(split_part(p_name, '/', 3)) and public._portal_pdf_may(i.tenant_id) and p_name = public._portal_pdf_path(i.id)) $$;
drop policy if exists "portal invoice pdf save" on storage.objects;
create policy "portal invoice pdf save" on storage.objects for insert to authenticated
  with check (bucket_id = 'booking-documents' and (storage.foldername(name))[2] = 'portal-invoices' and public._portal_pdf_may_save(name));

create or replace function public.rks_portal_pdf_keep(p_invoice uuid, p_path text) returns boolean language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype;
begin
  select * into i from public.invoices where id = p_invoice for update;
  if not found or not public._portal_pdf_may(i.tenant_id) then raise exception 'You do not have access to put an invoice on the portal.' using errcode = 'insufficient_privilege'; end if;
  -- changed while the PDF was being made: this copy is not used, the next one will be
  if p_path is distinct from public._portal_pdf_path(i.id) or public._portal_invoice_unapproved(i.id) then return false; end if;
  if i.pdf_path is not null and i.pdf_path not like '%/portal-invoices/%' then return false; end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'booking-documents' and o.name = p_path) then raise exception 'The file did not arrive.' using errcode = 'restrict_violation'; end if;
  perform set_config('app.booking_close', '1', true), set_config('app.payment_report', '1', true); -- touches only pdf_path (see 3800)
  update public.invoices set pdf_path = p_path where id = i.id;
  perform set_config('app.booking_close', '', true), set_config('app.payment_report', '', true);
  return true;
end $$;

do $x$
declare c record; d text; n int;
begin
  for c in select * from (values
    ('rks_portal_invoices', $a$i.paid_at, i.pdf_path is not null, i.reported_at$a$, $b$i.paid_at, public._portal_pdf_current(i.id, i.pdf_path) is not null, i.reported_at$b$),
    ('rks_portal_invoices', $a$     and i.cancelled_at is null and i.deleted_at is null$a$, $b$     and i.cancelled_at is null and i.deleted_at is null and not public._portal_invoice_unapproved(i.id) /* 3801 */$b$),
    ('portal_invoice_file', $a$i.invoice_no), i.pdf_path, i.receipt_path$a$, $b$i.invoice_no), public._portal_pdf_current(i.id, i.pdf_path), i.receipt_path$b$)
  ) v(fn, a, b) loop
    select count(*), max(pg_get_functiondef(p.oid)) into n, d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = c.fn;
    if n <> 1 or length(d) - length(replace(d, c.a, '')) <> length(c.a) then raise exception '3801: % is not as expected', c.fn; end if;
    execute replace(d, c.a, c.b);
  end loop;
end $x$;

revoke all on function public.rks_portal_pdf_wanted(uuid[]), public._portal_pdf_may_save(text), public.rks_portal_pdf_keep(uuid, text) from public, anon;
grant execute on function public.rks_portal_pdf_wanted(uuid[]), public._portal_pdf_may_save(text), public.rks_portal_pdf_keep(uuid, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (3801, '(done)', 'select 1');
notify pgrst, 'reload schema';
