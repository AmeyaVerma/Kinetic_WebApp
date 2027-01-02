-- 0227: fix/rks-u-perf. NOT APPLIED: waits for Ameya's yes.
-- Why: Mumbai CPU sits near 97%. The same approvals select takes 19 ms as postgres (no RLS) and about 2.2 s through PostgREST.
-- Cause: the RLS policies call auth_tenant_id(), auth_role(), is_staff(), auth.uid() and similar helpers bare. Postgres then runs each helper
-- (each does 2 to 4 lookups on profiles/memberships) once PER ROW. Wrapping a call as (select fn()) makes it an InitPlan: run once per query.
-- What this does: every policy in schema public has its zero-argument helper calls and auth.uid() wrapped as (select fn()). Nothing else about a
-- policy changes: same command, same roles, same permissive/restrictive kind, same meaning. ALTER POLICY keeps all of that.
-- Helper calls that take the row's own column, such as is_rks_tenant(tenant_id), are left alone (they depend on the row).
-- Idempotent: a call already preceded by SELECT is skipped, so running it twice changes nothing.
-- Also: indexes on tenant_id for the tables the hot queries touch that have none.
-- NOT done here, on purpose: merging the 435 duplicate permissive policies. Splitting each "ALL" write policy into insert/update/delete would
-- stop it contributing to SELECT, which can change who can read. It needs a table-by-table review; with the InitPlan wrap the extra policies cost little.

do $$
declare
  r record; v_fn text; v_pat text; v_q text; v_c text; v_n int := 0; v_sql text;
begin
  select string_agg(p.proname, '|') into v_fn
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.pronargs = 0 and p.provolatile in ('s', 'i') and p.prorettype in ('boolean'::regtype, 'text'::regtype, 'uuid'::regtype)
     and p.proname ~ '^(auth_|is_|can_|portal_)';
  v_pat := '(?<!SELECT )\m(' || v_fn || '|auth\.uid)\(\)';
  for r in select schemaname, tablename, policyname, qual, with_check from pg_policies where schemaname = 'public' loop
    v_q := case when r.qual is null then null else regexp_replace(r.qual, v_pat, '(SELECT \1())', 'g') end;
    v_c := case when r.with_check is null then null else regexp_replace(r.with_check, v_pat, '(SELECT \1())', 'g') end;
    if v_q is not distinct from r.qual and v_c is not distinct from r.with_check then continue; end if;
    v_sql := format('alter policy %I on %I.%I', r.policyname, r.schemaname, r.tablename)
          || case when v_q is not null then ' using (' || v_q || ')' else '' end
          || case when v_c is not null then ' with check (' || v_c || ')' else '' end;
    execute v_sql;
    v_n := v_n + 1;
  end loop;
  raise notice '0227: % policies rewritten', v_n;
end $$;

-- tenant_id indexes on tables that have none (small tables today; they keep the tenant filter cheap as data grows)
create index if not exists notifications_tenant_idx on public.notifications (tenant_id, user_id);
create index if not exists notification_outbox_tenant_idx on public.notification_outbox (tenant_id, created_at desc);
create index if not exists invoice_lines_invoice_idx on public.invoice_lines (invoice_id);
create index if not exists ff_containers_tenant_idx on public.ff_containers (tenant_id);
create index if not exists ff_lifecycle_ticks_tenant_idx on public.ff_lifecycle_ticks (tenant_id, ff_shipment_id);
create index if not exists agents_tenant_idx on public.agents (tenant_id);
create index if not exists memberships_user_idx on public.memberships (user_id, tenant_id);
create index if not exists profiles_tenant_idx on public.profiles (tenant_id);
