-- A second run stops here and changes nothing; 3760_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3760 and signature = '(done)') then raise exception '3760 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3760 (health check, 26 Dec): what a portal login may ask, and what an Admin may decide.
--  1. A customer or agent login could call seven helper functions with the id of somebody else's booking or party of the same company, and read unpaid invoice numbers, step dates, free days,
--     missing papers, the status or another party's name. A portal login now gets an answer for its own only. Staff get the same answers as before.
--  2. A portal login could ask to resume a booking on hold that is not its own. That request is for staff.
--  3. Reopening a settled agent SOA (soa_reopen) and a finalised statement (statement_reopen) could be asked but never decided: the two kinds had no box in the access list, so the database
--     refused every Admin. Admins have it with the box; staff do not, until an Admin ticks it.
--  4. The Receipts tab of the RKS customer portal called portal_receipts(), which was never made. It shows the payments on the customer's own published invoices, TDS included.
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % does not read as expected (part %, found % times). Nothing was changed.', p_mig, p_fn, (i + 1) / 2, n; end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

-- a portal login that asks about a booking, freight shipment or party that is not its own
create or replace function public._portal_not_mine(p_booking uuid, p_ff uuid, p_party uuid default null) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._portal_fenced() and not (
    (p_booking is not null and public.portal_can_see_booking(p_booking))
    or (p_ff is not null and exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id() and public.portal_party_id() in (public.try_uuid(s.booking_party_id::text), public.try_uuid(s.customer_id::text))))
    or (p_party is not null and coalesce(p_party = public.portal_party_id(), false))) $$;
revoke all on function public._portal_not_mine(uuid, uuid, uuid) from public, anon, authenticated;

select pg_temp.swaps(3760, 'public.unpaid_release_invoices(uuid, uuid)', 'where i.tenant_id = public.auth_tenant_id() and i.made_in_erp', 'where not public._portal_not_mine(p_booking, p_ff) and i.tenant_id = public.auth_tenant_id() and i.made_in_erp');
-- fails closed: whoever asks whether something may be released gets "no" for what is not his
select pg_temp.swaps(3760, 'public.release_blocked_reason(uuid, uuid)', E'declare n integer;\nbegin\n', E'declare n integer;\nbegin\n  if (p_booking is not null or p_ff is not null) and public._portal_not_mine(p_booking, p_ff) then return ''Booking not found.''; end if; -- 3760\n');
select pg_temp.swaps(3760, 'public.ff_step_eff(uuid)', 'where exists (select 1 from public.ff_shipments s where s.id = p_ff', 'where not public._portal_not_mine(null, p_ff) and exists (select 1 from public.ff_shipments s where s.id = p_ff');
select pg_temp.swaps(3760, 'public.ff_free_days(uuid)', 'where id = p_ff and tenant_id = public.auth_tenant_id();', 'where id = p_ff and tenant_id = public.auth_tenant_id() and not public._portal_not_mine(null, p_ff);');
select pg_temp.swaps(3760, 'public.ff_missing_mandatory(uuid)', 'where id = p_ff and tenant_id = public.auth_tenant_id();', 'where id = p_ff and tenant_id = public.auth_tenant_id() and not public._portal_not_mine(null, p_ff);');
select pg_temp.swaps(3760, 'public.party_gstin_gap(uuid)', 'where id = p_party and (auth.uid() is null or tenant_id = public.auth_tenant_id());', 'where id = p_party and (auth.uid() is null or tenant_id = public.auth_tenant_id()) and not public._portal_not_mine(null, null, p_party);');
select pg_temp.swaps(3760, 'public.kl_booking_status(uuid)', 'array[p_booking]) s', 'array[p_booking]) s where not public._portal_not_mine(p_booking, null)');
select pg_temp.swaps(3760, 'public.nvocc_request_resume(uuid, text)', E'begin\n  select * into b', E'begin\n  if public._portal_fenced() then raise exception ''That booking does not exist.'' using errcode = ''no_data_found''; end if; -- 3760\n  select * into b');

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('appr.type.soa_reopen.view', 'both', 'Approvals', 'Approval type: SOA reopen: see', 'view', null, 277), ('appr.type.soa_reopen.use', 'both', 'Approvals', 'Approval type: SOA reopen: do', 'use', 'appr.type.soa_reopen.view', 278),
  ('appr.type.statement_reopen.view', 'both', 'Approvals', 'Approval type: Agent statement reopen: see', 'view', null, 277), ('appr.type.statement_reopen.use', 'both', 'Approvals', 'Approval type: Agent statement reopen: do', 'use', 'appr.type.statement_reopen.view', 278);

