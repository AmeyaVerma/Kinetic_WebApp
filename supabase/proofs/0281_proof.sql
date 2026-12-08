-- name: 0281_proof
-- Rolled back, 8 Dec: compared=935 differences=36. 33 of them are TEST ops/TEST sales (suspended Kinetic test logins): the old role check passed a missing role by accident, the new one refuses. 3 are real: Chitra and Dhananjay can no longer call save_invoice, and Chitra can no longer enter a purchase invoice (no screen offered those to documentation/ops). All counts, key gates (23 keys), writes and Admin access equal.
-- Rolled back. Compares, for every non-portal member, row counts, key-vs-old gate answers, and RPC outcomes before and after 0281.
begin;
-- name: 0281_harness (proof only, rolled back): simulate the two staff who cannot sign in yet as active
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean language sql stable as $$ select false $$;
update public.profiles set status = 'Active' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
create or replace function pg_temp.a4_gates() returns jsonb language sql as $g$ select $j$[
["acc.invoices.view","public.can_read_invoices() and public.has_tab('accounts')"],
["acc.receipts.view","public.can_read_accounts() and public.has_tab('accounts')"],
["acc.ageing.view","public.can_read_accounts() and public.has_tab('accounts')"],
["rb.invoicing.view","public.can_read_invoices() and public.has_tab('accounts')"],
["acc.invoice.create.use","public.can_write_accounts() and public.has_tab('accounts')"],
["acc.receipts.use","public.can_write_accounts()"],
["acc.invoice.delete.use","public.auth_role() = 'admin'"],
["acc.receipts.void.use","public.is_admin()"],
["acc.invoice.restore.use","public.auth_role() in ('admin','finance')"],
["acc.invoice.tax_invoice.use","public.auth_role() in ('admin','finance')"],
["acc.invoice.credit_debit_note.use","public.auth_role() in ('admin','finance')"],
["acc.invoice.request_change.use","public.can_write_accounts()"],
["acc.invoice.discount_request.use","public.auth_role() in ('admin','finance')"],
["acc.payables.view","public.auth_role() in ('admin','finance')"],
["acc.payables.pay.use","public.auth_role() in ('admin','finance')"],
["acc.payables.edit.use","public.auth_role() = 'admin'"],
["acc.zoho.use","public.auth_role() in ('admin','finance')"],
["home.fx_rate.view","public.auth_role() in ('admin','finance') or public.has_sensitive('home_fx_rate')"],
["home.fx_rate.use","public.auth_role() in ('admin','finance')"],
["rb.vendor_bills.use","public.can_enter_vendor_bills()"],
["rb.vendor_bills.view","public.auth_role() in ('admin','finance','ops') or public.has_tab('reports')"],
["rb.vendor_bills.mark_paid.use","public.auth_role() in ('admin','finance')"],
["rb.rates.prefill.use","public.auth_role() in ('admin','finance')"]
]$j$::jsonb $g$;

