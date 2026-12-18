-- 0406 proof. Run as ONE script: it applies the migration inside a transaction, runs the checks below, then ends with raise exception 'ROLLBACK_RESULT ...' so NOTHING stays.
-- Read the JSON after ROLLBACK_RESULT: failed_checks must be 0 and every *_same must be true (RKS and Kinetic unchanged). The only changed non-cfs row counts allowed are audit tables.
-- ===== proof harness: snapshot of everything that is NOT Fedrex (functions, policies, triggers, columns, row counts) =====
create temp table _p_sig as select
 (select md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname !~ '^cfs_') fn,
 (select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'public' and tablename !~ '^cfs_') pol,
 (select md5(string_agg(c.relname || t.tgname, '|' order by c.relname, t.tgname)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and c.relname !~ '^cfs_') trg,
 (select md5(string_agg(table_name || column_name || data_type, '|' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name !~ '^cfs_') cols,
 (select count(*) from public.access_catalogue where key !~ '^cfs\.') cat, 0 leg;
create temp table _p_cnt_before as
 select tablename t, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', tablename), false, true, '')))[1]::text::bigint n
   from pg_tables where schemaname = 'public' and tablename !~ '^cfs_';
create temp table _p_res (step text, ok boolean, detail text);
-- run a statement that is EXPECTED to fail with a message containing p_expect; ok = it failed with that message
create or replace function pg_temp.expect_fail(p_step text, p_sql text, p_expect text) returns void language plpgsql as $f$
begin
  begin execute p_sql; insert into _p_res values (p_step, false, 'did NOT fail');
  exception when others then insert into _p_res values (p_step, position(lower(p_expect) in lower(sqlerrm)) > 0, sqlerrm);
  end;
end $f$;
create or replace function pg_temp.expect_ok(p_step text, p_sql text) returns void language plpgsql as $f$
begin
  begin execute p_sql; insert into _p_res values (p_step, true, 'ok');
  exception when others then insert into _p_res values (p_step, false, sqlerrm);
  end;
end $f$;
create or replace function pg_temp.as_user(p_uid uuid) returns void language sql as $f$ select set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true) $f$;

-- ===== migration 0406_fedrex_fj8_job_close.sql =====
-- 0406 Fedrex FJ8: "Job closed" as the last step of a job order, enforced in the database. Additive, cfs_* only.
-- Accounts (tick cfs.jo.close) closes a job once every container is out and an invoice is issued with no draft left. After that nobody edits
-- the job order, its containers, lots, NOC, invoices, invoice lines or bills. Only an Admin reopens it, with a reason that is logged.
-- (Recording a payment on an invoice or bill still works after close: it is not an edit of the job.) Nothing of RKS or Kinetic is touched.

alter table public.cfs_job_orders
  add column if not exists closed boolean not null default false, add column if not exists closed_at timestamptz,
  add column if not exists closed_by uuid, add column if not exists closed_by_name text, add column if not exists reopen_reason text;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
values ('cfs.jo.close', 'fedrex', 'Job orders', 'Close a job order (Accounts)', 'use', 'cfs.jo.view', 2015) on conflict (key) do nothing;
insert into public.cfs_access_presets (preset, key) values ('Accounts', 'cfs.jo.close') on conflict do nothing;

create or replace function public.cfs_jo_a_close_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_open int; v_all int;
begin
  if tg_op = 'INSERT' then new.closed := false; new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null; return new; end if;
  select name into v_name from public.profiles where id = auth.uid();
  if old.closed and new.closed then
    raise exception 'This job order is closed. Only an Admin can reopen it, with a reason.' using errcode = 'check_violation';
  end if;
  if not old.closed and new.closed then
    if not public.can('cfs.jo.close') then raise exception 'Only Accounts (the close tick) can close a job order.' using errcode = 'insufficient_privilege'; end if;
    select count(*) filter (where cfs_out_date is null), count(*) into v_open, v_all from public.cfs_containers where job_order_id = old.id;
    if v_all = 0 or v_open > 0 then raise exception 'A job order is closed only after CFS OUT of every container.' using errcode = 'check_violation'; end if;
    if not old.invoiced or exists (select 1 from public.cfs_invoices i where i.job_order_id = old.id and i.status = 'draft') then
      raise exception 'Close the job only after every invoice is issued (none left as a draft, at least one issued).' using errcode = 'check_violation';
    end if;
    new.closed_at := now(); new.closed_by := auth.uid(); new.closed_by_name := v_name; new.reopen_reason := null;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (old.tenant_id, old.id, 'closed', 'Job closed', v_name);
  elsif old.closed and not new.closed then
    if public.auth_role() is distinct from 'admin' then raise exception 'Only an Admin can reopen a closed job order.' using errcode = 'insufficient_privilege'; end if;
    if coalesce(btrim(new.reopen_reason), '') = '' then raise exception 'A reason is needed to reopen a closed job order.' using errcode = 'check_violation'; end if;
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (old.tenant_id, old.id, 'reopened', 'Job reopened by Admin', new.reopen_reason, v_name);
    new.closed_at := null; new.closed_by := null; new.closed_by_name := null; new.reopen_reason := null;
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_a_close_guard on public.cfs_job_orders;
create trigger cfs_jo_a_close_guard before insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_a_close_guard();

-- children of a closed job order are frozen too
create or replace function public.cfs_closed_child_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j uuid; r record := coalesce(new, old);
begin
  if tg_table_name = 'cfs_invoice_lines' then select job_order_id into j from public.cfs_invoices where id = r.invoice_id; else j := r.job_order_id; end if;
  -- a payment recorded on an invoice or bill is not an edit of the job
  if tg_op = 'UPDATE' and tg_table_name in ('cfs_invoices', 'cfs_bills')
     and (to_jsonb(new) - array['paid_amount', 'paid_on', 'updated_at']) = (to_jsonb(old) - array['paid_amount', 'paid_on', 'updated_at']) then return new; end if;
  if j is not null and exists (select 1 from public.cfs_job_orders o where o.id = j and o.closed) then
    raise exception 'This job order is closed: nothing on it can be changed. An Admin can reopen it with a reason.' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end $$;
do $$
declare t text;
begin
  foreach t in array array['cfs_containers', 'cfs_lots', 'cfs_noc', 'cfs_invoices', 'cfs_invoice_lines', 'cfs_bills'] loop
    execute format('drop trigger if exists cfs_closed_guard on public.%I', t);
    execute format('create trigger cfs_closed_guard before insert or update or delete on public.%I for each row execute function public.cfs_closed_child_guard()', t);
  end loop;
end $$;

-- ===== checks =====
do $$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; j uuid; j2 uuid; c uuid; inv uuid;
  adm uuid := '4d502a85-6b6e-42d2-86a8-42bfda6f7e70'; stf uuid := '95c09b4c-f4be-4fdb-9e15-5925e3d4d71a';
begin
  insert into _p_res values ('close key exists in catalogue', exists (select 1 from public.access_catalogue where key = 'cfs.jo.close' and company = 'fedrex'), '');
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, invoiced) values (t, 'MSWC', 'TEST PROOF', 'TESTBL1', current_date, 'draft', true) returning id into j;
  insert into public.cfs_job_orders (tenant_id, partner_code, customer_name, bl_no, eta, status, invoiced) values (t, 'MSWC', 'TEST PROOF OPEN', 'TESTBL2', current_date, 'draft', false) returning id into j2;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date, cfs_out_date) values (t, j, 'TEST1234567', '20GP', current_date, current_date) returning id into c;
  insert into public.cfs_containers (tenant_id, job_order_id, container_no, size, cfs_in_date) values (t, j2, 'TEST7654321', '20GP', current_date);
  insert into public.cfs_invoices (tenant_id, partner_code, invoice_no, customer_name, job_order_id) values (t, 'MSWC', 'TEST-PROOF-1', 'TEST PROOF', j) returning id into inv;
  insert into _p_res values ('draft invoice blocks close', false, 'placeholder'); delete from _p_res where detail = 'placeholder';
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('close refused while an invoice is still a draft', format('update public.cfs_job_orders set closed = true where id = %L', j), 'issued');
  perform set_config('cfs.inv_issue', '1', true); update public.cfs_invoices set status = 'issued' where id = inv; perform set_config('cfs.inv_issue', '', true);
  perform pg_temp.as_user(stf);
  perform pg_temp.expect_fail('staff without the close tick cannot close', format('update public.cfs_job_orders set closed = true where id = %L', j), 'close');
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('cannot close while a container is not out', format('update public.cfs_job_orders set closed = true, invoiced = true where id = %L', j2), 'CFS OUT');
  perform pg_temp.expect_ok('Admin (holds the tick) closes a finished job', format('update public.cfs_job_orders set closed = true where id = %L', j));
  insert into _p_res values ('closed flag, time and name are set', (select closed and closed_at is not null and closed_by_name is not null from public.cfs_job_orders where id = j), '');
  insert into _p_res values ('close is logged in history', exists (select 1 from public.cfs_jo_events where job_order_id = j and kind = 'closed'), '');
  perform pg_temp.expect_fail('closed job order: edit refused', format('update public.cfs_job_orders set cargo_desc = %L where id = %L', 'x', j), 'closed');
  perform pg_temp.expect_fail('closed job order: container edit refused', format('update public.cfs_containers set seal_no = %L where id = %L', 'x', c), 'closed');
  perform pg_temp.expect_fail('closed job order: new container refused', format('insert into public.cfs_containers (tenant_id, job_order_id, container_no) values (%L, %L, %L)', t, j, 'TEST1111111'), 'closed');
  perform pg_temp.expect_fail('closed job order: invoice cancel refused', format('update public.cfs_invoices set status = %L, cancel_reason = %L where id = %L', 'cancelled', 'x', inv), 'closed');
  perform pg_temp.expect_ok('payment on a closed job invoice still allowed', format('update public.cfs_invoices set paid_amount = 1, paid_on = current_date where id = %L', inv));
  perform pg_temp.as_user(stf);
  perform pg_temp.expect_fail('staff cannot reopen', format('update public.cfs_job_orders set closed = false, reopen_reason = %L where id = %L', 'why', j), 'Admin');
  perform pg_temp.as_user(adm);
  perform pg_temp.expect_fail('reopen without a reason refused', format('update public.cfs_job_orders set closed = false where id = %L', j), 'reason');
  perform pg_temp.expect_ok('Admin reopens with a reason', format('update public.cfs_job_orders set closed = false, reopen_reason = %L where id = %L', 'TEST reopen', j));
  insert into _p_res values ('reopen is logged with the reason', exists (select 1 from public.cfs_jo_events where job_order_id = j and kind = 'reopened' and reason = 'TEST reopen'), '');
  perform pg_temp.expect_ok('after reopen the container can be edited again', format('update public.cfs_containers set seal_no = %L where id = %L', 'x', c));
