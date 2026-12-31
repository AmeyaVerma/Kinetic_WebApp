-- A second run stops here and changes nothing; 3923_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3923 and signature = '(done)') then raise exception '3923 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3923 (Siddharth, 31 Dec 2026, "make fedrex finance like this too"): what Fedrex's Finance needs to be like the RKS one.
-- 1. Office expenses (3580) and no-dues certificates (1550) open for Fedrex too, each with its own tick. Until an Admin ticks someone, only Admins have them. RKS and Kinetic: the same answers as before.
-- 2. The profit cards for a CFS (cfs_profit_cards) and the tax rate an Admin types (the table of 4070). Admin only.
-- 3. Form 16A from Fedrex's customers, by quarter, as RKS has it (1520).
-- Nothing that is there is changed. Undo: 3923_undo.sql.

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('cfs.office.view', 'fedrex', 'Billing', 'Office expenses: monthly bills, TDS to deposit and yearly renewals: see (money)', 'view', 'cfs.finance.view', 2079),
  ('cfs.office.use', 'fedrex', 'Billing', 'Office expenses: add, change, upload the bill, remove, renew (money)', 'use', 'cfs.office.view', 2080),
  ('cfs.nodues.view', 'fedrex', 'Billing', 'No-dues certificates: see', 'view', 'cfs.finance.view', 2081),
  ('cfs.nodues.use', 'fedrex', 'Billing', 'No-dues certificates: mark asked or received, upload the certificate', 'use', 'cfs.nodues.view', 2082);

/* the customers and vendors of a Fedrex year, for the no-dues list: a tax invoice, or a bill that was not turned down. A customer who is also a vendor is one line. Another company gets no row. */
create function public._cfs_no_dues_src(p_tenant uuid, p_fy text) returns table (k text, pid uuid, nm text, inv int, bill int) language sql stable security definer set search_path to 'public' as $f$
  with b as (select public.no_dues_fy_start(p_fy) d0, (public.no_dues_fy_start(p_fy) + interval '1 year')::date d1),
  cu as (select c.id, coalesce(m.id, c.id) root, coalesce(m.name, c.name) nm from public.cfs_customers c left join public.cfs_customers m on m.id = c.merged_into where c.tenant_id = p_tenant),
  ve as (select c.id, coalesce(m.id, c.id) root, coalesce(m.name, c.name) nm from public.cfs_vendors c left join public.cfs_vendors m on m.id = c.merged_into where c.tenant_id = p_tenant),
  nk as (select public._no_dues_name_key(cu.nm) n, min(cu.root::text) root from cu group by 1)
  select coalesce('party:' || cu.root, 'party:' || nk.root, 'name:' || public._no_dues_name_key(i.customer_name)), null::uuid, coalesce(cu.nm, i.customer_name), 1, 0
    from public.cfs_invoices i cross join b left join cu on cu.id = i.customer_id left join nk on cu.id is null and nk.n = public._no_dues_name_key(i.customer_name)
   where i.tenant_id = p_tenant and i.status = 'issued' and i.deleted_at is null and i.invoice_date >= b.d0 and i.invoice_date < b.d1 and (cu.id is not null or public._no_dues_name_key(i.customer_name) is not null)
  union all
  select coalesce('party:' || nk.root, 'vendor:' || ve.root, 'name:' || public._no_dues_name_key(x.vendor_name)), null::uuid, coalesce(ve.nm, x.vendor_name), 0, 1
    from public.cfs_bills x cross join b left join ve on ve.id = x.vendor_id left join nk on nk.n = public._no_dues_name_key(coalesce(ve.nm, x.vendor_name))
   where x.tenant_id = p_tenant and x.status is distinct from 'rejected' and x.bill_date >= b.d0 and x.bill_date < b.d1 and (ve.id is not null or public._no_dues_name_key(x.vendor_name) is not null) $f$;
revoke all on function public._cfs_no_dues_src(uuid, text) from public, anon, authenticated;

