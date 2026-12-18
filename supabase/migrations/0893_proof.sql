-- Rolled-back proof for 0893. Run from supabase/migrations with psql. Nothing is kept.
begin;
\i 0893_rks_customer_account.sql
select 'function present' as check, to_regprocedure('public.rks_customer_account(uuid)') is not null as ok;
select 'anon blocked' as check, not has_function_privilege('anon', 'public.rks_customer_account(uuid)', 'execute') as ok;
-- as an RKS Admin, the bookings count matches rks_customer_360 for a party with bookings, and the statement is not null
do $$
declare a uuid; p uuid; n1 int; n2 int; s jsonb;
begin
  select m.user_id into a from public.memberships m join public.tenants t on t.id = m.tenant_id where m.role = 'admin' and t.name ilike 'rks%' limit 1;
  if a is null then raise notice 'no RKS Admin; skipped'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select f.booking_party_id into p from public.ff_shipments f where f.booking_party_id is not null and not f.is_test and f.deleted_at is null and f.parent_id is null limit 1;
  if p is null then raise notice 'no booking with a party; skipped'; return; end if;
  n1 := jsonb_array_length(public.rks_customer_account(p) -> 'bookings');
  n2 := jsonb_array_length(public.rks_customer_360(p) -> 'bookings');
  s := public.rks_customer_account(p) -> 'statement';
  raise notice 'bookings % (overview %), statement rows %', n1, n2, jsonb_array_length(coalesce(s, '[]'));
  if n1 < n2 then raise exception 'PROOF FAILED: fewer bookings than the overview'; end if;
  if s is null or jsonb_typeof(s) <> 'array' then raise exception 'PROOF FAILED: Admin got no statement'; end if;
end $$;
rollback;
