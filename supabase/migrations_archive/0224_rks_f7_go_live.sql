-- 0224: F7 go-live readiness (brief RKS_F7_GO_LIVE, spec K20). NOT APPLIED: waits for Ameya's yes.
--  * go_live_settings: backup confirmation (plan, days kept, restore-test note, who and when), and the one-time Reset counters stamp.
--  * readiness_checks(): every row computed on the server, nothing ticked by hand. Admin only.
--  * clear_test_data(reason, code, dry_run) and reset_counters(reason, code, dry_run): BUILT, NEVER RUN. They run only when Ameya says so at go-live.
--    Dry run changes nothing. A real run asks for a reason and the company code (RKS), runs once, and writes the counts to the audit trail.
--  RKS only: every function refuses any other company.

create table if not exists public.go_live_settings (
  tenant_id uuid primary key default public.auth_tenant_id(),
  backup_plan text, backup_days integer, restore_note text, backup_by text, backup_at timestamptz,
  counters_reset_at timestamptz, counters_reset_by text, counters_reset_reason text,
  test_cleared_at timestamptz, test_cleared_by text, test_cleared_reason text
);
alter table public.go_live_settings enable row level security;
drop policy if exists "admin reads go live" on public.go_live_settings;
create policy "admin reads go live" on public.go_live_settings for select using (tenant_id = public.auth_tenant_id() and public.auth_role() = 'admin');
revoke insert, update, delete, truncate on public.go_live_settings from anon, authenticated;
drop trigger if exists go_live_settings_audit on public.go_live_settings;
create trigger go_live_settings_audit after insert or update on public.go_live_settings for each row execute function public.audit_row_change();

