-- The shared start of the money tests: people, made-up money, switches. Everything is rolled back.
\ir ../release-rule-db/head.sql
begin;
\ir seed.sql
create or replace function pg_temp.is(what text, got text, want text) returns text language sql as $$ select case when got is not distinct from want then 'PASS ' else 'FAIL ' end || what || ' [' || coalesce(got, 'nothing') || case when got is distinct from want then ', wanted ' || coalesce(want, 'nothing') else '' end || ']' $$;
create or replace function pg_temp.sw(k text, v boolean) returns void language plpgsql as $$ begin perform pg_temp.pg(); update public.kl_settings set value = to_jsonb(v) where key = k; end $$;
create or replace function pg_temp.rks(n text) returns void language sql as $$ select pg_temp.become(case n when 'sud' then 'be7d3715-3883-4584-82d2-323e96d64cc8' when 'chi' then '0137b53c-1264-43df-82ca-938a564fc977' when 'sid' then '594349ec-eea9-40e1-82c9-3cf75ec36ac2' end, '1aca8f16-a17c-4a99-96a9-a67302d0a430') $$;
insert into pg_temp.t values ('x1', '00000000-0000-4000-8000-0000000003b1'), ('m1', '00000000-0000-4000-8000-0000000003b2');
select pg_temp.pg();
