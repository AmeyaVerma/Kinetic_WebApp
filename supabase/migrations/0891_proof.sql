-- Rolled-back proof for 0891. Run from supabase/migrations with psql. Nothing is kept.
begin;
\i 0891_fx_rates_entered_by_name.sql
select 'trigger present' as check, count(*) = 1 as ok from pg_trigger where tgname = 'aa_fx_entered_by_stamp' and not tgisinternal;
-- as a signed-in Admin, an insert is stamped with the profile name, whatever entered_by the browser sent
do $$
declare a uuid; t uuid; nm text; got text;
begin
  select m.user_id, m.tenant_id, p.name into a, t, nm from public.memberships m join public.profiles p on p.id = m.user_id
   where m.role = 'admin' and coalesce(p.name, '') <> '' limit 1;
  if a is null then raise notice 'no Admin with a name; skipped'; return; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by) values (t, date '2001-01-01', 'USD', 1, 'staff')
    returning entered_by into got;
  raise notice 'stamped as % (expected %)', got, nm;
  if got is distinct from nm then raise exception 'PROOF FAILED: entered_by = %', got; end if;
end $$;
rollback;
