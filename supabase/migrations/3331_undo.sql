-- undo 3331
do $x$
declare e text[]; d text; f text; done text[] := '{}';
begin
  perform set_config('check_function_bodies', 'off', true);
  foreach e slice 1 in array array[
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $b$jsonb_build_object('vendorBillId', v_id, 'billed', v_inr)$b$, $a$jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var)$a$],
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $b$jsonb_build_object('vendorBillId', v_id, 'billed', v_inr, 'direct', true)$b$, $a$jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var, 'direct', true)$a$],
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $b$'needs an Admin to check the amount'$b$, $a$case when v_var is null then 'has no buy rate to check against' else 'differs from the buy rate by ' || v_var || '%' end$a$],
    array['public.claim_invoice_edit(uuid)', $b$begin
  if not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'acc.invoice.credit_debit_note.use', 'rb.invoicing.use'], public.can_write_accounts()) then
    raise exception 'You do not have access to change an invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv$b$, $a$begin
  select * into inv$a$],
    array['public.fin_cash_forecast(text,date,integer)', $b$  if not public.is_company_admin(public.auth_tenant_id()) then raise exception 'The Cash forecast is for Admins only.' using errcode = 'insufficient_privilege'; end if;$b$, $a$  perform public.fin_gate('{fin.rep.cash_forecast.view}'::text[]);$a$],
    array['public.parties_finance_guard()', $b$  -- 3331: credit limit and credit days are the Admin's (credit limits are not used; the kept values stay)
  if auth.uid() is not null and public.ff_rules_tenant(new.tenant_id) and not public.is_admin() then
    if tg_op = 'INSERT' then new.credit_limit_amount := null; new.credit_limit_days := null;
    elsif new.credit_limit_amount is distinct from old.credit_limit_amount or new.credit_limit_days is distinct from old.credit_limit_days then
      raise exception 'Only an Admin can change the credit limit or credit days.' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if tg_op = 'INSERT' then
$b$, $a$  if tg_op = 'INSERT' then
$a$],
    array['public.request_invoice_release(uuid,text)', $b$  if not coalesce(public.is_staff_writer(), false) or not public.acc_gate('acc.invoice.request_release.use', true) then raise exception 'You do not have access to release an invoice. Ask an Admin to tick it.'$b$, $a$  if not public.is_staff_writer() then raise exception 'Only staff can ask for this.'$a$],
    array['public.publish_invoice(uuid)', $b$'You do not have access to publish an invoice. Ask an Admin to tick it.'$b$, $a$'Only staff can publish an invoice.'$a$],
    array['public.publish_invoice(uuid)', $b$  if not coalesce(public.is_staff_writer(), false) or not public.acc_gate_any(array['acc.invoice.publish.use', 'acc.invoice.request_release.use'], true) then$b$, $a$  if not public.is_staff_writer() then$a$],
    array['public.guard_rks_invoice_approval()', $b$     and not public._rks_appr_ok(new.id, new.doc_kind) then
    raise exception 'This % goes on the portal$b$, $a$     and not (new.doc_kind = 'Proforma' and new.created_at < r.starts_at)
     and not public._rks_appr_ok(new.id, new.doc_kind) then
    raise exception 'This % goes on the portal$a$],
    array['public.rks_tax_invoice_check(uuid)', $b$if auth.uid() is null or public.auth_role() in ('customer', 'agent') or not public.can_read_invoices() then return null; end if;$b$, $a$if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return null; end if;$a$],
    array['public.rks_arrival_missing(uuid)', $b$  ], null) end$b$, $a$  ], null)$a$],
    array['public.rks_arrival_missing(uuid)', $b$  select case when auth.uid() is null or exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id()) then array_remove(array[$b$, $a$  select array_remove(array[$a$],
    array['public.party_gstin_gap(uuid)', $b$from public.parties where id = p_party and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$, $a$from public.parties where id = p_party;$a$],
    array['public.booking_vgm_missing(uuid)', $b$from public.bookings where id = p_booking and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$, $a$from public.bookings where id = p_booking;$a$],
    array['public.freight_invoice_paid(uuid)', $b$  select case
    when auth.uid() is not null and not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id()) then false -- 3331
$b$, $a$  select case
$a$],
    array['public.document_release_blocked_reason(uuid)', $b$from public.document_requests where id = p_request and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$, $a$from public.document_requests where id = p_request;$a$],
    array['public.expire_quotations()', $b$where status in ('Draft', 'Sent', 'Awaiting approval') and (auth.uid() is null or tenant_id = public.auth_tenant_id()) and valid_until$b$, $a$where status in ('Draft', 'Sent', 'Awaiting approval') and valid_until$a$],
    array['public.expire_quotations()', $b$where q.status = 'Awaiting approval' and (auth.uid() is null or q.tenant_id = public.auth_tenant_id()) and q.valid_until$b$, $a$where q.status = 'Awaiting approval' and q.valid_until$a$],
    array['public.expire_quotations()', $b$begin
  if auth.uid() is not null and not coalesce(public.is_staff(), false) then return 0; end if; -- 3331: and only the open company's
  perform set_config('app.quotation_apply', '1', true);$b$, $a$begin
  perform set_config('app.quotation_apply', '1', true);$a$],
    array['public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)', $b$set overdue_at_creation = v_over - 'amount' - 'invoices' || jsonb_build_object('at', now())$b$, $a$set overdue_at_creation = v_over || jsonb_build_object('at', now())$a$],
    array['public.guard_ff_new_booking()', $b$new.overdue_at_creation := v_over - 'amount' - 'invoices' || jsonb_build_object('at', now());$b$, $a$new.overdue_at_creation := v_over || jsonb_build_object('at', now());$a$],
    array['public.customer_credit(uuid)', $b$if not (public.is_staff() and public._may_see_overdue()) then return; end if;$b$, $a$if not (public.is_staff()) then return; end if;$a$],
    array['public.customer_overdue(uuid)', $b$'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party and p.tenant_id = public.auth_tenant_id())) end$b$, $a$'credit_limit', (select p.credit_limit_amount from public.parties p where p.id = p_party), 'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party))$a$],
    array['public.customer_overdue(uuid)', $b$  select case when not public._may_see_overdue() then jsonb_build_object('overdue', count(i.id) > 0) else jsonb_build_object('overdue', count(i.id) > 0, 'count', count(i.id),$b$, $a$  select jsonb_build_object('count', count(i.id),$a$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception 'undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
    if not e[1] = any (done) then done := done || e[1]; end if;
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  foreach f in array done loop execute pg_get_functiondef(f::regprocedure); end loop;
end $x$;
drop trigger if exists customer_accounts_credit_guard on public.customer_accounts;
drop function if exists public.customer_accounts_credit_guard();
drop function if exists public._may_see_overdue();
drop trigger if exists lines_audit on public.lines;
drop trigger if exists lifecycle_steps_audit on public.lifecycle_steps;
drop trigger if exists hs_codes_audit on public.hs_codes;
create or replace function public.master_rm(p_table text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), false)
$$;
create or replace function public.master_rm2(p_table text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), true)
$$;
update public.access_items set admin_only = false where company_id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd') and (key like 'master.%.remove.use' or key in ('fin.rep.cash_forecast.view', 'fin.rep.cash_forecast.use'));
update public.access_items set admin_only = false where company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and key in ('master.lines.use', 'master.lifecycle_steps.use');
grant execute on function public.soa_chain(uuid, date) to authenticated;
grant execute on function public.soa_rate_of(uuid, text, text) to authenticated;
grant execute on function public.holds_staff(uuid, uuid, text) to authenticated;
drop policy if exists rks_money_admin_only on public.ff_agent_rates_audit;
drop policy if exists rks_money_admin_only on public.ff_rate_audit;
