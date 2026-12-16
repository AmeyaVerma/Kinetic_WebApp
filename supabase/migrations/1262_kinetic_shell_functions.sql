-- 1262 (KR1 shell SQL, 16 Dec). RKS behaviour unchanged in every function.
--   expire_outbox_queue      : Admin of RKS or Kinetic may expire the outbox queue (was RKS only; KR0 S29).
--   submit_purchase_invoice  : Kinetic gets its own purchase invoice series kl_pi, numbered KLPI<FY><6 digits> (PM answer 7).
--                              Before this, every company drew from the RKS counter rks_pi. RKS keeps rks_pi and PI<FY>.
--                              Kinetic has no purchase invoices yet (0 rows), so no number moves. The no-approval rule stays RKS only (KR3).
--   clear_test_data, reset_counters : Kinetic gets its own go-live tools (PM answer 8). A Kinetic Admin with Kinetic open runs them
--                              on Kinetic rows only (v_ten = open company) and types KL. RKS keeps the RKS Admin guard and code RKS.

-- Which company's go-live tools may run here, and the code to type. RKS: exactly as before (_require_rks_admin, code RKS).
-- Kinetic (PM answer 8, Kinetic only): an Admin of Kinetic with Kinetic open, code KL. Fedrex and everyone else: refused as before.
create or replace function public._test_tool_company_code()
 returns text
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is not null and public.fin_kind(v_ten) = 'kinetic' then
    if not public.is_company_admin(v_ten) then raise exception 'Only a Kinetic Admin can do this.' using errcode = 'insufficient_privilege'; end if;
    return 'KL';
  end if;
  perform public._require_rks_admin();
  return 'RKS';
end $function$;
revoke all on function public._test_tool_company_code() from public, anon;