end $$;

-- ===== proof harness: compare, then roll back =====
do $$
declare s0 record; s1 record; diffs text; res json;
begin
  select * into s0 from _p_sig;
  select (select md5(string_agg(p.oid::regprocedure::text || md5(pg_get_functiondef(p.oid)), '|' order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname !~ '^cfs_') fn,
    (select md5(string_agg(tablename || policyname || coalesce(qual, '') || coalesce(with_check, ''), '|' order by tablename, policyname)) from pg_policies where schemaname = 'public' and tablename !~ '^cfs_') pol,
    (select md5(string_agg(c.relname || t.tgname, '|' order by c.relname, t.tgname)) from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal and c.relname !~ '^cfs_') trg,
    (select md5(string_agg(table_name || column_name || data_type, '|' order by table_name, column_name)) from information_schema.columns where table_schema = 'public' and table_name !~ '^cfs_') cols,
    (select count(*) from public.access_catalogue where key !~ '^cfs\.') cat, 0 leg into s1;
  select string_agg(b.t || ' ' || b.n || '->' || a.n, '; ') into diffs from _p_cnt_before b
    join (select tablename t, (xpath('/row/c/text()', query_to_xml(format('select count(*) c from public.%I', tablename), false, true, '')))[1]::text::bigint n from pg_tables where schemaname = 'public' and tablename !~ '^cfs_') a on a.t = b.t where a.n <> b.n;
  res := json_build_object(
    'checks', (select json_agg(json_build_object('step', step, 'ok', ok, 'detail', left(detail, 140))) from _p_res),
    'failed_checks', (select count(*) from _p_res where not ok),
    'RKS_KINETIC_functions_same', s0.fn = s1.fn, 'policies_same', s0.pol = s1.pol, 'triggers_same', s0.trg = s1.trg, 'columns_same', s0.cols = s1.cols,
    'catalogue_non_cfs_same', s0.cat = s1.cat, 'legacy_non_cfs_same', s0.leg = s1.leg,
    'non_cfs_tables_with_changed_row_count', coalesce(diffs, 'none'));
  raise exception 'ROLLBACK_RESULT %', res;
end $$;