create or replace function pg_temp.a4_snap() returns jsonb language plpgsql as $f$
declare res jsonb := '{}'::jsonb; t text; n bigint; v boolean; g record; u record; q text; st text; gn text := quote_literal(gen_random_uuid()) || '::uuid'; mode_after boolean := coalesce(current_setting('a4.after', true), '') = '1'; gates jsonb := pg_temp.a4_gates(); is_rks boolean;
 tabs text[] := array['invoices','invoice_lines','invoice_receipts','invoice_changes','vendor_bills','vendor_bill_lines','purchase_payments','ff_vendor_lines','fx_rates','fx_rate_changes','party_zoho_links','ff_shipments'];
 wtabs text[] := array['invoices','invoice_receipts','vendor_bills','fx_rates','party_zoho_links'];
 probes text[] := array[
  $q$select public.create_tax_invoice(GN)$q$, $q$select public.delete_invoice(GN,'x')$q$, $q$select public.list_deleted_invoices()$q$, $q$select public.restore_invoice(GN)$q$,
  $q$select public.raise_document_invoice(GN)$q$, $q$select public.save_invoice('{}'::jsonb)$q$, $q$select public.request_invoice_discount(GN,'x')$q$,
  $q$select public.request_invoice_change(GN,'a','b',1,'c')$q$, $q$select public.record_receipt(GN,current_date,1,'a','b',1,'c','d','e','f')$q$,
  $q$select public.void_receipt(GN,'x')$q$, $q$select * from public.receivables_ageing(false)$q$, $q$select public.payables_list()$q$, $q$select public.payables_list_nvocc()$q$,
  $q$select public.record_purchase_payment(GN,1,'x',current_date)$q$, $q$select public.mark_vendor_bill_paid(GN)$q$,
  $q$select public.submit_purchase_invoice(GN,'x',GN,'{}'::jsonb,'x')$q$, $q$select public.submit_nvocc_purchase_invoice(GN,'x',GN,'{}'::jsonb,'x')$q$,
  $q$select public.link_party_zoho(GN,'x')$q$, $q$select public.zoho_begin_push(GN)$q$, $q$select public.home_fx_rate()$q$, $q$select public.account_statement(GN)$q$,
  $q$select public.admin_edit_purchase_invoice(GN,'{}'::jsonb)$q$, $q$select * from public.invoice_balances(array[GN])$q$,
  $q$select public.enter_vendor_bill(GN,'x',current_date,1,'x',1)$q$, $q$select public.can_enter_vendor_bills()$q$, $q$select public.can_read_invoices()$q$];
 i int;
begin
  for u in select m.user_id, p.name, m.role, m.tenant_id, (t2.name ilike 'rks%') as rks from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t2 on t2.id = m.tenant_id where m.role not in ('customer','agent') loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array tabs loop
      execute format('select count(*) from public.%I', t) into n;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|count|' || t, n);
    end loop;
    if u.rks then
      for g in select e.ord, e.val ->> 0 as k, e.val ->> 1 as legacy from jsonb_array_elements(gates) with ordinality e(val, ord) loop
        if mode_after then execute 'select public.can(' || quote_literal(g.k) || ')' into v;
        else execute 'select coalesce(' || g.legacy || ', false)' into v; end if;
        res := res || jsonb_build_object(u.name || '|' || u.role || '|gate|' || lpad(g.ord::text, 2, '0') || '|' || g.k, coalesce(v, false));
      end loop;
    end if;
    foreach t in array wtabs loop
      begin
        execute format('update public.%I set id = id where id = (select id from public.%I limit 1)', t, t);
        get diagnostics n = row_count;
        st := case when n > 0 then 'writes' else 'no rows' end;
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        if sqlstate <> 'P0099' then st := 'denied ' || sqlstate; end if;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|write|' || t, st);
    end loop;
    for i in 1 .. array_length(probes, 1) loop
      q := replace(probes[i], 'GN', gn);
      begin
        execute q;
        st := 'ran';
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        st := case sqlstate when 'P0099' then 'passed' when '42501' then 'denied' else 'passed gate (' || sqlstate || ')' end;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|rpc|' || lpad(i::text, 2, '0') || '|' || substr(probes[i], 8, 30), st);
    end loop;
    execute 'reset role';
  end loop;
  return res;
end $f$;
select set_config('a4.before', pg_temp.a4_snap()::text, true);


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


select set_config('a4.after', '1', true);
do $$
declare b jsonb := current_setting('a4.before')::jsonb; a jsonb := pg_temp.a4_snap(); k text; out text := ''; nd int := 0; nk int := 0;
begin
  for k in select jsonb_object_keys(b) order by 1 loop
    nk := nk + 1;
    if (b -> k) is distinct from (a -> k) then nd := nd + 1; out := out || E'\n' || format('%s: old %s / new %s', k, b ->> k, a ->> k); end if;
  end loop;
  raise exception 'ROLLBACK_RESULT: compared=% differences=% %', nk, nd, out;
end $$;
