-- 0281 Access A4: Invoicing and Accounts run on can(key) (RKS). Kinetic keeps its old checks until its own switch.
-- Covers: invoices, invoice lines, receipts, invoice change requests, credit/debit notes, tax invoice, release request, receivables ageing,
-- payables / purchase bills / vendor bills, daily FX rate, Zoho controls on invoices. Approval DECISIONS (is_approver) wait for A8; Masters (banks) for A7;
-- Settings (invoice identity, Zoho connection) for A8; Agents/SOA for A5.
-- Apply as ONE transaction through execute_sql. Needs 0280 (acc_gate helpers).
begin;

create or replace function public._a4_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A4 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

-- ───────── 1. the shared helpers: RKS answers by key, other companies keep the old answer ─────────
create or replace function public.can_read_invoices() returns boolean
language sql stable security definer set search_path = public as $$
  select public.acc_gate_any(array['acc.invoices.view','rb.invoicing.view','acc.ageing.view','acc.receipts.view'], public.can_read_accounts())
$$;
create or replace function public.can_enter_vendor_bills() returns boolean
language sql stable security definer set search_path = public as $$
  select public.acc_gate('rb.vendor_bills.use', public.auth_role() in ('admin','ops','finance'))
$$;

-- ───────── 2. tables ─────────
-- invoices: the restrictive tab policy goes; the read helper above carries the keys (the customer portal part is unchanged)
drop policy if exists "rks tab invoices" on public.invoices;
drop policy if exists "rks tab invoice lines" on public.invoice_lines;

drop policy if exists "write invoices insert" on public.invoices;
create policy "write invoices insert" on public.invoices for insert
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['acc.invoice.create.use','rb.invoicing.use','acc.invoice.credit_debit_note.use','acc.invoice.edit.use'], public.can_write_accounts())));
drop policy if exists "write invoices update" on public.invoices;
create policy "write invoices update" on public.invoices for update
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.tax_invoice.use','acc.invoice.publish.use','acc.invoice.credit_debit_note.use','acc.invoice.request_release.use','acc.invoice.discount_request.use','acc.invoice.request_change.use','acc.receipts.use','rb.invoicing.use'], public.can_write_accounts())))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.tax_invoice.use','acc.invoice.publish.use','acc.invoice.credit_debit_note.use','acc.invoice.request_release.use','acc.invoice.discount_request.use','acc.invoice.request_change.use','acc.receipts.use','rb.invoicing.use'], public.can_write_accounts())));
drop policy if exists "write invoices delete" on public.invoices;
create policy "write invoices delete" on public.invoices for delete
  using (tenant_id = (select public.auth_tenant_id()) and deleted_at is null and (select public.acc_gate('acc.invoice.delete.use', public.can_write_accounts())));

drop policy if exists "write invoice_lines insert" on public.invoice_lines;
create policy "write invoice_lines insert" on public.invoice_lines for insert
  with check ((select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.credit_debit_note.use','rb.invoicing.use'], public.can_write_accounts()))
    and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id())));
drop policy if exists "write invoice_lines update" on public.invoice_lines;
create policy "write invoice_lines update" on public.invoice_lines for update
  using ((select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.credit_debit_note.use','rb.invoicing.use'], public.can_write_accounts()))
    and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id()) and i.deleted_at is null))
  with check ((select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.credit_debit_note.use','rb.invoicing.use'], public.can_write_accounts()))
    and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id())));
drop policy if exists "write invoice_lines delete" on public.invoice_lines;
create policy "write invoice_lines delete" on public.invoice_lines for delete
  using ((select public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','acc.invoice.credit_debit_note.use','rb.invoicing.use'], public.can_write_accounts()))
    and exists (select 1 from public.invoices i where i.id = invoice_lines.invoice_id and i.tenant_id = (select public.auth_tenant_id()) and i.deleted_at is null));

drop policy if exists "read receipts" on public.invoice_receipts;
create policy "read receipts" on public.invoice_receipts for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['acc.receipts.view','acc.invoices.view','rb.invoicing.view','acc.ageing.view'], public.can_read_accounts())));
drop policy if exists "read invoice changes" on public.invoice_changes;
create policy "read invoice changes" on public.invoice_changes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['acc.invoices.view','rb.invoicing.view'], public.can_read_accounts())));

-- Payables: purchase bills, their lines and payments (admin/finance today -> the Payables page key)
drop policy if exists "purchase bills money roles only" on public.vendor_bills;
create policy "purchase bills money roles only" on public.vendor_bills as restrictive for select
  using ((not purchase) or (select public.acc_gate('acc.payables.view', public.auth_role() = any (array['admin','finance']))));
