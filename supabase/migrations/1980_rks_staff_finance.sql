-- 1980 — RKS staff Finance (Ameya, 19 Dec): "hide sensitive things like sell and rebate and gp net profit all of that, but sales from
-- system and purchase from zoho are already given to them, receivables, debtors, creditors, all this can be shown to the staff".
--
-- Adds money lists a ticked staff member may read, with NO sell rate, rebate, cost line, GP, margin or net profit in them:
--   fin_staff_ar(mode, from, to)       sales documents: 'period' = sales register (ERP Tax Invoices, Debit and Credit Notes, plus Zoho
--                                      invoices the ERP did not make), 'open' = what customers still owe (receivables, debtors, ageing)
--   fin_staff_ap(mode, from, to)       Zoho bills: 'period' = purchase register, 'open' = what is owed to vendors (payables, creditors)
--   fin_staff_receipts(from, to)       payments received against ERP invoices (cash and TDS); Receivables or the TDS report box
-- Each one passes the Finance gate (Admin, or the staff member's own Detailed access box) and is RKS only; Kinetic is not touched.
-- Document totals only: never invoice lines, rates or costing. The booking a Zoho document was matched to, and Zoho's reference box
-- (where purchases carry the booking no.), are shown only to the people who may see Zoho by booking (Admins and the viewers list, 1950).
--
-- One new box pair, fin.sales_register.view / .use (not a profit key: profit_key() only blocks fin.sales and fin.sales.*). It is
-- given to Sudarshan only (Ameya: "only me and sudarshan sir"). Nothing is written by the functions. Undo: 1980_undo.sql.

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('fin.sales_register.view', 'rks', 'Finance', 'Sales register: invoices, debit and credit notes (ERP and Zoho), totals only, no GP: see', 'view', null, 3008),
  ('fin.sales_register.use',  'rks', 'Finance', 'Sales register: download the register and its reports: do', 'use', 'fin.sales_register.view', 3009)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, case when c.kind = 'view' then 'page' else 'button' end, false, true, c.requires, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key in ('fin.sales_register.view', 'fin.sales_register.use') and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;


-- Zoho's own status words, in the ERP's words.
create or replace function public._fin_staff_zoho_status(p_status text, p_balance numeric, p_total numeric, p_due date) returns text
language sql immutable set search_path to 'public' as $$
  select case
    when p_status = 'void' then 'Void'
    when p_balance <= 0.005 or p_status = 'paid' then 'Paid'
    when p_balance < p_total - 0.005 then 'Part paid'
    when p_status = 'overdue' or (p_due is not null and p_due < (now() at time zone 'Asia/Kolkata')::date) then 'Overdue'
    else 'Pending' end
$$;
revoke all on function public._fin_staff_zoho_status(text, numeric, numeric, date) from public, anon, authenticated;

create or replace function public.fin_staff_ar(p_mode text, p_from date, p_to date)
returns table (src text, doc_id text, number text, doc_kind text, party text, doc_date date, due_date date, currency text,
               sub_total numeric, tax_total numeric, total numeric, total_inr numeric, received numeric, tds numeric,
               balance numeric, balance_inr numeric, status text, booking_ref text, ff_shipment_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_zb boolean;
begin
  if p_mode not in ('period', 'open') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  perform public.fin_gate(case p_mode when 'period' then array['fin.sales_register.view'] else array['fin.receivables.view'] end);
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'This Finance list is for RKS.' using errcode = 'insufficient_privilege'; end if;
  v_zb := coalesce(public.zoho_books_can_view(), false);
  return query
  with erp as (
    select i.id, coalesce(nullif(i.erp_ref, ''), i.invoice_no) as ref, i.doc_kind, i.party_name, i.invoice_date, i.due_date, i.currency,
           i.subtotal, i.tax_total, i.ff_shipment_id, i.status, i.zoho_status,
           coalesce(i.grand_total, i.total_inr, 0) as gt,
           case when coalesce(i.grand_total, 0) <> 0 and i.total_inr is not null then i.total_inr / i.grand_total
                else coalesce(nullif(i.fx_rate_used, 0), nullif(i.fx_rate, 0), 1) end as to_inr
      from public.invoices i
     where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
       and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and i.cancelled_at is null
       and case when p_mode = 'period' then i.doc_kind in ('Tax Invoice', 'Debit Note', 'Credit Note') and i.invoice_date between p_from and p_to
                else i.doc_kind = 'Tax Invoice' end),
  rc as (
    select x.invoice_id, coalesce(sum(x.amount), 0) as cash, coalesce(sum(x.tds_amount), 0) as tds
      from public.invoice_receipts x
     where x.tenant_id = v_t and x.voided_at is null and x.invoice_id in (select id from erp)
     group by x.invoice_id),
  e as (
    select erp.*, case when erp.doc_kind = 'Credit Note' then -abs(erp.gt) when erp.doc_kind = 'Tax Invoice' then erp.gt + public._note_adjust(erp.id) else erp.gt end as tot,
           coalesce(rc.cash, 0) as cash, coalesce(rc.tds, 0) as tdsv,
           (coalesce(erp.status, '') = 'Paid' or coalesce(erp.zoho_status, '') = 'Paid') as paid_flag
      from erp left join rc on rc.invoice_id = erp.id),
  e2 as (
    select e.*, case when e.doc_kind <> 'Tax Invoice' or e.paid_flag then 0 else greatest(round(e.tot - e.cash - e.tdsv, 2), 0) end as bal from e),
  z as (
    select d.* from public.zoho_books_docs d
     where d.tenant_id = v_t and d.kind = 'invoice' and d.removed_at is null and d.status not in ('void', 'draft')
       and not exists (select 1 from public.invoices i where i.tenant_id = v_t and i.zoho_invoice_id = d.zoho_id and i.deleted_at is null)
       and case when p_mode = 'period' then d.doc_date between p_from and p_to else d.balance > 0.005 end)
  select 'erp'::text, e2.id::text, e2.ref::text, e2.doc_kind::text, coalesce(e2.party_name, '')::text, e2.invoice_date, e2.due_date, coalesce(e2.currency, 'INR')::text,
         e2.subtotal, e2.tax_total, round(e2.tot, 2), round(e2.tot * e2.to_inr, 2),
         e2.cash, e2.tdsv, e2.bal, round(e2.bal * e2.to_inr, 2),
         (case when e2.doc_kind <> 'Tax Invoice' then e2.doc_kind
               when e2.bal <= 0.005 then 'Paid'
               when e2.cash + e2.tdsv > 0.005 then 'Part paid'
               when coalesce(e2.due_date, e2.invoice_date) < v_today then 'Overdue'
               else 'Pending' end)::text,
         s.ref::text, e2.ff_shipment_id
    from e2 left join public.ff_shipments s on s.id = e2.ff_shipment_id and s.tenant_id = v_t
   where p_mode = 'period' or e2.bal > 0.005
  union all
  select 'zoho'::text, z.zoho_id, z.number, 'Zoho invoice'::text, z.party_name, z.doc_date, z.due_date, z.currency,
         z.sub_total, z.tax_total, z.total, round(z.total * coalesce(nullif(z.exchange_rate, 0), 1), 2),
         null::numeric, null::numeric, z.balance, round(z.balance * coalesce(nullif(z.exchange_rate, 0), 1), 2),
         public._fin_staff_zoho_status(z.status, z.balance, z.total, z.due_date),
         case when v_zb and public._zoho_books_counts(z) then s.ref end::text,
         case when v_zb and public._zoho_books_counts(z) then z.ff_shipment_id end
    from z left join public.ff_shipments s on s.id = z.ff_shipment_id and s.tenant_id = v_t
   order by 6 desc nulls last, 3 desc;
end $$;
revoke all on function public.fin_staff_ar(text, date, date) from public, anon;
grant execute on function public.fin_staff_ar(text, date, date) to authenticated;

create or replace function public.fin_staff_ap(p_mode text, p_from date, p_to date)
returns table (doc_id text, number text, reference text, vendor text, doc_date date, due_date date, currency text,
               sub_total numeric, tax_total numeric, total numeric, total_inr numeric, balance numeric, balance_inr numeric,
               status text, booking_ref text, ff_shipment_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id(); v_zb boolean;
begin
  if p_mode not in ('period', 'open') then raise exception 'Unknown list.' using errcode = 'invalid_parameter_value'; end if;
  perform public.fin_gate(case p_mode when 'period' then array['fin.purchases.view'] else array['fin.payables.view'] end);
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'This Finance list is for RKS.' using errcode = 'insufficient_privilege'; end if;
  v_zb := coalesce(public.zoho_books_can_view(), false);
  return query
  select d.zoho_id, d.number, case when v_zb then d.reference else '' end::text, d.party_name, d.doc_date, d.due_date, d.currency,
         d.sub_total, d.tax_total, d.total, round(d.total * coalesce(nullif(d.exchange_rate, 0), 1), 2),
         d.balance, round(d.balance * coalesce(nullif(d.exchange_rate, 0), 1), 2),
         public._fin_staff_zoho_status(d.status, d.balance, d.total, d.due_date),
         case when v_zb and public._zoho_books_counts(d) then s.ref end::text,
         case when v_zb and public._zoho_books_counts(d) then d.ff_shipment_id end
    from public.zoho_books_docs d
    left join public.ff_shipments s on s.id = d.ff_shipment_id and s.tenant_id = v_t
   where d.tenant_id = v_t and d.kind = 'bill' and d.removed_at is null and d.status not in ('void', 'draft')
     and case when p_mode = 'period' then d.doc_date between p_from and p_to else d.balance > 0.005 end
   order by d.doc_date desc nulls last, d.number desc;
end $$;
revoke all on function public.fin_staff_ap(text, date, date) from public, anon;
grant execute on function public.fin_staff_ap(text, date, date) to authenticated;

create or replace function public.fin_staff_receipts(p_from date, p_to date)
returns table (id uuid, received_on date, invoice_no text, party text, invoice_date date, currency text, amount numeric, tds numeric,
               mode text, reference text, booking_ref text, ff_shipment_id uuid, days_to_collect integer)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(array['fin.receivables.view', 'fin.rep.tds.view']);
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'This Finance list is for RKS.' using errcode = 'insufficient_privilege'; end if;
  return query
  select x.id, x.received_on, coalesce(nullif(i.erp_ref, ''), i.invoice_no)::text, coalesce(i.party_name, '')::text, i.invoice_date,
         coalesce(x.currency, i.currency, 'INR')::text, coalesce(x.amount, 0), coalesce(x.tds_amount, 0),
         coalesce(x.mode, '')::text, coalesce(x.reference, '')::text, s.ref::text, i.ff_shipment_id,
         (x.received_on - i.invoice_date)::integer
    from public.invoice_receipts x
    join public.invoices i on i.id = x.invoice_id and i.tenant_id = v_t and i.deleted_at is null
    left join public.ff_shipments s on s.id = i.ff_shipment_id and s.tenant_id = v_t
   where x.tenant_id = v_t and x.voided_at is null and not coalesce(x.is_test, false) and not coalesce(i.is_test, false)
     and x.received_on between p_from and p_to
   order by x.received_on desc, x.created_at desc;
end $$;
revoke all on function public.fin_staff_receipts(date, date) from public, anon;
grant execute on function public.fin_staff_receipts(date, date) to authenticated;

-- ── Bank (Ameya: "bank live can be shown to staff but not balance") ─────────────────────────────────────────────────────────────
-- A box fin.bank.view for the bank lines, given to Sudarshan (with fin.sales_register.view, below). Balances stay Admin
-- only: the two tables keep their Admin-only read rule (1890), and staff read lines through zoho_bank_lines_staff, which has no
-- balance, statement balance or unmatched count in it. The page's status line and the "someone is looking" ping (which makes the feed
-- read Zoho every minute) now also work for a ticked staff member; neither carries an amount.
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('fin.bank.view', 'rks', 'Finance', 'Bank (Zoho): bank lines coming in and going out, without account balances: see', 'view', null, 3024)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, 'page', false, true, c.requires, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key = 'fin.bank.view' and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

-- Ameya (19 Dec): the staff Finance screen is for him and Sudarshan Birwedkar only. Sudarshan gets the see boxes (no downloads,
-- matching his other Finance boxes today). Admins need no box.
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select t.id, 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, k.key, '1980: Ameya, staff Finance for Sudarshan'
  from public.tenants t cross join (values ('fin.sales_register.view'), ('fin.bank.view')) k(key)
 where public.is_rks_tenant(t.id)
   and exists (select 1 from public.profiles p where p.id = 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid)
   and exists (select 1 from public.access_catalogue c where c.key = k.key)
   and not exists (select 1 from public.access_grants x where x.tenant_id = t.id and x.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8'::uuid and x.key = k.key);

create or replace function public.zoho_bank_lines_staff(p_from date, p_to date)
returns table (txn_id text, account_id text, account_name text, account_type text, date date, amount numeric, direction text, status text,
               description text, payee text, reference text, currency text, first_seen_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public.auth_tenant_id();
begin
  perform public.fin_gate(array['fin.bank.view']);
  if v_t is null or not public.is_rks_tenant(v_t) then raise exception 'This Finance list is for RKS.' using errcode = 'insufficient_privilege'; end if;
  return query
  select x.txn_id::text, x.account_id::text, coalesce(a.name, '')::text, coalesce(a.account_type, '')::text, x.date, x.amount, x.direction::text,
         x.status::text, coalesce(x.description, '')::text, coalesce(x.payee, '')::text, coalesce(x.reference, '')::text, x.currency::text, x.first_seen_at
    from public.zoho_bank_txns x
    left join public.zoho_bank_accounts a on a.tenant_id = x.tenant_id and a.account_id = x.account_id
   where x.tenant_id = v_t and x.removed_at is null and x.date between greatest(p_from, p_to - 400) and p_to
     and coalesce(a.is_active, true)
   order by x.date desc, x.first_seen_at desc
   limit 5000;
end $$;
revoke all on function public.zoho_bank_lines_staff(date, date) from public, anon;
grant execute on function public.zoho_bank_lines_staff(date, date) to authenticated;

create or replace function public.zoho_bank_feed_seen() returns void
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not (public.is_admin() or public.can('fin.bank.view')) or not public.zoho_bank_feed_tenant_on(v_t) then return; end if;
  insert into public.zoho_bank_feed_state (tenant_id, last_viewed_at) values (v_t, now())
  on conflict (tenant_id) do update set last_viewed_at = now()
   where zoho_bank_feed_state.last_viewed_at is null or zoho_bank_feed_state.last_viewed_at < now() - interval '30 seconds';
end $$;
revoke all on function public.zoho_bank_feed_seen() from public, anon;
grant execute on function public.zoho_bank_feed_seen() to authenticated;

create or replace function public.zoho_bank_feed_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); s public.zoho_bank_feed_state; v_last timestamptz; v_running boolean;
begin
  if not (public.is_admin() or public.can('fin.bank.view')) then raise exception 'Only an Admin can see the bank feed.'; end if;
  select * into s from public.zoho_bank_feed_state where tenant_id = v_t;
  select max(started_at) into v_last from public.zoho_bank_feed_runs where tenant_id = v_t;
  select exists (select 1 from public.zoho_bank_feed_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') into v_running;
  return jsonb_build_object(
    'set_up', public.zoho_bank_feed_tenant_on(v_t),
    'enabled', public.zoho_bank_cfg('enabled', 'off') = 'on',
    'connected', exists (select 1 from public.zoho_connections where tenant_id = v_t and connected),
    'busy_minutes', public.zoho_bank_cfg('busy_minutes', '1')::int,
    'idle_minutes', public.zoho_bank_cfg('idle_minutes', '10')::int,
    'daily_call_cap', public.zoho_bank_cfg('daily_call_cap', '1000')::int,
    'calls_today', public.zoho_bank_calls_today(v_t),
    'last_ok_at', s.last_ok_at, 'last_run_at', v_last, 'running', v_running,
    'last_error', s.last_error, 'last_error_at', s.last_error_at, 'fail_count', coalesce(s.fail_count, 0));
end $$;
revoke all on function public.zoho_bank_feed_status() from public, anon;
grant execute on function public.zoho_bank_feed_status() to authenticated;
