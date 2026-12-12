-- 0804 proof: run from supabase/migrations as the owner (psql), after 0800. Applies 0804 inside a transaction, checks, rolls back.
begin;
do $$
declare t uuid; a uuid;
begin
  select tn.id into t from public.tenants tn where public.is_rks_tenant(tn.id) order by tn.created_at limit 1;
  select m.user_id into a from public.memberships m join public.profiles p on p.id = m.user_id
   where m.tenant_id = t and m.role = 'admin' and p.status = 'Active' order by m.created_at limit 1;
  if a is null then raise exception 'PROOF needs an active RKS admin'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = t where id = a;
end $$;

-- before: warnings per rule as they are today
create temp table p0804_before on commit drop as select w.rule, w.ff_id, w.message from public.rks_warnings() w;
select 'before' as at, rule, count(*) from p0804_before group by rule order by rule;

\i 0804_warnings_eta_etd.sql

create temp table p0804_after on commit drop as select w.rule, w.ff_id, w.message from public.rks_warnings() w;
select 'after' as at, rule, count(*) from p0804_after group by rule order by rule;

do $$
declare bad bigint;
begin
  -- every rule other than the ETD/ETA ones gives exactly the same lines as before
  select count(*) into bad from (
    (select rule, ff_id, message from p0804_before where rule <> 'etd_passed' except all select rule, ff_id, message from p0804_after where rule not in ('etd_passed', 'eta_passed'))
    union all
    (select rule, ff_id, message from p0804_after where rule not in ('etd_passed', 'eta_passed') except all select rule, ff_id, message from p0804_before where rule <> 'etd_passed')) d;
  if bad > 0 then raise exception 'PROOF FAILED: % lines of other rules changed', bad; end if;
  -- ETD alerts only on exports, ETA alerts only on imports
  if exists (select 1 from p0804_after w join public.ff_shipments_read() f on f.id = w.ff_id where w.rule = 'etd_passed' and f.booking_type <> 'Export')
    then raise exception 'PROOF FAILED: an ETD alert on a non-export'; end if;
  if exists (select 1 from p0804_after w join public.ff_shipments_read() f on f.id = w.ff_id where w.rule = 'eta_passed' and f.booking_type <> 'Import')
    then raise exception 'PROOF FAILED: an ETA alert on a non-import'; end if;
  -- they agree with the stage function, and never on a closed, cancelled or arrived booking
  select count(*) into bad from p0804_after w join public.rks_booking_stage(w.ff_id) s on true
   where (w.rule = 'etd_passed' and (not s.etd_passed_not_sailed or s.stage_no >= 1))
      or (w.rule = 'eta_passed' and (not s.eta_passed_not_arrived or s.stage_no >= 3));
  if bad > 0 then raise exception 'PROOF FAILED: % alerts disagree with the stage function', bad; end if;
  -- the masked read is kept (no whole-row read of ff_shipments)
  if pg_get_functiondef('public.rks_warnings()'::regprocedure) !~ 'ff_shipments_read\(\) f' then raise exception 'PROOF FAILED: masked read lost'; end if;
  -- the function still answers (no permission error)
  perform 1 from public.rks_warnings() limit 1;
end $$;

select w.rule, f.ref, w.message from p0804_after w left join public.ff_shipments_read() f on f.id = w.ff_id
 where w.rule in ('etd_passed', 'eta_passed') order by w.rule, f.ref;
select 'checks passed' as result;
rollback;