CREATE OR REPLACE FUNCTION public.clear_test_data(p_reason text, p_code text, p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_me text; r record; v_found int; v_depth int := 0; v_counts jsonb := '{}'::jsonb; t text; v_n bigint; g public.go_live_settings%rowtype; v_code text;
begin
  v_code := public._test_tool_company_code(); -- 1262: RKS as before; Kinetic Admin with code KL
  if not coalesce(p_dry_run, true) then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
    if upper(trim(coalesce(p_code, ''))) <> v_code then raise exception 'Type the company code (%) to confirm.', v_code using errcode = 'restrict_violation'; end if;
    select * into g from public.go_live_settings where tenant_id = v_ten;
    if g.test_cleared_at is not null then raise exception 'Test data was already cleared on %. This runs once.', to_char(g.test_cleared_at, 'DD Mon YYYY') using errcode = 'restrict_violation'; end if;
  end if;
  create temp table if not exists _ct (tbl text not null, row_id tid not null, depth int not null) on commit drop;
  delete from _ct where depth >= 0;
  insert into _ct select 'bookings', ctid, 0 from public.bookings where tenant_id = v_ten and is_test;
  insert into _ct select 'ff_shipments', ctid, 0 from public.ff_shipments where tenant_id = v_ten and is_test;
  insert into _ct select 'invoices', ctid, 0 from public.invoices where tenant_id = v_ten and is_test;
  insert into _ct select 'agents', ctid, 0 from public.agents where tenant_id = v_ten and is_test;
  insert into _ct select 'portal_accounts', ctid, 0 from public.portal_accounts where tenant_id = v_ten and is_test;
  insert into _ct select 'parties', ctid, 0 from public.parties where tenant_id = v_ten and is_test and merged_into is null;
  loop
    v_found := 0; v_depth := v_depth + 1;
    exit when v_depth > 12;
    for r in
      select ch.relname as child, pa.relname as parent, ca.attname as ccol, pak.attname as pcol
        from pg_constraint c
        join pg_class ch on ch.oid = c.conrelid join pg_namespace cn on cn.oid = ch.relnamespace and cn.nspname = 'public'
        join pg_class pa on pa.oid = c.confrelid join pg_namespace pn on pn.oid = pa.relnamespace and pn.nspname = 'public'
        join pg_attribute ca on ca.attrelid = c.conrelid and ca.attnum = c.conkey[1]
        join pg_attribute pak on pak.attrelid = c.confrelid and pak.attnum = c.confkey[1]
       where c.contype = 'f' and array_length(c.conkey, 1) = 1 and pa.relname in (select distinct tbl from _ct) and ch.relname <> pa.relname
    loop
      execute format('insert into _ct select %L, c.ctid, %s from public.%I c join public.%I p on c.%I = p.%I where p.ctid in (select row_id from _ct where tbl = %L) and not exists (select 1 from _ct x where x.tbl = %L and x.row_id = c.ctid)',
        r.child, v_depth, r.child, r.parent, r.ccol, r.pcol, r.parent, r.child);
      get diagnostics v_n = row_count; v_found := v_found + v_n;
    end loop;
    exit when v_found = 0;
  end loop;
  for r in select tbl, count(*) n from _ct group by tbl order by tbl loop v_counts := v_counts || jsonb_build_object(r.tbl, r.n); end loop;
  if coalesce(p_dry_run, true) then return jsonb_build_object('dry_run', true, 'archive_schema', 'test_archive', 'would_remove', v_counts); end if;

  create schema if not exists test_archive;
  for r in select tbl, max(depth) d from _ct group by tbl order by max(depth) desc loop
    execute format('create table if not exists test_archive.%I (like public.%I)', r.tbl, r.tbl);
    execute format('insert into test_archive.%I select * from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl, r.tbl);
  end loop;
  for r in select tbl, max(depth) d from _ct group by tbl order by max(depth) desc loop
    perform set_config('app.go_live_clear', '1', true);
    execute format('delete from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl);
  end loop;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.go_live_settings (tenant_id, test_cleared_at, test_cleared_by, test_cleared_reason) values (v_ten, now(), coalesce(v_me, 'Admin'), trim(p_reason))
    on conflict (tenant_id) do update set test_cleared_at = now(), test_cleared_by = coalesce(v_me, 'Admin'), test_cleared_reason = trim(p_reason);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
    values (v_ten, 'clear_test_data', null, 'DELETE', auth.uid(), 'admin', jsonb_build_object('reason', trim(p_reason), 'archived_to', 'test_archive', 'counts', v_counts));
  return jsonb_build_object('dry_run', false, 'archived_to', 'test_archive', 'removed', v_counts);
end $function$
;

CREATE OR REPLACE FUNCTION public.expire_outbox_queue()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare n integer;
begin
  if not (public.is_admin() and public.ff_rules_tenant(public.auth_tenant_id())) -- 1262: RKS and Kinetic
    then raise exception 'Only an Admin can expire the queue.' using errcode = 'insufficient_privilege'; end if;
  update public.notification_outbox set status = 'Expired', last_error = coalesce(last_error || ' · ', '') || 'Expired: not sent in time.'
   where tenant_id = public.auth_tenant_id() and status = 'Queued' and expires_at < now();
  get diagnostics n = row_count;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.reset_counters(p_reason text, p_code text, p_dry_run boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_me text; g public.go_live_settings%rowtype; v_fy text := public.fy_code(); v_real jsonb; v_seq jsonb; v_code text;
begin
  v_code := public._test_tool_company_code(); -- 1262: RKS as before; Kinetic Admin with code KL
  v_real := jsonb_build_object(
    'invoices', (select count(*) from public.invoices where tenant_id = v_ten and not is_test and deleted_at is null),
    'bookings', (select count(*) from public.bookings where tenant_id = v_ten and not is_test),
    'shipments', (select count(*) from public.ff_shipments where tenant_id = v_ten and not is_test and deleted_at is null));
  select coalesce(jsonb_object_agg(series, last_value), '{}'::jsonb) into v_seq from public.document_sequences where tenant_id = v_ten and fy_code = v_fy;
  if (v_real ->> 'invoices')::int + (v_real ->> 'bookings')::int + (v_real ->> 'shipments')::int > 0 then
    if coalesce(p_dry_run, true) then return jsonb_build_object('dry_run', true, 'refused', true, 'why', 'Real (non-test) documents already use the series.', 'real_documents', v_real, 'current_counters', v_seq); end if;
    raise exception 'Counters cannot be reset: real documents already exist (%).', v_real::text using errcode = 'restrict_violation';
  end if;
  if coalesce(p_dry_run, true) then return jsonb_build_object('dry_run', true, 'refused', false, 'financial_year', v_fy, 'would_reset_to_start_at_1', v_seq); end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if upper(trim(coalesce(p_code, ''))) <> v_code then raise exception 'Type the company code (%) to confirm.', v_code using errcode = 'restrict_violation'; end if;
  select * into g from public.go_live_settings where tenant_id = v_ten;
  if g.counters_reset_at is not null then raise exception 'Counters were already reset on %. This runs once.', to_char(g.counters_reset_at, 'DD Mon YYYY') using errcode = 'restrict_violation'; end if;
  update public.document_sequences set last_value = 0 where tenant_id = v_ten and fy_code = v_fy;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.go_live_settings (tenant_id, counters_reset_at, counters_reset_by, counters_reset_reason) values (v_ten, now(), coalesce(v_me, 'Admin'), trim(p_reason))
    on conflict (tenant_id) do update set counters_reset_at = now(), counters_reset_by = coalesce(v_me, 'Admin'), counters_reset_reason = trim(p_reason);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
    values (v_ten, 'reset_counters', null, 'UPDATE', auth.uid(), 'admin', jsonb_build_object('reason', trim(p_reason), 'financial_year', v_fy, 'was', v_seq));
  return jsonb_build_object('dry_run', false, 'financial_year', v_fy, 'was', v_seq);
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_purchase_invoice(p_ff uuid, p_vendor text, p_vendor_agent uuid, p_lines jsonb, p_path text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s public.ff_shipments%rowtype; v_id uuid; v_n int; v_no text; v_fy text := public.fy_code(); ln jsonb; i int := 0; v_tot numeric := 0; v_cur text; v_me text; v_usd boolean;
begin
  if not public.acc_gate('rb.vendor_bills.use', false) then raise exception 'You do not have access to enter a purchase invoice. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_path), '') = '' then raise exception 'Upload the vendor invoice (PDF or image) first.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_vendor), '') = '' then raise exception 'Choose the vendor.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one line.' using errcode = 'restrict_violation'; end if;
  -- 1262: each company its own purchase invoice series. RKS unchanged (rks_pi, PI...); Kinetic kl_pi, KLPI...
  if public.is_rks_tenant(s.tenant_id) then
    v_n := public.next_document_number('rks_pi', v_fy);
    v_no := 'PI' || v_fy || lpad(v_n::text, 6, '0');
  else
    v_n := public.next_document_number('kl_pi', v_fy);
    v_no := 'KLPI' || v_fy || lpad(v_n::text, 6, '0');
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.vendor_bills (tenant_id, ff_shipment_id, vendor_line_id, vendor_name, vendor_agent_id, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase, upload_path, submitted_by, created_by)
  values (s.tenant_id, p_ff, null, trim(p_vendor), p_vendor_agent, v_no, current_date, 0, 'INR', 1, 0, 'Waiting', true, p_path, auth.uid(), coalesce(v_me, 'Staff'))
  returning id into v_id;
  for ln in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    v_cur := coalesce(nullif(ln ->> 'currency', ''), 'INR');
    if v_cur not in ('INR','USD') then raise exception 'Line %: currency must be INR or USD.', i using errcode = 'restrict_violation'; end if;
    if coalesce(nullif(ln ->> 'amount', '')::numeric, 0) <= 0 then raise exception 'Line %: enter the amount.', i using errcode = 'restrict_violation'; end if;
    insert into public.vendor_bill_lines (tenant_id, bill_id, line_no, item_id, item_name, narration, amount, currency)
    values (s.tenant_id, v_id, i, nullif(ln ->> 'item_id', '')::uuid, coalesce(nullif(trim(ln ->> 'item_name'), ''), 'Item'), nullif(trim(ln ->> 'narration'), ''), (ln ->> 'amount')::numeric, v_cur);
    v_tot := v_tot + (ln ->> 'amount')::numeric;
  end loop;
  v_usd := exists (select 1 from public.vendor_bill_lines where bill_id = v_id and currency = 'USD');
  update public.vendor_bills set amount = v_tot, currency = case when v_usd then 'USD' else 'INR' end where id = v_id;
  if public.is_rks_tenant(s.tenant_id) and not v_usd then  -- 1161: no approval for an INR purchase invoice on RKS
    update public.vendor_bills set status = 'Approved', amount_inr = round(v_tot, 2), approved_by = auth.uid(), approved_at = now() where id = v_id;
    perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'ff', p_ff, 'no_approval', true));
    return v_id;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (s.tenant_id, 'vendor_bill_variance', v_id::text, s.ref,
          case when public.is_rks_tenant(s.tenant_id) then 'Type the USD rate: purchase invoice ' else 'Purchase invoice ' end || v_no || ' for ' || s.ref || ' · ' || trim(p_vendor),
          coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('vendorBillId', v_id, 'purchaseInvoice', true));
  perform public.audit_event('PURCHASE_INVOICE_SUBMITTED', 'vendor_bills', v_id, jsonb_build_object('pi_no', v_no, 'ff', p_ff));
  return v_id;
end $function$
;

