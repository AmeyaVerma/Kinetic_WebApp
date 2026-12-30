-- SQL 4038 (kr/072): a login works in its own companies and in no other. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -U postgres -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/company-boundary-db.sql
\set QUIET 1
begin;
create temp table who as select m.user_id id, m.tenant_id t, t.portal_code code, m.role
  from memberships m join profiles p on p.id = m.user_id and p.status = 'Active' join tenants t on t.id = m.tenant_id; -- everybody, written down before the caller changes
grant select on who to public;
-- the caller as the website sends it: the person, the company header (or none), and the company saved on the login
create function pg_temp.be(u uuid, code text) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.headers', case when code is null then '{}' else json_build_object('x-sd-company', code)::text end, true);
  perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u, 'role', 'authenticated')::text end, true);
  if u is not null then perform set_config('role', 'authenticated', true); end if; end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;

do $$ declare
  k uuid := (select id from tenants where portal_code = 'kinetic'); r uuid := (select id from tenants where portal_code = 'rks');
  m record; bk uuid; bl uuid; st uuid; ln uuid; ag uuid; e text; q text; n int; calls text[]; pk uuid; pr uuid; ik uuid; ir uuid; v_me uuid; good int := 0; bad int := 0;
begin
  insert into data_use_acceptances (tenant_id, user_id, version) select r, user_id, 'v1' from memberships where tenant_id = r on conflict do nothing; -- the terms are ticked
  select b.id into bk from bookings b where b.tenant_id = k and b.module = 'nvocc' and exists (select 1 from booking_containers c where c.booking_id = b.id) and not coalesce(b.voided, false) and not coalesce(b.cancelled, false) order by b.created_at desc limit 1;
  select id into bl from bls where tenant_id = k and role = 'House' limit 1;
  select id into ag from agents where tenant_id = k limit 1;
  insert into kl_settlements (tenant_id, agent_id, month, ref, status, currency) values (k, ag, '2020-01-01', 'TEST-SOA', 'sent', 'USD') returning id into st;
  insert into kl_settlement_lines (tenant_id, settlement_id, booking_id, kind, side, what) values (k, st, bk, 'manual', 'Export', 'TEST line') returning id into ln;
  if bk is null or bl is null then raise exception 'the copy has no booking or BL to test with'; end if;
  calls := array[
    format('select count(*) from kl_box_clock(%L)', bk), format('select kl_set_do_check(%L, ''ooc'', true)', bk), format('select kl_set_booking_slot_costs(%L, ''[]'')', bk), format('select kl_release_bl(%L)', bl),
    format('select kl_set_surrender_step(%L, ''sent'', true)', bl), format('select kl_request_dnd_waiver(%L, %L, 1, ''TEST'')', bk, (select container_id from booking_containers where booking_id = bk and container_id is not null limit 1)),
    format('select kl_settlement_agent_answer(%L, true, null)', ln)];

  -- 1. asked as a company the login does not belong to: refused, whoever asks
  for m in select distinct w.id, z.code from who w cross join (select distinct code from who) z where not exists (select 1 from who x where x.id = w.id and x.code = z.code) loop
    foreach q in array calls loop
      perform pg_temp.be(m.id, m.code); e := pg_temp.err(q);
      if e is null or e !~* 'not found|not allowed|do not have access|only an admin' then raise exception 'let in as %: % -> %', m.code, q, coalesce(e, 'done'); end if; bad := bad + 1;
    end loop;
    if kl_release_problem(bk) is distinct from 'Booking not found.' or kl_do_payment_problem(bk) is distinct from 'Booking not found.' then raise exception 'reads as %', m.code; end if;
  end loop;

  -- 2. everybody in every company of their own: the company that is asked is the one that is open, with the header and without it
  for m in select * from who loop
    perform pg_temp.be(null, null); update profiles set active_tenant_id = m.t where id = m.id;
    perform pg_temp.be(m.id, m.code); if auth_tenant_id() is distinct from m.t then raise exception 'own company with the header: % %', m.code, m.id; end if;
    perform pg_temp.be(m.id, null); if auth_tenant_id() is distinct from m.t then raise exception 'own company without the header: %', m.code; end if;
    -- the login saved another company meanwhile (a second window): the header still decides
    perform pg_temp.be(null, null); update profiles set active_tenant_id = (select y.tenant_id from memberships y where y.user_id = m.id order by (y.tenant_id = m.t) limit 1) where id = m.id;
    perform pg_temp.be(m.id, m.code); if auth_tenant_id() is distinct from m.t then raise exception 'the other window decided for %', m.code; end if; good := good + 1;
  end loop;

  -- 3. Kinetic's own people still do this work
  for m in select * from who where t = k loop
    perform pg_temp.be(m.id, 'kinetic');
    if can_read_nvocc() then select count(*) into n from kl_box_clock(bk); if n = 0 then raise exception 'own box clock'; end if;
      if kl_release_problem(bk) = 'Booking not found.' then raise exception 'own release check'; end if; end if;
    if kl_do_payment_problem(bk) = 'Booking not found.' then raise exception 'own DO check'; end if;
    if is_admin() or can('kl.do_desk.use') then e := pg_temp.err(calls[2]); if e is not null then raise exception 'own DO tick: %', e; end if; end if;
    if m.role = 'admin' then e := pg_temp.err(calls[3]); if e is not null then raise exception 'own slot cost: %', e; end if;
      e := pg_temp.err(calls[7]); if e is not null then raise exception 'own statement line: %', e; end if;
      e := pg_temp.err(calls[4]); if e ~* 'not found|not allowed' then raise exception 'own BL: %', e; end if; e := pg_temp.err(calls[5]); if e ~* 'not found|not allowed' then raise exception 'own surrender: %', e; end if;
      e := pg_temp.err(calls[6]); if e is not null and e !~ 'already waiting' then raise exception 'own waiver: %', e; end if; end if;
  end loop;
  perform pg_temp.be(null, null);

  -- 4. an invoice is made out to a party of its own company
  select id, party_id into ik, pk from invoices where tenant_id = k and status = 'Draft' and party_id is not null and locked_at is null and deleted_at is null limit 1;
  select id, party_id into ir, pr from invoices where tenant_id = r and status = 'Draft' and party_id is not null and locked_at is null and deleted_at is null limit 1;
  e := pg_temp.err(format('update invoices set party_id = %L where id = %L', pr, ik)); if e is null or e !~ 'does not exist in the master' then raise exception 'Kinetic invoice on an RKS party: %', e; end if;
  e := pg_temp.err(format('update invoices set party_id = %L where id = %L', pk, ir)); if e is null or e !~ 'does not exist in the master' then raise exception 'RKS invoice on a Kinetic party: %', e; end if;
  e := pg_temp.err(format('update invoices set party_id = party_id, remarks = ''TEST'' where id = %L', ir)); if e is not null then raise exception 'own party: %', e; end if;

  -- 5. an older invoice whose party is in the other list can still be saved as it is (saving writes the same party again)
  alter table invoices disable trigger ab_guard_invoice_party_company; update invoices set party_id = pk where id = ir; alter table invoices enable trigger ab_guard_invoice_party_company;
  e := pg_temp.err(format('update invoices set party_id = %L, remarks = ''TEST'' where id = %L', pk, ir)); if e is not null then raise exception 'older invoice: %', e; end if;
  perform pg_temp.be(null, null);
  if good <> (select count(*) from who) or good < 10 then raise exception 'only % own companies tried', good; end if;
  raise notice 'company boundary: ok (% refused calls, % own companies)', bad, good;
end $$;
rollback;
