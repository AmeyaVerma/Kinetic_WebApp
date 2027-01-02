-- 0295 Z4 Money control (database side). Everything is READ from Zoho; the ERP writes nothing there.
--  * Check: the edge function reads each ERP invoice that is in Zoho (and the open receivables) and hands the rows to zoho_ingest_check / zoho_ingest_receivables (service role only).
--    The check compares amount, status and existence, keeps the last run's differences, and tells Admins and everybody holding acc.zoho.use when something differs.
--  * Payment suggestions: Zoho shows a payment the ERP has not recorded -> "Zoho shows INR x received on <date>. Confirm?". Confirming records a normal ERP receipt (record_receipt, same rules).
--  * Collections list and ageing: from Zoho's open invoices, per Zoho customer, linked to the ERP customer through the Z2 link.
--  * Overdue warning on a new booking: a yes/no and a count, no money figures, and only for a customer whose terms are set (credit days), because payment terms are on hold.
--  * Nightly check: a cron job asks the edge function to run it (does nothing until a company is connected).
begin;

create table if not exists public.zoho_receivables (
  tenant_id uuid not null references public.tenants(id),
  zoho_invoice_id text not null,
  zoho_contact_id text, contact_name text, invoice_no text, invoice_date date, due_date date,
  total numeric, balance numeric, currency text, status text,
  fetched_at timestamptz not null default now(),
  primary key (tenant_id, zoho_invoice_id)
);
create table if not exists public.zoho_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  ran_at timestamptz not null default now(), ran_by text, source text not null default 'nightly',
  invoices_checked int not null default 0, mismatches int not null default 0
);
create table if not exists public.zoho_check_items (
  id uuid primary key default gen_random_uuid(),
  check_id uuid not null references public.zoho_checks(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid, invoice_no text, kind text not null, erp_value text, zoho_value text
);
create table if not exists public.zoho_payment_suggestions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  zoho_payment_id text not null, amount numeric not null, paid_on date, reference text,
  status text not null default 'Pending' check (status in ('Pending','Confirmed','Dismissed')),
  created_at timestamptz not null default now(), decided_by text, decided_at timestamptz, receipt_id uuid,
  unique (tenant_id, invoice_id, zoho_payment_id)
);
alter table public.zoho_receivables enable row level security;
alter table public.zoho_checks enable row level security;
alter table public.zoho_check_items enable row level security;
alter table public.zoho_payment_suggestions enable row level security;
create policy read_zoho_receivables on public.zoho_receivables for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));
create policy read_zoho_checks on public.zoho_checks for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));
create policy read_zoho_check_items on public.zoho_check_items for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));
create policy read_zoho_payment_suggestions on public.zoho_payment_suggestions for select to authenticated using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance'))));

-- ===== ingest (service role only) =====
create or replace function public.zoho_ingest_receivables(p_tenant uuid, p_rows jsonb) returns integer
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; n int := 0;
begin
  delete from public.zoho_receivables where tenant_id = p_tenant;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    insert into public.zoho_receivables (tenant_id, zoho_invoice_id, zoho_contact_id, contact_name, invoice_no, invoice_date, due_date, total, balance, currency, status)
    values (p_tenant, r ->> 'invoice_id', r ->> 'contact_id', r ->> 'contact_name', r ->> 'number', nullif(r ->> 'date', '')::date, nullif(r ->> 'due_date', '')::date, nullif(r ->> 'total', '')::numeric, nullif(r ->> 'balance', '')::numeric, r ->> 'currency', r ->> 'status')
    on conflict (tenant_id, zoho_invoice_id) do nothing;
    n := n + 1;
  end loop;
  return n;
end $function$;

