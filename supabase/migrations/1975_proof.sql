-- 1975 proof: run on live inside a block that is rolled back, so nothing stays. Applies 1975, checks it, changes nothing.
-- Uses RKSF2627000058 (the one booking with a rebate today: 263 per 20GP, from the agent) for the before/after checks.
begin;
create temp table before_ as
  select (select rebate_usd from public._stmt_fig('d7208b26-1f04-4216-9601-a1a9a34d86c6')) as stmt_reb,
         (select sum(amount) from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')]) l
           where l.booking_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6' and l.kind = 'est_rebate') as fin_reb,
         (select count(*) from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')])) as fin_rows;
\i supabase/migrations/1975_rks_rate_rebate_from_to_party.sql
create temp table proof(n int, what text, ok boolean, detail text);
insert into proof select 1, 'new columns: every existing row is From with no party (= the agent)', bool_and(rebate_direction = 'from' and rebate_party_id is null), count(*)::text from public.ff_agent_rates;
insert into proof select 2, 'nothing changed for today''s rebate (statement, engine, engine row count)',
  b.stmt_reb = (select rebate_usd from public._stmt_fig('d7208b26-1f04-4216-9601-a1a9a34d86c6'))
  and b.fin_reb = (select sum(amount) from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')]) l where l.booking_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6' and l.kind = 'est_rebate')
  and b.fin_rows = (select count(*) from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')])),
  b.stmt_reb::text || ' / ' || b.fin_reb::text from before_ b;
update public.ff_agent_rates set rebate_direction = 'to' where ff_shipment_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6';
insert into proof select 3, 'a To rebate is not on the agent statement', (select rebate_usd from public._stmt_fig('d7208b26-1f04-4216-9601-a1a9a34d86c6')) = 0, null;
insert into proof select 4, 'a To rebate is an est_rebate_to line, not est_rebate',
  coalesce(sum(amount) filter (where kind = 'est_rebate_to'), 0) = 3156 and coalesce(sum(amount) filter (where kind = 'est_rebate'), 0) = 0, null
  from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')]) l where l.booking_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6';
update public.ff_agent_rates set rebate_direction = 'from', rebate_party_id = (select id from public.parties p where p.tenant_id = ff_agent_rates.tenant_id and p.id <> '73c30c18-16e8-4e67-9c6e-06b2f642ae21' limit 1)
 where ff_shipment_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6';
insert into proof select 5, 'a From rebate from another party is not on the agent statement, still in the engine',
  (select rebate_usd from public._stmt_fig('d7208b26-1f04-4216-9601-a1a9a34d86c6')) = 0
  and (select sum(amount) from public._fin_lines(array[(select tenant_id from public.ff_shipments where id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6')]) l where l.booking_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6' and l.kind = 'est_rebate') = 3156, null;
update public.ff_agent_rates set rebate_party_id = '73c30c18-16e8-4e67-9c6e-06b2f642ae21' where ff_shipment_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6';
insert into proof select 6, 'a From rebate from the agent''s own party is on the agent statement', (select rebate_usd from public._stmt_fig('d7208b26-1f04-4216-9601-a1a9a34d86c6')) = 3156, null;
insert into proof select 7, 'the audit recorded direction and party', count(*) filter (where field = 'Rebate direction') >= 2 and count(*) filter (where field = 'Rebate party') >= 2, count(*)::text
  from public.ff_agent_rates_audit where ff_shipment_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6' and changed_at >= now();
insert into proof select 8, 'save_agent_rates checks and writes direction and party', pg_get_functiondef('public.save_agent_rates(uuid,jsonb,text)'::regprocedure) like '%Rebate must be From or To%'
  and pg_get_functiondef('public.save_agent_rates(uuid,jsonb,text)'::regprocedure) like '%set rebate_direction = x.dir, rebate_party_id = x.party%', null;
insert into proof select 9, 'rebates stay Admin only (table policies unchanged)', count(*) = 2, string_agg(polname, ', ') from pg_policy where polrelid = 'public.ff_agent_rates'::regclass;
insert into proof select 10, 'a bad direction is refused by the table', false, null;
do $$ begin
  update public.ff_agent_rates set rebate_direction = 'sideways' where ff_shipment_id = 'd7208b26-1f04-4216-9601-a1a9a34d86c6';
exception when check_violation then update proof set ok = true where n = 10; end $$;
do $$ begin
  insert into proof select 11, 'Rebates report compiles and runs (needs an Admin login; refused here is fine)', true, count(*)::text from public._fin_core_fin_rebates('RKS', '2026-04-01', '2027-03-31');
exception when others then insert into proof values (11, 'Rebates report compiles and runs (needs an Admin login; refused here is fine)', sqlerrm = 'Finance is for Admins only.', sqlerrm); end $$;
select * from proof order by n;
rollback;
