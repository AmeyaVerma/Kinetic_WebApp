-- Follow-up to 0157. The read rule of the masters is now evaluated once, but a rule made for ALL commands (the write rule)
-- also applies to reads, and `can_write_masters()` in it was still called once per row (a count of the 5,612 HS codes was
-- still 7 s). Wrapped as `(select can_write_masters())` it is evaluated once per query; same rule, same result.
do $do$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname, qual
      from pg_policies
     where schemaname = 'public'
       and qual like '%can_write_masters()%'
       and qual not ilike '%select public.can_write_masters%'
       and qual not ilike '%select can_write_masters%'
  loop
    execute format('alter policy %I on %I.%I using (%s)', r.policyname, r.schemaname, r.tablename,
                   replace(r.qual, 'can_write_masters()', '(select public.can_write_masters())'));
  end loop;
end
$do$;
