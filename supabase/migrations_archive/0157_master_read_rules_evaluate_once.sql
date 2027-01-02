-- RKS Phase 1 item 5 / audit "slow lists": a plain count of the 5,612 HS codes took 7.3 s (and timed out as HTTP 500 in the
-- browser), while fetching 50 rows took 60 ms. Cause: the read rule of every shared master was `is_member_of_any()`, a
-- function the database calls ONCE PER ROW. Wrapped as `(select is_member_of_any())` it is evaluated once per query.
-- Same rule, same result, only faster. Every policy that still has the bare call is rewritten in place (its name, command and
-- roles are untouched; only the expression changes), so this also covers parties, vessels, ports, agents, CFS, CHAs, etc.
-- Safe to run twice: a policy already wrapped is skipped.
do $do$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname, qual
      from pg_policies
     where schemaname = 'public'
       and qual like '%is_member_of_any()%'
       and qual not ilike '%select public.is_member_of_any%'
       and qual not ilike '%select is_member_of_any%'
  loop
    execute format('alter policy %I on %I.%I using (%s)', r.policyname, r.schemaname, r.tablename,
                   replace(r.qual, 'is_member_of_any()', '(select public.is_member_of_any())'));
  end loop;
end
$do$;

-- The portal read rule on hs_codes had the same per-row call.
alter policy "portal reads hs_codes" on public.hs_codes using ((select public.portal_kind()) is not null);
