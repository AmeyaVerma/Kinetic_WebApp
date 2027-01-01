-- SQL 4079: the shared sign-in settings are saved by an Admin of RKS or Kinetic only. As real people on a local copy; everything is rolled back.
--   psql -d <copy> -v ON_ERROR_STOP=1 -f tests/access/shared-settings-db.sql
begin;
\ir ../payments/people.sql
create function pg_temp.save(k text) returns text language sql as $$ select format('insert into public.security_settings (key, value, updated_at) values (%L, ''7'', now()) on conflict (key) do update set value = excluded.value', k) $$;
create function pg_temp.ok(what text, k text) returns void language plpgsql as $$ begin execute pg_temp.save(k); raise notice 'PASS saved: %', what; end $$;
-- a login that is Admin of the third company and of nothing else
insert into people_ select 'fx', r.user_id from public.memberships r where r.tenant_id = pg_temp.co('fedrex') and r.role = 'admin' and r.user_id not in (select id from people_)
  and not exists (select 1 from public.memberships o where o.user_id = r.user_id and o.tenant_id <> r.tenant_id) limit 1;
select pg_temp.yes('there is such a login', exists (select 1 from people_ where who = 'fx'));
select pg_temp.be(w, c), pg_temp.ok(w || ' at ' || c, 'lockout_max_failures') from unnest(array['sid', 'capt', 'seema']) w, unnest(array['rks', 'kinetic']) c;
select pg_temp.be('fx', 'fedrex');
select pg_temp.no(pg_temp.save('lockout_max_failures'), 'row-level security'), pg_temp.no(pg_temp.save('mfa_enforced'), 'row-level security');
with d as (delete from public.security_settings where key = 'lockout_max_failures' returning 1) select pg_temp.eq('nothing removed', count(*), 0::bigint) from d;
select pg_temp.ok('its own company''s setting', 'min_margin_pct:' || pg_temp.co('fedrex'));
select pg_temp.no(pg_temp.save('min_margin_pct:' || pg_temp.co('rks')), 'row-level security');
select pg_temp.be('chi', 'rks'); select pg_temp.no(pg_temp.save('lockout_max_failures'), 'row-level security');
select pg_temp.back();
rollback;
