-- 1260 + 1261 proof (run from supabase/migrations with psql). Everything is rolled back; nothing is kept.
-- Acts as real logins: Kinetic TEST admin, Kinetic TEST finance (staff, no master Use tick), Kinetic TEST kinetic_only (staff, with the
-- sea ports Use tick), and an RKS Admin and RKS staff (READ ONLY: row counts before and after must be identical; nothing is written on RKS).
-- Every result row should start with PROOF OK.
begin;

create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_STAFF_NOTICK', p.id from public.profiles p where p.email = 'test-finance@kinetic-test.example' union all
select 'K_STAFF_TICK', p.id from public.profiles p where p.email = 'test-kinetic-only@kinetic-test.example' union all
(select 'R_ADMIN', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1) union all
(select 'R_STAFF', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and m.role = 'staff' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1);
-- the three Kinetic TEST logins open Kinetic (test logins only; rolled back)
update public.profiles set active_tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
 where id in (select uid from _who where tag like 'K_%');

create temp table _seen (phase text, tag text, tbl text, n bigint, foreign_n bigint) on commit drop;
grant select on _who to authenticated;

-- What each login can read, per table: all rows, and rows of another company.
create or replace function pg_temp.look(p_phase text) returns void language plpgsql as $f$
declare w record; t text; n bigint; f bigint; acc text[] := '{}'; v_ten uuid;
begin
  for w in select * from _who loop
    perform set_config('request.jwt.claims', json_build_object('sub', w.uid, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    v_ten := public.auth_tenant_id();
    foreach t in array array['sea_ports','sea_port_terminals','vessels','vessel_voyages','cfs','empty_depots','surveyors','vendors','portal_accounts',
                             'login_history','client_errors','notification_outbox','employees','leave_requests','parties','leads','quotes','rate_cards',
                             'agent_statements','agent_statement_bookings','ff_agent_rates','soa_months','vendor_bills','ff_vendor_lines','fx_rates',
                             'air_ports','icds','lines','currencies','container_types'] loop
      execute format('select count(*), count(*) filter (where tenant_id is distinct from $1) from public.%I', t) into n, f using v_ten;
      acc := acc || (w.tag || '|' || t || '|' || n || '|' || f);
    end loop;
    execute 'reset role';
  end loop;
  insert into _seen select p_phase, split_part(x, '|', 1), split_part(x, '|', 2), split_part(x, '|', 3)::bigint, split_part(x, '|', 4)::bigint from unnest(acc) x;
end $f$;

create function pg_temp.lh_bad(p_tag text) returns bigint language plpgsql as $f$
declare v bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v from public.login_history
   where tenant_id is distinct from public.auth_tenant_id() and user_id is distinct from auth.uid() and not (user_id is null and tenant_id is null);
  execute 'reset role';
  return v;
end $f$;
create function pg_temp.try_claims(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  begin execute p_sql; v := 'allowed'; exception when others then v := 'refused: ' || sqlerrm; end;
  return v;
end $f$;
select pg_temp.look('before');
\i 1260_kinetic_rls_same_as_rks.sql
\i 1261_kinetic_admin_only_rules.sql
select pg_temp.look('after');

-- 1. RKS logins see exactly the same rows as before, table by table
select case when count(*) = 0 then 'PROOF OK: RKS Admin and RKS staff read the same rows before and after (30 tables)'
            else 'PROOF FAILED: RKS reads changed: ' || string_agg(b.tag || ' ' || b.tbl || ' ' || b.n || '->' || a.n, ', ') end
  from _seen b join _seen a on a.tag = b.tag and a.tbl = b.tbl and a.phase = 'after'
 where b.phase = 'before' and b.tag like 'R_%' and (a.n, a.foreign_n) is distinct from (b.n, b.foreign_n);

-- 2. Kinetic logins: own company rows only on the masters that are now separate (PM answer 5)
select case when coalesce(sum(a.foreign_n), 0) = 0 then 'PROOF OK: Kinetic logins see only Kinetic rows in ' || string_agg(distinct a.tbl, ', ')
            else 'PROOF FAILED: Kinetic still sees other companies'' rows: ' || string_agg(a.tag || ' ' || a.tbl || ' ' || a.foreign_n, ', ') filter (where a.foreign_n > 0) end
  from _seen a where a.phase = 'after' and a.tag like 'K_%'
   and a.tbl in ('sea_ports','sea_port_terminals','vessels','vessel_voyages','cfs','empty_depots','surveyors','vendors','portal_accounts','client_errors');

-- 2b. login history: like RKS, a login sees its own logins from any company and Admins see failures with no company; nothing else
select case when sum(pg_temp.lh_bad(tag)) = 0 then 'PROOF OK: login history: Kinetic logins see only Kinetic logins, their own, and failures with no company (as RKS)'
            else 'PROOF FAILED: login history leaks other companies rows' end from _who where tag like 'K_%';

-- 3. What changed for Kinetic logins (for the report; the drop in sea_ports / vessels is the RKS rows they no longer see)
select 'INFO: ' || a.tag || ' ' || a.tbl || ' ' || b.n || ' -> ' || a.n
  from _seen b join _seen a on a.tag = b.tag and a.tbl = b.tbl and a.phase = 'after'
 where b.phase = 'before' and b.tag like 'K_%' and a.n <> b.n order by a.tag, a.tbl;

-- 4. Kinetic staff see only their own outbox messages; Kinetic Admin sees all of Kinetic's
select case when (select n from _seen where phase = 'after' and tag = 'K_ADMIN' and tbl = 'notification_outbox')
               = (select count(*) from public.notification_outbox where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd')
             and (select n from _seen where phase = 'after' and tag = 'K_STAFF_NOTICK' and tbl = 'notification_outbox')
               = (select count(*) from public.notification_outbox where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'
                    and recipient_user = (select uid from _who where tag = 'K_STAFF_NOTICK'))
            then 'PROOF OK: outbox: Kinetic Admin sees all Kinetic messages, Kinetic staff only their own' else 'PROOF FAILED: outbox' end;

-- 5. Writes as Kinetic staff. Master write without the Use tick is refused; with it, it goes through. Rate cards: staff refused.
create or replace function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql; v := 'allowed'; exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  return v;
end $f$;
select case when r like 'refused%row-level security%' then 'PROOF OK: Kinetic staff without the Use tick cannot add a sea port (' || r || ')' else 'PROOF FAILED: sea port: ' || r end
  from (select pg_temp.try_as('K_STAFF_NOTICK', $q$insert into public.sea_ports (tenant_id, name, code) values (public.auth_tenant_id(), 'TEST 1260 port', 'ZZ126')$q$) r) x;
select case when r = 'allowed' then 'PROOF OK: Kinetic staff with the Use tick can add a sea port' else 'PROOF FAILED: ticked staff refused: ' || r end
  from (select pg_temp.try_as('K_STAFF_TICK', $q$insert into public.sea_ports (tenant_id, name, code) values (public.auth_tenant_id(), 'TEST 1260 port', 'ZZ127')$q$) r) x;
select case when r like 'refused%row-level security%' then 'PROOF OK: Kinetic staff cannot add a rate card (Admin only, as RKS)' else 'PROOF FAILED: rate card: ' || r end
  from (select pg_temp.try_as('K_STAFF_TICK', $q$insert into public.rate_cards (tenant_id, side, charge_code, rate) values (public.auth_tenant_id(), 'buy', 'TEST1260', 1)$q$) r) x;

-- 6. 1261: a Kinetic Admin cannot tick a profit / agent buy box for Kinetic staff (as on RKS)
select case when r like 'refused%Admins only%' then 'PROOF OK: Kinetic Admin cannot tick rb.rates.profit.view for staff' else 'PROOF FAILED: set_grant: ' || r end
  from (select pg_temp.try_as('K_ADMIN', format($q$select public.set_grant(%L, 'rb.rates.profit.view', true)$q$, (select uid from _who where tag = 'K_STAFF_TICK'))) r) x;

-- 7. 1261: Finance opens for Kinetic staff only by Finance ticks (fin_staff_tenant), never for staff without them
select case when (r like 'refused%') = (not public.access_new('346b813c-572d-487a-ba55-e800f04753fd', (select uid from _who where tag = 'K_STAFF_NOTICK'), 'staff', 'fin.receivables.view'))
                 and r not like '%permission denied for function%'
            then 'PROOF OK: fin_gate follows the Kinetic staff member''s Finance tick (' || r || ')' else 'PROOF FAILED: fin_gate ' || r end
  from (select pg_temp.try_claims('K_STAFF_NOTICK', 'select public.fin_gate(array[''fin.receivables.view''])') r) x;
select case when pg_temp.try_claims('K_ADMIN', 'select public.fin_gate(array[''fin.receivables.view''])') = 'allowed'
            then 'PROOF OK: fin_gate lets the Kinetic Admin in' else 'PROOF FAILED: fin_gate refused the Kinetic Admin' end;

-- 8. Every policy that read is_rks_tenant now reads ff_rules_tenant; no is_rks_tenant left in a policy
select case when not exists (select 1 from pg_policies where schemaname in ('public','storage') and (coalesce(qual,'') || coalesce(with_check,'')) like '%is_rks_tenant(%')
            then 'PROOF OK: ' || (select count(*) from public._policies_1260_before) || ' policies moved to ff_rules_tenant, none left on is_rks_tenant'
            else 'PROOF FAILED: policies still on is_rks_tenant' end;
rollback;