drop policy if exists "rks_tab_select" on public.vendor_bills;
drop policy if exists "read vendor bills" on public.vendor_bills;
create policy "read vendor bills" on public.vendor_bills for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.vendor_bills.view','acc.payables.view','rb.shipment.view','rb.overview.view','bookings.list.view','rb.invoicing.view'], public.can_read_ff())));
drop policy if exists "money roles read bill lines" on public.vendor_bill_lines;
create policy "money roles read bill lines" on public.vendor_bill_lines for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.payables.view', public.auth_role() = any (array['admin','finance']))));
drop policy if exists "money roles read purchase payments" on public.purchase_payments;
create policy "money roles read purchase payments" on public.purchase_payments for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.payables.view', public.auth_role() = any (array['admin','finance']))));
-- Buy-side vendor lines on a booking
drop policy if exists "rks_vendor_lines_buy_side" on public.ff_vendor_lines;
create policy "rks_vendor_lines_buy_side" on public.ff_vendor_lines as restrictive for select
  using ((not public.is_rks_tenant(tenant_id)) or (select public.acc_gate_any(array['rb.vendor_bills.view','rb.costing.use'], true)));

-- Daily FX rate: reading and entering
drop policy if exists "staff read fx rates" on public.fx_rates;
create policy "staff read fx rates" on public.fx_rates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()) and ((not public.is_rks_tenant(tenant_id)) or (select public.can('home.fx_rate.view'))));
drop policy if exists "finance writes fx rates" on public.fx_rates;
create policy "finance writes fx rates" on public.fx_rates for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('home.fx_rate.use', public.auth_role() = any (array['admin','finance']) or (public.auth_role() = 'ops' and not public.ff_rules_tenant(tenant_id)))))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('home.fx_rate.use', public.auth_role() = any (array['admin','finance']) or (public.auth_role() = 'ops' and not public.ff_rules_tenant(tenant_id)))));
drop policy if exists "staff read fx rate changes" on public.fx_rate_changes;
create policy "staff read fx rate changes" on public.fx_rate_changes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()) and ((not public.is_rks_tenant(tenant_id)) or (select public.can('home.fx_rate.view'))));

-- Zoho contact links
drop policy if exists "write party_zoho_links" on public.party_zoho_links;
create policy "write party_zoho_links" on public.party_zoho_links for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', public.can_write_accounts())))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.use', public.can_write_accounts())));

-- ───────── 3. functions ─────────
select public._a4_patch('public.account_statement(uuid)'::regprocedure,
  $p$elsif not public.can_read_accounts() then$p$,
  $p$elsif not public.acc_gate_any(array['acc.invoices.view','cust.statement.view'], public.can_read_accounts()) then$p$);
select public._a4_patch('public.admin_edit_purchase_invoice(uuid,jsonb)'::regprocedure,
  $p$if public.auth_role() <> 'admin' then raise exception 'Only an Admin can edit a purchase invoice.'$p$,
  $p$if not public.acc_gate('acc.payables.edit.use', public.auth_role() = 'admin') then raise exception 'Only an Admin can edit a purchase invoice.'$p$);
select public._a4_patch('public.create_tax_invoice(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then$p$,
  $p$if not public.acc_gate('acc.invoice.tax_invoice.use', public.auth_role() in ('admin', 'finance')) then$p$);
select public._a4_patch('public.delete_invoice(uuid,text)'::regprocedure,
  $p$if public.auth_role() <> 'admin' then$p$,
  $p$if not public.acc_gate('acc.invoice.delete.use', public.auth_role() = 'admin') then$p$);
select public._a4_patch('public.list_deleted_invoices()'::regprocedure,
  $p$and public.auth_role() in ('admin', 'finance')$p$,
  $p$and public.acc_gate('acc.invoice.restore.use', public.auth_role() in ('admin', 'finance'))$p$);