/* the shared functions: one piece of each is replaced, the rest stays as it is. The body before is kept for the undo; a function that is not as expected stops the whole file. */
do $$ declare r record; d text;
begin
  for r in select * from (values
    ('public.office_can_see()', 'coalesce(public._rks_pay_rules(public.auth_tenant_id()), false) and (public.is_admin() or public.can(''fin.office.view''))',
       '(coalesce(public._rks_pay_rules(public.auth_tenant_id()), false) and (public.is_admin() or public.can(''fin.office.view'')) or coalesce(public.is_fedrex_tenant(public.auth_tenant_id()), false) and (public.is_admin() or public.can(''cfs.office.view'')))'),
    ('public.office_can_use()', '(public.is_admin() or public.can(''fin.office.use''))',
       '(public.is_admin() or public.can(''fin.office.use'') or public.is_fedrex_tenant(public.auth_tenant_id()) and public.can(''cfs.office.use''))'),
    ('public.office_renewal_reminders()', 'and public._rks_pay_rules(x.tenant_id)', 'and (public._rks_pay_rules(x.tenant_id) or public.is_fedrex_tenant(x.tenant_id))'),
    ('public.office_renewal_reminders()', 'g.key = ''fin.office.view''', 'g.key in (''fin.office.view'', ''cfs.office.view'')'),
    ('public.office_renewal_reminders()', '''/finance/office-expenses#renewals''', 'case when public.is_fedrex_tenant(r.tenant_id) then ''/cfs'' else '''' end || ''/finance/office-expenses#renewals'''),
    ('public.no_dues_can_see()', 'public.can(''fin.no_dues.view'')', 'public.can(''fin.no_dues.view'') or public.is_fedrex_tenant(public.auth_tenant_id()) and public.can(''cfs.nodues.view'')'),
    ('public.no_dues_can_use()', '(public.can(''fin.no_dues.view'') and public.can(''fin.no_dues.use''))',
       '(public.can(''fin.no_dues.view'') and public.can(''fin.no_dues.use'')) or (public.is_fedrex_tenant(public.auth_tenant_id()) and public.can(''cfs.nodues.view'') and public.can(''cfs.nodues.use''))'),
    ('public._no_dues_parties(uuid,text)', 'select * from sales union all select * from bills', 'select * from sales union all select * from bills union all select * from public._cfs_no_dues_src(p_tenant, p_fy)'),
    ('public._no_dues_fys(uuid)', 'union select c.fy_code from public.no_dues_certificates c', 'union select public.no_dues_fy_of(x.invoice_date) from public.cfs_invoices x where x.tenant_id = p_tenant and x.status = ''issued'' and x.deleted_at is null
    union select public.no_dues_fy_of(x.bill_date) from public.cfs_bills x where x.tenant_id = p_tenant and x.status is distinct from ''rejected''
    union select c.fy_code from public.no_dues_certificates c'),
    ('public.profit_tax_rate_set(integer,numeric)', 'not public._rks_pay_rules(v_t)', 'not (public._rks_pay_rules(v_t) or public.is_fedrex_tenant(v_t))')) v(sig, was, now_is)
  loop
    d := pg_get_functiondef(r.sig::regprocedure);
    if (length(d) - length(replace(d, r.was, ''))) / length(r.was) <> 1 then raise exception '3923: % is not as expected. Nothing was changed.', r.sig; end if;
    insert into public._functions_before (migration, signature, body) values (3923, r.sig, d) on conflict (migration, signature) do nothing; -- the first body kept is the one from before
    execute replace(d, r.was, r.now_is);
  end loop;
end $$;

/* The four cards for a CFS, in the shape of profit_cards (4070). A job order counts in the month of its first tax invoice (until then, of its making), with everything billed and bought for it.
   sell = tax invoices without GST, less credit and plus debit notes; buy = approved purchase bills without GST; freight = other billing (3922), which is our own cost. Only complete job orders are counted;
   what is missing is said. Invoices and bills on no job order are one line a month. Office expenses by the rules of 4070; Fedrex has no salary page, so salaries are typed there. */
create function public.cfs_profit_cards(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path to 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); m0 date := date_trunc('month', p_from)::date; m1 date := date_trunc('month', p_to)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_fy int; v_first date; v_out jsonb;
begin
  if auth.uid() is null or v_t is null or public.is_fedrex_tenant(v_t) is not true or public.is_admin() is not true then raise exception 'Profit is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if m0 is null or m1 is null or m1 < m0 or m1 > m0 + 366 then raise exception 'Choose a period of up to a year.' using errcode = 'invalid_parameter_value'; end if;
  v_fy := extract(year from m1)::int - case when extract(month from m1) < 4 then 1 else 0 end;
  select date_trunc('month', least((select min(i.invoice_date) from public.cfs_invoices i where i.tenant_id = v_t and i.status = 'issued' and i.deleted_at is null), (select min(b.bill_date) from public.cfs_bills b where b.tenant_id = v_t and b.status = 'approved'),
    (select min(o.month) from public.office_expense_bills o where o.tenant_id = v_t and o.removed_at is null)))::date into v_first;
  with j as materialized (select x.id, x.jo_no, x.customer_name, x.partner_code, x.bl_no, x.created_at from public.cfs_job_orders x where x.tenant_id = v_t and x.cancelled_at is null),
  inv as materialized (
    select i.id, j.id jo, i.invoice_date d, i.subtotal
             + coalesce((select sum(case n.kind when 'credit' then -1 else 1 end * coalesce(n.amount, 0)) from public.cfs_notes n where n.tenant_id = v_t and n.invoice_id = i.id and n.status = 'approved'), 0) v
      from public.cfs_invoices i left join j on j.id = i.job_order_id where i.tenant_id = v_t and i.status = 'issued' and i.deleted_at is null),
  bil as materialized (select b.id, j.id jo, b.bill_date d, coalesce(b.subtotal, 0) v from public.cfs_bills b left join j on j.id = b.job_order_id where b.tenant_id = v_t and b.status = 'approved'),
  oth as materialized (select o.id, j.id jo, o.spent_on d, o.amount v from public.cfs_other_billing o left join j on j.id = o.job_order_id where o.tenant_id = v_t and o.removed_at is null),
  s as (select jo, sum(v) v, min(d) d from inv where jo is not null group by 1), b as (select jo, sum(v) v from bil where jo is not null group by 1), o as (select jo, sum(v) v from oth where jo is not null group by 1),
  g as (
    select j.*, date_trunc('month', coalesce(s.d, (j.created_at at time zone 'Asia/Kolkata')::date))::date m, s.v sales, b.v bills, coalesce(o.v, 0) other, s.jo is not null or b.jo is not null or o.jo is not null billed,
      (select count(*) from public.cfs_containers c where c.job_order_id = j.id) n,
      array_remove(array[
        case when s.jo is null then 'tax invoice' when exists (select 1 from public.cfs_invoices i where i.tenant_id = v_t and i.job_order_id = j.id and i.status = 'draft' and i.deleted_at is null) then 'a proforma is not a tax invoice yet' end,
        case when exists (select 1 from public.cfs_bills x where x.tenant_id = v_t and x.job_order_id = j.id and x.status = 'entered') then 'a purchase bill waits for approval' when b.jo is null then 'purchase bill of the CFS' end], null) missing
      from j left join s on s.jo = j.id left join b on b.jo = j.id left join o on o.jo = j.id),
  p as (select g.*, cardinality(g.missing) = 0 complete from g where g.m between m0 and m1),
  loose as (select date_trunc('month', x.d)::date m, sum(x.sales) sales, sum(x.bills) bills from (
      select d, v sales, 0::numeric bills from inv where jo is null union all select d, 0, v from bil where jo is null union all select d, 0, v from oth where jo is null) x where date_trunc('month', x.d)::date between m0 and m1 group by 1),
  ex as (
    select x.month m, x.name, public._office_cost(x) inr, 'office' k from public.office_expense_bills x where x.tenant_id = v_t and x.removed_at is null and x.month between m0 and m1 and coalesce(public._office_cost(x), 0) <> 0
    union all select date_trunc('month', r.last_renewed)::date, r.name, round(r.amount / (1 + case when r.gst_claimable then coalesce(r.gst_pct, 0) else 0 end / 100), 2), 'renewal' from public.office_expense_renewals r
     where r.tenant_id = v_t and r.removed_at is null and r.amount > 0 and date_trunc('month', r.last_renewed)::date between m0 and m1)
  select jsonb_build_object('fx', true, 'from', m0, 'to', m1, 'today', v_today, 'usd', null, 'fy', v_fy,
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'ref', p.jo_no, 'nv', false, 'customer', coalesce(p.customer_name, ''), 'lane', concat_ws(' · ', p.partner_code, p.bl_no), 'n', p.n, 'm', to_char(p.m, 'YYYY-MM'),
        'sell', case when p.complete then round(p.sales, 2) end, 'buy', case when p.complete then round(p.bills, 2) end, 'terms', null, 'billed', p.billed, 'sales', round(coalesce(p.sales, 0), 2), 'bills', round(coalesce(p.bills, 0), 2),
        'freight', round(p.other, 2), 'gross', case when p.complete then round(p.sales - p.bills - p.other, 2) end, 'complete', p.complete, 'missing', to_jsonb(p.missing)) order by p.m desc, p.jo_no desc) from p), '[]'::jsonb),
    'loose', coalesce((select jsonb_agg(jsonb_build_object('name', 'Not on a job order', 'm', to_char(l.m, 'YYYY-MM'), 'sales', round(l.sales, 2), 'bills', round(l.bills, 2), 'gross', round(l.sales - l.bills, 2), 'complete', true, 'missing', '[]'::jsonb) order by l.m desc) from loose l), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(ex.m, 'YYYY-MM'), 'name', ex.name, 'inr', round(ex.inr, 2), 'k', ex.k) order by ex.m desc, ex.inr desc) from ex), '[]'::jsonb),
    'no_office', coalesce((select jsonb_agg(to_char(q.m, 'YYYY-MM') order by q.m) from (select x::date m from generate_series(greatest(m0, coalesce(v_first, m0)), least(m1, date_trunc('month', v_today)::date), interval '1 month') x) q where not exists (select 1 from ex where ex.m = q.m and ex.k = 'office')), '[]'::jsonb),
    'no_salary', '[]'::jsonb, 'one_paid', '[]'::jsonb, 'zoho_loose', jsonb_build_object('n', 0, 'inr', 0),
    'tax', (select jsonb_build_object('rate', r.rate, 'by', r.set_by_name, 'at', r.set_at) from public.profit_tax_rates r where r.tenant_id = v_t and r.fy = v_fy order by r.set_at desc limit 1))
  into v_out;
  return v_out;