create or replace function public.portal_receipts() returns table(id uuid, invoice_no text, booking_ref text, received_on date, currency text, amount numeric, tds_amount numeric, mode text, reference text)
language sql stable security definer set search_path to 'public' as $$
  with inv as (select x.id, x.invoice_no, x.booking_ref, x.currency, x.doc_kind, x.paid_at, coalesce(i.paid_amount, i.grand_total) paid from public.rks_portal_invoices() x join public.invoices i on i.id = x.id),
       rc as (select r.* from public.invoice_receipts r join inv on inv.id = r.invoice_id where r.voided_at is null and (not coalesce(r.is_test, false) or public.rks_portal_is_test_login()))
  select rc.id, inv.invoice_no, inv.booking_ref, rc.received_on, rc.currency, rc.amount, rc.tds_amount, rc.mode, rc.reference from rc join inv on inv.id = rc.invoice_id
  union all -- paid in Zoho before receipts were kept here: the same rule as the statement
  select inv.id, inv.invoice_no, inv.booking_ref, inv.paid_at::date, inv.currency, inv.paid, 0, null, null from inv
   where inv.doc_kind = 'Tax Invoice' and inv.paid_at is not null and not exists (select 1 from rc where rc.invoice_id = inv.id)
  order by 4 desc $$;
revoke all on function public.portal_receipts() from public, anon;
grant execute on function public.portal_receipts() to authenticated;

--  5. The customer's Documents page had an Open button on every invoice, and one made here only said that there is no PDF. The page asks which invoices have a file: one that was uploaded,
--     or the kept copy of an issued one (issued_invoice_copies). The function portal-download hands out both.
create or replace function public.portal_invoices_with_file() returns setof uuid language sql stable security definer set search_path to 'public' as $$
  select i.id from public.invoices i where i.id in (select public._portal_invoice_ids())
     and (i.pdf_path is not null or exists (select 1 from public.issued_invoice_copies c where c.invoice_id = i.id and c.tenant_id = i.tenant_id and c.path is not null)) $$;
revoke all on function public.portal_invoices_with_file() from public, anon;
grant execute on function public.portal_invoices_with_file() to authenticated;

--  6. The agent's statement PDF had the letterhead of RKS with an empty address: the page cannot read the company's settings for a portal login. What stands on every letterhead anyway,
--     of the login's own company; no bank details. Staff get nothing here, their pages read the settings as before.
create or replace function public.portal_paper_company() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('code', t.portal_code, 'legal_name', c.legal_name, 'invoice_address', c.invoice_address, 'corporate_address', c.corporate_address, 'tel', c.tel, 'email', c.email, 'docs_email', c.docs_email,
         'website', c.website, 'gstin', c.gstin, 'pan', c.pan, 'cin', c.cin, 'registered_office', c.registered_office, 'tagline', c.tagline, 'doc_logo_path', c.doc_logo_path, 'logo_path', c.logo_path)
    from public.company_settings c join public.tenants t on t.id = c.tenant_id where c.tenant_id = public.auth_tenant_id() and public.portal_kind() is not null $$;
revoke all on function public.portal_paper_company() from public, anon;
grant execute on function public.portal_paper_company() to authenticated;

insert into public._functions_before (migration, signature, body) values (3760, '(done)', 'select 1');
notify pgrst, 'reload schema';