create or replace function public.set_backup_confirmation(p_plan text, p_days integer, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text;
begin
  if public.auth_role() <> 'admin' or not public.is_rks_tenant(v_ten) then raise exception 'Only an RKS Admin can confirm the backup.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(trim(p_plan), '') = '' or coalesce(p_days, 0) <= 0 or coalesce(trim(p_note), '') = '' then raise exception 'Plan, days kept and the restore-test note are all required.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.go_live_settings (tenant_id, backup_plan, backup_days, restore_note, backup_by, backup_at)
  values (v_ten, trim(p_plan), p_days, trim(p_note), coalesce(v_me, 'Admin'), now())
  on conflict (tenant_id) do update set backup_plan = excluded.backup_plan, backup_days = excluded.backup_days, restore_note = excluded.restore_note, backup_by = excluded.backup_by, backup_at = excluded.backup_at;
end $$;

-- ------------------------------------------------------------ readiness rows
create or replace function public.readiness_checks() returns table (key text, label text, detail text, status text, blocking boolean, link text)
language plpgsql security definer set search_path to 'public' as $$
#variable_conflict use_column
declare
  v_ten uuid := public.auth_tenant_id(); g public.go_live_settings%rowtype; cs public.company_settings%rowtype;
  n_b int; n_f int; n_i int; n_n int; n_p int; n_a int; n_notif int; n_acc int; n_pa int; n_2fa_total int; n_2fa_on int; n_dup int; n_gst int; n_bank int; n_pt int; n_inco int; n_fee int; n_lc int;
  v_perm_bad text := '';
begin
  if public.auth_role() <> 'admin' or not public.is_rks_tenant(v_ten) then raise exception 'Only an RKS Admin can run the readiness checks.' using errcode = 'insufficient_privilege'; end if;
  select * into g from public.go_live_settings where tenant_id = v_ten;
  select * into cs from public.company_settings where tenant_id = v_ten;

  select count(*) into n_b from public.bookings where tenant_id = v_ten and is_test;
  select count(*) into n_f from public.ff_shipments where tenant_id = v_ten and is_test and deleted_at is null;
  select count(*) filter (where doc_kind in ('Tax Invoice', 'Proforma')), count(*) filter (where doc_kind in ('Credit Note', 'Debit Note')) into n_i, n_n from public.invoices where tenant_id = v_ten and is_test and deleted_at is null;
  select count(*) into n_p from public.parties where tenant_id = v_ten and is_test and merged_into is null;
  select count(*) into n_a from public.agents where tenant_id = v_ten and is_test;
  select count(*) into n_notif from public.notifications nt where nt.tenant_id = v_ten and public._is_test_user(nt.user_id);
  key := 'test_data'; label := 'Test data'; link := '/admin/safety';
  detail := n_b || ' test bookings, ' || n_f || ' test shipments, ' || n_i || ' invoices, ' || n_n || ' credit/debit notes, ' || n_p || ' parties, ' || n_a || ' agents, ' || n_notif || ' notifications';
  status := case when n_b + n_f + n_i + n_n + n_p + n_a + n_notif = 0 then 'ok' else 'fail' end; blocking := true; return next;

  select count(*) into n_acc from public.profiles p where p.tenant_id = v_ten and p.email ilike '%@kinetic-test.example' and coalesce(p.status, 'Active') not in ('Suspended', 'Rejected');
  select count(*) into n_pa from public.portal_accounts where tenant_id = v_ten and is_test;
  key := 'test_accounts'; label := 'Test accounts'; link := '/admin/users';
  detail := n_acc || ' active test staff logins, ' || n_pa || ' test portal logins'; status := case when n_acc + n_pa = 0 then 'ok' else 'fail' end; blocking := true; return next;

  key := 'two_factor'; label := 'Two-factor sign-in'; link := '/admin/users'; blocking := true;
  begin
    select count(*), count(*) filter (where exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'))
      into n_2fa_total, n_2fa_on from public.profiles p where p.tenant_id = v_ten and p.role in ('admin', 'finance', 'hr') and coalesce(p.status, 'Active') = 'Active';
    detail := n_2fa_on || ' of ' || n_2fa_total || ' Admin, Finance and HR users have 2FA on'; status := case when n_2fa_total = n_2fa_on then 'ok' else 'fail' end;
  exception when others then
    detail := 'Not available yet'; status := 'na';
  end;
  return next;

  key := 'backup'; label := 'Backup confirmed'; link := '/admin/safety?tab=readiness'; blocking := true;
  if g.backup_at is null then detail := 'Not confirmed yet. Admin fills the plan, days kept and a restore-test note.'; status := 'fail';
  else detail := g.backup_plan || ', ' || g.backup_days || ' days kept. Confirmed by ' || g.backup_by || ' on ' || to_char(g.backup_at, 'DD Mon YYYY') || '. Restore test: ' || g.restore_note; status := 'ok'; end if;
  return next;

  key := 'counters'; label := 'Counters reset once'; link := '/admin/safety?tab=readiness'; blocking := true;
  if g.counters_reset_at is null then detail := 'Not done yet (Reset counters has not been run).'; status := 'fail';
  else detail := 'Done by ' || g.counters_reset_by || ' on ' || to_char(g.counters_reset_at, 'DD Mon YYYY'); status := 'ok'; end if;
  return next;

  select count(*) into n_dup from public.party_merge_proposals() d where not d.a_test and not d.b_test;
  key := 'duplicates'; label := 'Duplicate customers'; link := '/master/party-merge'; blocking := true;
  detail := n_dup || ' open duplicate pairs to merge or dismiss'; status := case when n_dup = 0 then 'ok' else 'fail' end; return next;

  select count(*) into n_gst from public.parties p where p.tenant_id = v_ten and not p.is_test and p.merged_into is null and 'Customer' = any (p.roles)
     and (coalesce(trim(p.country), '') = '' or upper(trim(p.country)) in ('INDIA', 'IN')) and coalesce(trim(p.gstin), '') = '' and coalesce(trim(p.iec_gstin_waiver), '') = '';
  key := 'missing_gstin'; label := 'Missing GSTIN'; link := '/customers'; blocking := true;
  detail := n_gst || ' Indian customers (blank country counts as India) without GSTIN and without an Admin reason'; status := case when n_gst = 0 then 'ok' else 'fail' end; return next;

  -- the policies on the Admin-only tables are read, because a function cannot switch role. The real per-role login test is a TEST case.
  select string_agg(t, ', ') into v_perm_bad from (
    select 'ff_rate_costs (Buy)' t where not exists (select 1 from pg_policies where tablename = 'ff_rate_costs' and schemaname = 'public' and cmd in ('SELECT', 'ALL') and qual ilike '%admin%')
    union all select 'rate_cards' where not exists (select 1 from pg_policies where tablename = 'rate_cards' and schemaname = 'public' and policyname = 'rate cards admin only in rks')
    union all select 'ID proof files' where not exists (select 1 from pg_policies where tablename = 'objects' and schemaname = 'storage' and policyname = 'kyc files read admin')
    union all select 'purchase invoices' where not exists (select 1 from pg_policies where tablename = 'purchase_payments' and schemaname = 'public' and qual ilike '%admin%')) x;
  key := 'permissions'; label := 'Permissions test'; link := '/admin/users'; blocking := true;
  detail := case when v_perm_bad is null then 'Admin-only reads (Buy, Rates, ID proof, purchase payments) are guarded by policy' else 'Missing guard on: ' || v_perm_bad end;
  status := case when v_perm_bad is null then 'ok' else 'fail' end; return next;

  select count(*) into n_bank from public.master_banks where tenant_id = v_ten and active and currency = 'INR' and coalesce(account_no, '') <> '';
  key := 'company'; label := 'Company details'; link := '/admin/company'; blocking := true;
  detail := case when coalesce(cs.gstin, '') <> '' and coalesce(cs.pan, '') <> '' and coalesce(cs.cin, '') <> '' and coalesce(nullif(cs.invoice_address, ''), cs.gst_address, '') <> '' and n_bank > 0
                 then 'GSTIN, PAN, CIN, address and an INR bank are present' else 'Missing: ' || concat_ws(', ', case when coalesce(cs.gstin, '') = '' then 'GSTIN' end, case when coalesce(cs.pan, '') = '' then 'PAN' end,
                 case when coalesce(cs.cin, '') = '' then 'CIN' end, case when coalesce(nullif(cs.invoice_address, ''), cs.gst_address, '') = '' then 'address' end, case when n_bank = 0 then 'INR bank' end) end;
  status := case when detail like 'Missing%' then 'fail' else 'ok' end; return next;

  select count(*) into n_pt from public.master_payment_terms where tenant_id = v_ten and active;
  select count(*) into n_inco from public.master_incoterms where tenant_id = v_ten and active;
  select count(*) into n_fee from public.document_fees d where d.tenant_id = v_ten and (d.status = 'Free' or coalesce(d.amount, 0) > 0);
  select count(*) into n_lc from public.lifecycle_steps where tenant_id = v_ten and active;
  key := 'masters'; label := 'Masters'; link := '/master';  blocking := true;
  detail := n_bank || ' banks, ' || n_pt || ' payment terms, ' || n_inco || ' incoterms, ' || n_fee || ' priced document fees, ' || n_lc || ' lifecycle steps';
  status := case when n_bank > 0 and n_pt > 0 and n_inco > 0 and n_fee > 0 and n_lc > 0 then 'ok' else 'fail' end; return next;

  key := 'zoho'; label := 'Zoho'; link := '/settings'; detail := 'Reminder: connect Zoho and check the first invoice number before go-live.'; status := 'info'; blocking := false; return next;
end $$;

-- ------------------------------------------------------------ Clear test data (built, never run)
-- Rows flagged test, RKS only, children first, inside this one transaction. They are COPIED to schema test_archive (same table names) and then removed from public:
-- an archive schema, not the Bin. Children are found from the foreign keys, so nothing is left pointing at a removed row.
create or replace function public.clear_test_data(p_reason text, p_code text, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_ten uuid := public.auth_tenant_id(); v_me text; r record; v_found int; v_depth int := 0; v_counts jsonb := '{}'::jsonb; t text; v_n bigint; g public.go_live_settings%rowtype;
begin
  if public.auth_role() <> 'admin' or not public.is_rks_tenant(v_ten) then raise exception 'Only an RKS Admin can clear test data.' using errcode = 'insufficient_privilege'; end if;
  if not coalesce(p_dry_run, true) then
    if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
    if upper(trim(coalesce(p_code, ''))) <> 'RKS' then raise exception 'Type the company code (RKS) to confirm.' using errcode = 'restrict_violation'; end if;
    select * into g from public.go_live_settings where tenant_id = v_ten;
    if g.test_cleared_at is not null then raise exception 'Test data was already cleared on %. This runs once.', to_char(g.test_cleared_at, 'DD Mon YYYY') using errcode = 'restrict_violation'; end if;
  end if;
  create temp table if not exists _ct (tbl text not null, row_id tid not null, depth int not null) on commit drop;
  delete from _ct;
  -- roots: the rows flagged test in this company
  insert into _ct select 'bookings', ctid, 0 from public.bookings where tenant_id = v_ten and is_test;
  insert into _ct select 'ff_shipments', ctid, 0 from public.ff_shipments where tenant_id = v_ten and is_test;
  insert into _ct select 'invoices', ctid, 0 from public.invoices where tenant_id = v_ten and is_test;
  insert into _ct select 'agents', ctid, 0 from public.agents where tenant_id = v_ten and is_test;
  insert into _ct select 'portal_accounts', ctid, 0 from public.portal_accounts where tenant_id = v_ten and is_test;
  insert into _ct select 'parties', ctid, 0 from public.parties where tenant_id = v_ten and is_test and merged_into is null;
  -- children, level by level, through single-column foreign keys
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
    execute format('delete from public.%I where ctid in (select row_id from _ct where tbl = %L)', r.tbl, r.tbl);
  end loop;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.go_live_settings (tenant_id, test_cleared_at, test_cleared_by, test_cleared_reason) values (v_ten, now(), coalesce(v_me, 'Admin'), trim(p_reason))
    on conflict (tenant_id) do update set test_cleared_at = now(), test_cleared_by = coalesce(v_me, 'Admin'), test_cleared_reason = trim(p_reason);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
    values (v_ten, 'clear_test_data', null, 'DELETE', auth.uid(), 'admin', jsonb_build_object('reason', trim(p_reason), 'archived_to', 'test_archive', 'counts', v_counts));
  return jsonb_build_object('dry_run', false, 'archived_to', 'test_archive', 'removed', v_counts);
end $$;

-- ------------------------------------------------------------ Reset counters (built, never run)
create or replace function public.reset_counters(p_reason text, p_code text, p_dry_run boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  v_ten uuid := public.auth_tenant_id(); v_me text; g public.go_live_settings%rowtype; v_fy text := public.fy_code(); v_real jsonb; v_seq jsonb;
begin
  if public.auth_role() <> 'admin' or not public.is_rks_tenant(v_ten) then raise exception 'Only an RKS Admin can reset counters.' using errcode = 'insufficient_privilege'; end if;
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
  if upper(trim(coalesce(p_code, ''))) <> 'RKS' then raise exception 'Type the company code (RKS) to confirm.' using errcode = 'restrict_violation'; end if;
  select * into g from public.go_live_settings where tenant_id = v_ten;
  if g.counters_reset_at is not null then raise exception 'Counters were already reset on %. This runs once.', to_char(g.counters_reset_at, 'DD Mon YYYY') using errcode = 'restrict_violation'; end if;
  update public.document_sequences set last_value = 0 where tenant_id = v_ten and fy_code = v_fy;   -- the next number allocated is 1
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.go_live_settings (tenant_id, counters_reset_at, counters_reset_by, counters_reset_reason) values (v_ten, now(), coalesce(v_me, 'Admin'), trim(p_reason))
    on conflict (tenant_id) do update set counters_reset_at = now(), counters_reset_by = coalesce(v_me, 'Admin'), counters_reset_reason = trim(p_reason);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
    values (v_ten, 'reset_counters', null, 'UPDATE', auth.uid(), 'admin', jsonb_build_object('reason', trim(p_reason), 'financial_year', v_fy, 'was', v_seq));
  return jsonb_build_object('dry_run', false, 'financial_year', v_fy, 'was', v_seq);
end $$;

revoke all on function public.set_backup_confirmation(text, integer, text), public.readiness_checks(), public.clear_test_data(text, text, boolean), public.reset_counters(text, text, boolean) from public, anon;
grant execute on function public.set_backup_confirmation(text, integer, text), public.readiness_checks(), public.clear_test_data(text, text, boolean), public.reset_counters(text, text, boolean) to authenticated;