end $f$;

/* Form 16A: one row for each customer and quarter in which TDS was cut from a payment to us; the day of the payment says the quarter. */
create table public.cfs_form16a (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), customer_id uuid not null references public.cfs_customers(id),
  fy_code text not null check (fy_code ~ '^[0-9]{4}$'), quarter int not null check (quarter between 1 and 4), cert_no text check (length(cert_no) <= 60), received_on date not null, file_path text, file_name text,
  saved_by uuid, saved_by_name text, saved_at timestamptz not null default now(), unique (tenant_id, customer_id, fy_code, quarter), check (cert_no is not null or file_path is not null));
alter table public.cfs_form16a enable row level security;
revoke all on public.cfs_form16a from public, anon, authenticated; -- read and written by the two functions below only
create trigger cfs_form16a_audit after insert or update or delete on public.cfs_form16a for each row execute function public.audit_row_change();

create function public.cfs_form16a_list() returns table (party_id uuid, party_name text, fy_code text, quarter int, tds_inr numeric, receipts int, due_on date, status text, cert_no text, received_on date, file_path text, file_name text, saved_by_name text, saved_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if t is null or public.cfs_ok(t, 'cfs.invoices.view') is not true then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query
  with q as (
    select coalesce(c.merged_into, i.customer_id) cid, public.no_dues_fy_of(r.received_on) fy, case extract(quarter from r.received_on)::int when 1 then 4 else extract(quarter from r.received_on)::int - 1 end qr, sum(r.tds_amount) tds, count(*)::int n
      from public.cfs_receipts r join public.cfs_invoices i on i.id = r.invoice_id join public.cfs_customers c on c.id = i.customer_id
     where r.tenant_id = t and r.voided_at is null and r.tds_amount > 0 and i.status <> 'cancelled' and i.deleted_at is null group by 1, 2, 3),
  d as (select q.*, make_date(2000 + left(q.fy, 2)::int + case when q.qr >= 3 then 1 else 0 end, case q.qr when 1 then 8 when 2 then 11 when 3 then 2 else 6 end, 15) due from q)
  select d.cid, c.name, d.fy, d.qr, round(d.tds, 2), d.n, d.due, case when f.id is not null then 'Received' when d.due < td then 'Missing' else 'Not due yet' end, f.cert_no, f.received_on, f.file_path, f.file_name, f.saved_by_name, f.saved_at
    from d join public.cfs_customers c on c.id = d.cid left join public.cfs_form16a f on f.tenant_id = t and f.customer_id = d.cid and f.fy_code = d.fy and f.quarter = d.qr
   order by d.fy desc, d.qr desc, lower(c.name);
end $f$;

create function public.cfs_form16a_save(p_party uuid, p_fy text, p_quarter int, p_cert text, p_on date, p_path text, p_name text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare t uuid := public.auth_tenant_id(); td date := (now() at time zone 'Asia/Kolkata')::date; me text; v_cert text := nullif(btrim(p_cert), '');
begin
  if t is null or public.cfs_ok(t, 'cfs.invoices.use') is not true then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.cfs_form16a_list() l where l.party_id = p_party and l.fy_code = p_fy and l.quarter = p_quarter) then raise exception 'This customer cut no TDS in that quarter.'; end if;
  if p_on is null or p_on > td or p_on < date '2020-01-01' then raise exception 'Check the date it was received.'; end if;
  if p_path is not null and (p_path not like t::text || '/receipts/form16a/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'cfs-files' and o.name = p_path)) then raise exception 'That file has not been uploaded.'; end if;
  if v_cert is null and p_path is null and not exists (select 1 from public.cfs_form16a f where f.tenant_id = t and f.customer_id = p_party and f.fy_code = p_fy and f.quarter = p_quarter and f.file_path is not null) then
    raise exception 'Upload the Form 16A or enter its certificate number.'; end if;
  select name into me from public.profiles where id = auth.uid();
  insert into public.cfs_form16a as f (tenant_id, customer_id, fy_code, quarter, cert_no, received_on, file_path, file_name, saved_by, saved_by_name) values (t, p_party, p_fy, p_quarter, v_cert, p_on, p_path, left(p_name, 200), auth.uid(), me)
  on conflict (tenant_id, customer_id, fy_code, quarter) do update set cert_no = excluded.cert_no, received_on = excluded.received_on, file_path = coalesce(excluded.file_path, f.file_path), file_name = case when excluded.file_path is null then f.file_name else excluded.file_name end,
    saved_by = excluded.saved_by, saved_by_name = excluded.saved_by_name, saved_at = now();
end $f$;

revoke all on function public.cfs_profit_cards(date, date), public.cfs_form16a_list(), public.cfs_form16a_save(uuid, text, int, text, date, text, text) from public, anon, authenticated;
grant execute on function public.cfs_profit_cards(date, date), public.cfs_form16a_list(), public.cfs_form16a_save(uuid, text, int, text, date, text, text) to authenticated;

insert into public._functions_before (migration, signature, body) values (3923, '(done)', 'select 1');
notify pgrst, 'reload schema';