create or replace function public.zoho_ingest_check(p_tenant uuid, p_rows jsonb, p_source text default 'nightly', p_by text default null) returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare r jsonb; i public.invoices%rowtype; v_chk uuid := gen_random_uuid(); n int := 0; bad int := 0; v_erp numeric; v_z numeric; v_zs text; v_sug int := 0; p jsonb; v_user record; v_zpaid numeric; v_settled numeric;
begin
  insert into public.zoho_checks (id, tenant_id, ran_by, source) values (v_chk, p_tenant, p_by, coalesce(p_source, 'nightly'));
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    select * into i from public.invoices where id = (r ->> 'invoice_id')::uuid and tenant_id = p_tenant;
    if not found then continue; end if;
    n := n + 1;
    if not coalesce((r ->> 'found')::boolean, true) then
      insert into public.zoho_check_items (check_id, tenant_id, invoice_id, invoice_no, kind, erp_value, zoho_value) values (v_chk, p_tenant, i.id, i.invoice_no, 'Not found in Zoho', i.zoho_invoice_number, null);
      bad := bad + 1; continue;
    end if;
    v_z := nullif(r ->> 'total', '')::numeric;
    v_erp := coalesce(i.total_inr, i.grand_total);
    if v_z is not null and v_erp is not null and abs(v_z - v_erp) > 1 then
      insert into public.zoho_check_items (check_id, tenant_id, invoice_id, invoice_no, kind, erp_value, zoho_value) values (v_chk, p_tenant, i.id, i.invoice_no, 'Amount differs', to_char(v_erp, 'FM999999990.00'), to_char(v_z, 'FM999999990.00'));
      bad := bad + 1;
    end if;
    v_zs := lower(coalesce(r ->> 'status', ''));
    if i.status = 'Paid' and v_zs not in ('paid', 'void') then
      insert into public.zoho_check_items (check_id, tenant_id, invoice_id, invoice_no, kind, erp_value, zoho_value) values (v_chk, p_tenant, i.id, i.invoice_no, 'Paid in the ERP, not in Zoho', i.status, r ->> 'status');
      bad := bad + 1;
    elsif v_zs = 'void' and coalesce(i.zoho_status, '') <> 'Void' then
      insert into public.zoho_check_items (check_id, tenant_id, invoice_id, invoice_no, kind, erp_value, zoho_value) values (v_chk, p_tenant, i.id, i.invoice_no, 'Void in Zoho', i.zoho_status, r ->> 'status');
      bad := bad + 1;
    end if;
    -- payments Zoho shows that the ERP has not recorded become suggestions (INR invoices only: the receipt is in the invoice's own currency)
    if coalesce(i.currency, 'INR') = 'INR' and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') then
      select coalesce(sum((x ->> 'amount')::numeric), 0) into v_zpaid from jsonb_array_elements(coalesce(r -> 'payments', '[]'::jsonb)) x;
      v_settled := public._invoice_settled(i.id);
      if v_zpaid > v_settled + 0.005 then
        for p in select * from jsonb_array_elements(coalesce(r -> 'payments', '[]'::jsonb)) loop
          if not exists (select 1 from public.invoice_receipts rc where rc.invoice_id = i.id and rc.voided_at is null and abs(rc.amount - (p ->> 'amount')::numeric) < 0.01) then
            insert into public.zoho_payment_suggestions (tenant_id, invoice_id, zoho_payment_id, amount, paid_on, reference)
            values (p_tenant, i.id, p ->> 'payment_id', (p ->> 'amount')::numeric, nullif(p ->> 'date', '')::date, nullif(trim(p ->> 'reference'), ''))
            on conflict (tenant_id, invoice_id, zoho_payment_id) do nothing;
            if found then v_sug := v_sug + 1; end if;
          end if;
        end loop;
      end if;
    end if;
  end loop;
  update public.zoho_checks set invoices_checked = n, mismatches = bad where id = v_chk;
  -- keep only the last run's differences (one run kept for the card; older runs stay as counts)
  delete from public.zoho_check_items where tenant_id = p_tenant and check_id <> v_chk;
  if bad > 0 then
    for v_user in select distinct m.user_id from public.memberships m
                   where m.tenant_id = p_tenant and (m.role = 'admin' or exists (select 1 from public.access_grants g where g.tenant_id = p_tenant and g.user_id = m.user_id and g.key = 'acc.zoho.use')) loop
      perform public.notify_user(p_tenant, v_user.user_id, 'zoho_mismatch', 'Zoho and the ERP differ', bad || ' invoice(s) do not match Zoho. Open the Zoho check on the Home page.', '/');
    end loop;
  end if;
  return jsonb_build_object('checked', n, 'mismatches', bad, 'new_payment_suggestions', v_sug);
end $function$;
revoke all on function public.zoho_ingest_receivables(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.zoho_ingest_check(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.zoho_ingest_receivables(uuid, jsonb) to service_role;
grant execute on function public.zoho_ingest_check(uuid, jsonb, text, text) to service_role;

-- ===== reads and actions =====
create or replace function public.zoho_check_summary() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare c public.zoho_checks%rowtype;
begin
  if not public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into c from public.zoho_checks where tenant_id = public.auth_tenant_id() order by ran_at desc limit 1;
  if not found then return jsonb_build_object('ran', false); end if;
  return jsonb_build_object('ran', true, 'ran_at', c.ran_at, 'source', c.source, 'checked', c.invoices_checked, 'mismatches', c.mismatches,
    'items', coalesce((select jsonb_agg(jsonb_build_object('invoice_id', x.invoice_id, 'invoice_no', x.invoice_no, 'kind', x.kind, 'erp', x.erp_value, 'zoho', x.zoho_value) order by x.invoice_no) from public.zoho_check_items x where x.check_id = c.id), '[]'::jsonb),
    'pending_payments', (select count(*) from public.zoho_payment_suggestions s where s.tenant_id = c.tenant_id and s.status = 'Pending'));
end $function$;

create or replace function public.zoho_payment_suggestions_for(p_invoice uuid) returns table (id uuid, amount numeric, paid_on date, reference text)
language plpgsql stable security definer set search_path to 'public' as $function$
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then return; end if;
  return query select s.id, s.amount, s.paid_on, s.reference from public.zoho_payment_suggestions s where s.invoice_id = p_invoice and s.tenant_id = public.auth_tenant_id() and s.status = 'Pending' order by s.paid_on;
end $function$;

create or replace function public.confirm_zoho_payment(p_suggestion uuid, p_reference text default null, p_mode text default 'Bank transfer') returns jsonb
language plpgsql security definer set search_path to 'public' as $function$
declare s public.zoho_payment_suggestions%rowtype; v_res jsonb; v_me text; v_ref text;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can confirm a payment.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.zoho_payment_suggestions where id = p_suggestion and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'That suggestion does not exist.' using errcode = 'no_data_found'; end if;
  if s.status <> 'Pending' then raise exception 'That suggestion has already been decided.' using errcode = 'restrict_violation'; end if;
  v_ref := coalesce(nullif(trim(p_reference), ''), s.reference);
  if s.paid_on is null then raise exception 'Zoho gave no payment date.' using errcode = 'restrict_violation'; end if;
  -- the ordinary receipt rules apply (date, balance, reference), exactly as if the person had typed it
  v_res := public.record_receipt(s.invoice_id, s.paid_on, s.amount, coalesce(p_mode, 'Bank transfer'), v_ref, 0, null, null, null, 'From the payment Zoho shows');
  select name into v_me from public.profiles where id = auth.uid();
  update public.zoho_payment_suggestions set status = 'Confirmed', decided_by = coalesce(v_me, 'Finance'), decided_at = now(), receipt_id = (v_res ->> 'receipt')::uuid where id = s.id;
  return v_res;
end $function$;

create or replace function public.dismiss_zoho_payment(p_suggestion uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare v_me text;
begin
  if not public.acc_gate('acc.zoho.use', public.auth_role() in ('admin', 'finance')) then raise exception 'Only Finance or an Admin can dismiss a suggestion.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.zoho_payment_suggestions set status = 'Dismissed', decided_by = coalesce(v_me, 'Finance'), decided_at = now() where id = p_suggestion and tenant_id = public.auth_tenant_id() and status = 'Pending';
  if not found then raise exception 'Nothing to dismiss.' using errcode = 'no_data_found'; end if;
end $function$;

create or replace function public.zoho_collections() returns table (zoho_contact_id text, customer text, party_id uuid, open_invoices int, outstanding numeric, overdue numeric, oldest_due date, b0 numeric, b1_30 numeric, b31_60 numeric, b61_90 numeric, b90 numeric)
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.acc_gate('acc.zoho.view', public.auth_role() in ('admin', 'finance')) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return query
    select r.zoho_contact_id, coalesce(max(pa.display_name), max(pa.legal_name), max(r.contact_name)), (array_agg(l.party_id))[1], count(*)::int,
           sum(coalesce(r.balance, 0)), sum(case when r.due_date < v_today then coalesce(r.balance, 0) else 0 end), min(r.due_date) filter (where r.due_date < v_today),
           sum(case when r.due_date is null or r.due_date >= v_today then coalesce(r.balance, 0) else 0 end),
           sum(case when r.due_date < v_today and v_today - r.due_date <= 30 then coalesce(r.balance, 0) else 0 end),
           sum(case when v_today - r.due_date between 31 and 60 then coalesce(r.balance, 0) else 0 end),
           sum(case when v_today - r.due_date between 61 and 90 then coalesce(r.balance, 0) else 0 end),
           sum(case when v_today - r.due_date > 90 then coalesce(r.balance, 0) else 0 end)
      from public.zoho_receivables r
      left join public.party_zoho_links l on l.tenant_id = r.tenant_id and l.zoho_contact_id = r.zoho_contact_id
      left join public.parties pa on pa.id = l.party_id
     where r.tenant_id = v_t and coalesce(r.balance, 0) > 0 and lower(coalesce(r.status, '')) not in ('draft', 'void')
     group by r.zoho_contact_id order by 5 desc;
end $function$;

create or replace function public.customer_overdue_flag(p_party uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_days int; v_n int;
begin
  if not public.is_staff() or v_t is null then return jsonb_build_object('overdue', false); end if;
  select credit_limit_days into v_days from public.parties where id = p_party and tenant_id = v_t;
  if v_days is null then return jsonb_build_object('overdue', false, 'reason', 'terms not set'); end if;
  select count(*) into v_n from public.zoho_receivables r join public.party_zoho_links l on l.tenant_id = r.tenant_id and l.zoho_contact_id = r.zoho_contact_id
   where r.tenant_id = v_t and l.party_id = p_party and coalesce(r.balance, 0) > 0 and r.due_date < v_today and lower(coalesce(r.status, '')) not in ('draft', 'void');
  return jsonb_build_object('overdue', v_n > 0, 'invoices', v_n);   -- no money figures, ever
end $function$;

revoke all on function public.zoho_check_summary() from public, anon;
revoke all on function public.zoho_payment_suggestions_for(uuid) from public, anon;
revoke all on function public.confirm_zoho_payment(uuid, text, text) from public, anon;
revoke all on function public.dismiss_zoho_payment(uuid) from public, anon;
revoke all on function public.zoho_collections() from public, anon;
revoke all on function public.customer_overdue_flag(uuid) from public, anon;
grant execute on function public.zoho_check_summary() to authenticated;
grant execute on function public.zoho_payment_suggestions_for(uuid) to authenticated;
grant execute on function public.confirm_zoho_payment(uuid, text, text) to authenticated;
grant execute on function public.dismiss_zoho_payment(uuid) to authenticated;
grant execute on function public.zoho_collections() to authenticated;
grant execute on function public.customer_overdue_flag(uuid) to authenticated;

-- ===== nightly check: asks the edge function; does nothing until a company is connected and pg_net is set up =====
create or replace function public.zoho_nightly_check() returns integer
language plpgsql security definer set search_path to 'public' as $fn$
declare n integer := 0; v_key text; v_url text;
begin
  select count(*) into n from public.zoho_connections c where c.connected;
  if n = 0 or to_regnamespace('net') is null then return n; end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'zoho_cron_key' limit 1;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'zoho_function_url' limit 1;
  if v_key is null or v_url is null then return n; end if;
  perform net.http_post(url := v_url, headers := jsonb_build_object('Authorization', 'Bearer ' || v_key, 'Content-Type', 'application/json'), body := jsonb_build_object('action', 'money_check', 'source', 'nightly'));
  return n;
end $fn$;
revoke all on function public.zoho_nightly_check() from public, anon, authenticated;
select cron.unschedule('zoho-nightly-check') where exists (select 1 from cron.job where jobname = 'zoho-nightly-check');
select cron.schedule('zoho-nightly-check', '30 19 * * *', 'select public.zoho_nightly_check()');   -- 01:00 IST

commit;
