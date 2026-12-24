-- 3331 (RKS audit, 25 Dec 2026): small doors around masters, customer money and invoices. Items F18, F20, F26, F30, F32, F45, F141.
-- F18: a master entry (customer, agent, CFS, vendor, empty yard and the rest) can be deleted only by an Admin, also straight from the browser. RKS and Kinetic;
--      the screens already said so. Changing and adding entries is not touched.
-- F141: shipping lines, lifecycle steps and HS codes keep a change history like the other masters; at RKS their two "change" boxes are Admin only.
-- F20: a customer's overdue amount and invoice numbers go only to Admins and people who make bookings or see invoices; others get yes or no.
-- F26: an invoice goes on the customer portal only with the right to publish or release, and a proforma only after its approvals, old ones included.
-- F30: credit limits are not used. Only an Admin can change the kept values.
-- F32: the Cash forecast answers Admins only, whatever is ticked.
-- F45: an agent's balance is recalculated only by completing a month; only invoice makers can hold an invoice open; the old vendor bill path says nothing
--      about buy; the two rate history tables have the same second lock as the rates.

-- F18
create or replace function public.master_rm(p_table text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select case when public.ff_rules_tenant(public.auth_tenant_id()) then public.is_admin()
              else public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), false) end
$$;
create or replace function public.master_rm2(p_table text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select case when public.ff_rules_tenant(public.auth_tenant_id()) then public.is_admin()
              else public.acc_gate(replace((public.master_keys(p_table))[1], '.use', '.remove.use'), true) end
$$;
update public.access_items i set admin_only = true
 where not i.admin_only and i.key like 'master.%.remove.use'
   and i.company_id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd');

-- F141
create or replace trigger lines_audit after insert or delete or update on public.lines for each row execute function public.audit_row_change();
create or replace trigger lifecycle_steps_audit after insert or delete or update on public.lifecycle_steps for each row execute function public.audit_row_change();
create or replace trigger hs_codes_audit after insert or delete or update on public.hs_codes for each row execute function public.audit_row_change();
update public.access_items set admin_only = true
 where company_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and key in ('master.lines.use', 'master.lifecycle_steps.use') and not admin_only;

-- F20
create or replace function public._may_see_overdue() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.acc_gate_any(array['bookings.new.use', 'kbookings.ff_new.use', 'kbookings.nvocc_new.use', 'acc.invoices.view', 'acc.ageing.view'], public.is_staff())
$$;
revoke all on function public._may_see_overdue() from public, anon, authenticated;

do $x$
declare e text[]; d text; f text; done text[] := '{}';
begin
  perform set_config('check_function_bodies', 'off', true); -- some functions are changed in two places; each is checked again at the end
  foreach e slice 1 in array array[
    array['public.customer_overdue(uuid)', $a$  select jsonb_build_object('count', count(i.id),$a$,
          $b$  select case when not public._may_see_overdue() then jsonb_build_object('overdue', count(i.id) > 0) else jsonb_build_object('overdue', count(i.id) > 0, 'count', count(i.id),$b$],
    array['public.customer_overdue(uuid)', $a$'credit_limit', (select p.credit_limit_amount from public.parties p where p.id = p_party), 'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party))$a$,
          $b$'credit_days', (select p.credit_limit_days from public.parties p where p.id = p_party and p.tenant_id = public.auth_tenant_id())) end$b$],
    array['public.customer_credit(uuid)', $a$if not (public.is_staff()) then return; end if;$a$, $b$if not (public.is_staff() and public._may_see_overdue()) then return; end if;$b$],
    -- the note kept on a new booking says how many invoices were overdue, not the amount or the numbers
    array['public.guard_ff_new_booking()', $a$new.overdue_at_creation := v_over || jsonb_build_object('at', now());$a$, $b$new.overdue_at_creation := v_over - 'amount' - 'invoices' || jsonb_build_object('at', now());$b$],
    array['public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)', $a$set overdue_at_creation = v_over || jsonb_build_object('at', now())$a$, $b$set overdue_at_creation = v_over - 'amount' - 'invoices' || jsonb_build_object('at', now())$b$],
    array['public.expire_quotations()', $a$begin
  perform set_config('app.quotation_apply', '1', true);$a$, $b$begin
  if auth.uid() is not null and not coalesce(public.is_staff(), false) then return 0; end if; -- 3331: and only the open company's
  perform set_config('app.quotation_apply', '1', true);$b$],
    array['public.expire_quotations()', $a$where q.status = 'Awaiting approval' and q.valid_until$a$, $b$where q.status = 'Awaiting approval' and (auth.uid() is null or q.tenant_id = public.auth_tenant_id()) and q.valid_until$b$],
    array['public.expire_quotations()', $a$where status in ('Draft', 'Sent', 'Awaiting approval') and valid_until$a$, $b$where status in ('Draft', 'Sent', 'Awaiting approval') and (auth.uid() is null or tenant_id = public.auth_tenant_id()) and valid_until$b$],
    array['public.document_release_blocked_reason(uuid)', $a$from public.document_requests where id = p_request;$a$, $b$from public.document_requests where id = p_request and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$],
    array['public.freight_invoice_paid(uuid)', $a$  select case
$a$, $b$  select case
    when auth.uid() is not null and not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id()) then false -- 3331
$b$],
    array['public.booking_vgm_missing(uuid)', $a$from public.bookings where id = p_booking;$a$, $b$from public.bookings where id = p_booking and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$],
    array['public.party_gstin_gap(uuid)', $a$from public.parties where id = p_party;$a$, $b$from public.parties where id = p_party and (auth.uid() is null or tenant_id = public.auth_tenant_id());$b$],
    array['public.rks_arrival_missing(uuid)', $a$  select array_remove(array[$a$, $b$  select case when auth.uid() is null or exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id()) then array_remove(array[$b$],
    array['public.rks_arrival_missing(uuid)', $a$  ], null)$a$, $b$  ], null) end$b$],
    array['public.rks_tax_invoice_check(uuid)', $a$if auth.uid() is null or public.auth_role() in ('customer', 'agent') then return null; end if;$a$,
          $b$if auth.uid() is null or public.auth_role() in ('customer', 'agent') or not public.can_read_invoices() then return null; end if;$b$],
    -- F26
    array['public.guard_rks_invoice_approval()', $a$     and not (new.doc_kind = 'Proforma' and new.created_at < r.starts_at)
$a$, ''],
    array['public.publish_invoice(uuid)', $a$  if not public.is_staff_writer() then$a$, $b$  if not coalesce(public.is_staff_writer(), false) or not public.acc_gate_any(array['acc.invoice.publish.use', 'acc.invoice.request_release.use'], true) then$b$],
    array['public.publish_invoice(uuid)', $a$'Only staff can publish an invoice.'$a$, $b$'You do not have access to publish an invoice. Ask an Admin to tick it.'$b$],
    array['public.request_invoice_release(uuid,text)', $a$  if not public.is_staff_writer() then raise exception 'Only staff can ask for this.'$a$,
          $b$  if not coalesce(public.is_staff_writer(), false) or not public.acc_gate('acc.invoice.request_release.use', true) then raise exception 'You do not have access to release an invoice. Ask an Admin to tick it.'$b$],
    -- F30
    array['public.parties_finance_guard()', $a$  if tg_op = 'INSERT' then
$a$, $b$  -- 3331: credit limit and credit days are the Admin's (credit limits are not used; the kept values stay)
  if auth.uid() is not null and public.ff_rules_tenant(new.tenant_id) and not public.is_admin() then
    if tg_op = 'INSERT' then new.credit_limit_amount := null; new.credit_limit_days := null;
    elsif new.credit_limit_amount is distinct from old.credit_limit_amount or new.credit_limit_days is distinct from old.credit_limit_days then
      raise exception 'Only an Admin can change the credit limit or credit days.' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if tg_op = 'INSERT' then
$b$],
    -- F32
    array['public.fin_cash_forecast(text,date,integer)', $a$  perform public.fin_gate('{fin.rep.cash_forecast.view}'::text[]);$a$,
          $b$  if not public.is_company_admin(public.auth_tenant_id()) then raise exception 'The Cash forecast is for Admins only.' using errcode = 'insufficient_privilege'; end if;$b$],
    -- F45
    array['public.claim_invoice_edit(uuid)', $a$begin
  select * into inv$a$, $b$begin
  if not public.acc_gate_any(array['acc.invoice.create.use', 'acc.invoice.edit.use', 'acc.invoice.credit_debit_note.use', 'rb.invoicing.use'], public.can_write_accounts()) then
    raise exception 'You do not have access to change an invoice.' using errcode = 'insufficient_privilege';
  end if;
  select * into inv$b$],
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $a$case when v_var is null then 'has no buy rate to check against' else 'differs from the buy rate by ' || v_var || '%' end$a$, $b$'needs an Admin to check the amount'$b$],
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $a$jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var, 'direct', true)$a$, $b$jsonb_build_object('vendorBillId', v_id, 'billed', v_inr, 'direct', true)$b$],
    array['public.enter_vendor_bill(uuid,text,date,numeric,text,numeric)', $a$jsonb_build_object('vendorBillId', v_id, 'buy', l.buy_amount, 'billed', v_inr, 'variancePct', v_var)$a$, $b$jsonb_build_object('vendorBillId', v_id, 'billed', v_inr)$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3331: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
    if not e[1] = any (done) then done := done || e[1]; end if;
  end loop;
  perform set_config('check_function_bodies', 'on', true);
  foreach f in array done loop execute pg_get_functiondef(f::regprocedure); end loop;
end $x$;

create or replace function public.customer_accounts_credit_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null and public.ff_rules_tenant(new.tenant_id) and not public.is_admin() then
    new.credit_limit := case when tg_op = 'UPDATE' then old.credit_limit end; -- a new account starts without a limit
  end if;
  return new;
end $$;
revoke all on function public.customer_accounts_credit_guard() from public, anon, authenticated;
create or replace trigger customer_accounts_credit_guard before insert or update of credit_limit on public.customer_accounts for each row execute function public.customer_accounts_credit_guard();

update public.access_items set admin_only = true
 where company_id in ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '346b813c-572d-487a-ba55-e800f04753fd') and key in ('fin.rep.cash_forecast.view', 'fin.rep.cash_forecast.use') and not admin_only;

revoke all on function public.soa_chain(uuid, date) from public, anon, authenticated;        -- soa_complete still calls it
revoke all on function public.soa_rate_of(uuid, text, text) from public, anon, authenticated; -- used inside the database only
revoke all on function public.holds_staff(uuid, uuid, text) from public, anon, authenticated;

drop policy if exists rks_money_admin_only on public.ff_agent_rates_audit;
create policy rks_money_admin_only on public.ff_agent_rates_audit as restrictive for select to authenticated using ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id));
drop policy if exists rks_money_admin_only on public.ff_rate_audit;
create policy rks_money_admin_only on public.ff_rate_audit as restrictive for select to authenticated using ((not public.ff_rules_tenant(tenant_id)) or public.money_visible(tenant_id));