select public._a4_patch('public.restore_invoice(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can restore an invoice.'$p$,
  $p$if not public.acc_gate('acc.invoice.restore.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can restore an invoice.'$p$);
select public._a4_patch('public.raise_document_invoice(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can raise an invoice.'$p$,
  $p$if not public.acc_gate('acc.invoice.create.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can raise an invoice.'$p$);
select public._a4_patch('public.save_invoice(jsonb)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance', 'ops', 'documentation') then$p$,
  $p$if not public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','rb.invoicing.use','rb.rates.prefill.use'], public.auth_role() in ('admin', 'finance', 'ops', 'documentation')) then$p$);
select public._a4_patch('public.save_invoice(jsonb)'::regprocedure,
  $p$if v_dt in ('debit_note', 'credit_note') and public.auth_role() not in ('admin', 'finance') then$p$,
  $p$if v_dt in ('debit_note', 'credit_note') and not public.acc_gate('acc.invoice.credit_debit_note.use', public.auth_role() in ('admin', 'finance')) then$p$);
select public._a4_patch('public.request_invoice_discount(uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then raise exception 'Not allowed.'$p$,
  $p$if not public.acc_gate('acc.invoice.discount_request.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Not allowed.'$p$);
select public._a4_patch('public.request_invoice_change(uuid,text,text,numeric,text)'::regprocedure,
  $p$if not public.can_write_accounts() then raise exception 'Only Finance or Admin can request this.'$p$,
  $p$if not public.acc_gate('acc.invoice.request_change.use', public.can_write_accounts()) then raise exception 'Only Finance or Admin can request this.'$p$);
select public._a4_patch('public.record_receipt(uuid,date,numeric,text,text,numeric,text,text,text,text)'::regprocedure,
  $p$if not public.can_write_accounts() then raise exception 'Only Finance and Admin record receipts.'$p$,
  $p$if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin record receipts.'$p$);
select public._a4_patch('public.void_receipt(uuid,text)'::regprocedure,
  $p$if not public.is_admin() then raise exception 'Only an Admin can void a receipt.'$p$,
  $p$if not public.acc_gate('acc.receipts.void.use', public.is_admin()) then raise exception 'Only an Admin can void a receipt.'$p$);
select public._a4_patch('public.receivables_ageing(boolean)'::regprocedure,
  $p$if not public.can_read_accounts() then return; end if;$p$,
  $p$if not public.acc_gate('acc.ageing.view', public.can_read_accounts()) then return; end if;$p$);
select public._a4_patch('public.payables_list()'::regprocedure,
  $p$and public.auth_role() in ('admin','finance')$p$,
  $p$and public.acc_gate('acc.payables.view', public.auth_role() in ('admin','finance'))$p$);
select public._a4_patch('public.payables_list_nvocc()'::regprocedure,
  $p$and public.auth_role() in ('admin','finance')$p$,
  $p$and public.acc_gate('acc.payables.view', public.auth_role() in ('admin','finance'))$p$);
select public._a4_patch('public.record_purchase_payment(uuid,numeric,text,date)'::regprocedure,
  $p$if public.auth_role() not in ('admin','finance') then raise exception 'Only Accounts or an Admin can mark a bill paid.'$p$,
  $p$if not public.acc_gate('acc.payables.pay.use', public.auth_role() in ('admin','finance')) then raise exception 'Only Accounts or an Admin can mark a bill paid.'$p$);
select public._a4_patch('public.mark_vendor_bill_paid(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin','finance') then raise exception 'Only Finance or Admin can mark a vendor bill paid.'$p$,
  $p$if not public.acc_gate('rb.vendor_bills.mark_paid.use', public.auth_role() in ('admin','finance')) then raise exception 'Only Finance or Admin can mark a vendor bill paid.'$p$);
select public._a4_patch('public.submit_purchase_invoice(uuid,text,uuid,jsonb,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin','ops','documentation','finance') then raise exception 'Your role cannot enter a purchase invoice.'$p$,
  $p$if not public.acc_gate('rb.vendor_bills.use', public.auth_role() in ('admin','ops','documentation','finance')) then raise exception 'You do not have access to enter a purchase invoice. Ask an Admin to tick it.'$p$);
select public._a4_patch('public.submit_nvocc_purchase_invoice(uuid,text,uuid,jsonb,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin','ops','documentation','finance') then raise exception 'Your role cannot enter a purchase invoice.'$p$,
  $p$if not public.acc_gate('rb.vendor_bills.use', public.auth_role() in ('admin','ops','documentation','finance')) then raise exception 'You do not have access to enter a purchase invoice. Ask an Admin to tick it.'$p$);
select public._a4_patch('public.link_party_zoho(uuid,text)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can link a Zoho contact.'$p$,
  $p$if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can link a Zoho contact.'$p$);
select public._a4_patch('public.zoho_begin_push(uuid)'::regprocedure,
  $p$if public.auth_role() not in ('admin', 'finance') then raise exception 'Only Finance or an Admin can save a draft in Zoho.'$p$,
  $p$if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can save a draft in Zoho.'$p$);
select public._a4_patch('public.home_fx_rate()'::regprocedure,
  $p$if not public.has_sensitive('home_fx_rate') then return null; end if;$p$,
  $p$if not public.acc_gate('home.fx_rate.view', public.has_sensitive('home_fx_rate')) then return null; end if;$p$);

drop function public._a4_patch(regprocedure, text, text);

-- ───────── 4. keep what each person can really do today ─────────
-- Sudarshan (finance): the old code let Finance enter the FX rate and use the Zoho controls, but never delete an invoice or void a receipt (Admin only).
delete from public.access_grants g using public.memberships m, public.tenants t
 where m.user_id = g.user_id and m.tenant_id = g.tenant_id and t.id = m.tenant_id and t.name ilike 'rks%'
   and g.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and g.key in ('acc.invoice.delete.use', 'acc.receipts.void.use');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, k.key, 'A4: matched to what the old code allowed'
  from public.memberships m join public.tenants t on t.id = m.tenant_id and t.name ilike 'rks%'
  cross join (values ('home.fx_rate.view'), ('home.fx_rate.use'), ('acc.zoho.view'), ('acc.zoho.use')) k(key)
 where m.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'
on conflict (tenant_id, user_id, key) do nothing;
-- Dhananjay (ops): Operations could enter and see vendor bills on a booking
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, k.key, 'A4: matched to what the old code allowed'
  from public.memberships m join public.tenants t on t.id = m.tenant_id and t.name ilike 'rks%'
  cross join (values ('rb.vendor_bills.view'), ('rb.vendor_bills.use')) k(key)
 where m.user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd'
on conflict (tenant_id, user_id, key) do nothing;

commit;
