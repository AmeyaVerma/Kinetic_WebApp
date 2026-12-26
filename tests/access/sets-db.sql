-- A2 as the real people (SQL 3621, 3622). On a local copy with every migration; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/sets-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.refused(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare
  rks uuid := (select id from tenants where company_kind = 'rks'); kin uuid := (select id from tenants where company_kind = 'kinetic');
  sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; dha uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  t uuid; s record; k text; m text; n int; nv int; ff int;
begin
  if exists (select 1 from access_sets a, unnest(a.keys) x where not exists (select 1 from access_catalogue c where c.key = x and not c.retired)) then raise exception 'a set holds a box that is not offered'; end if;
  -- the job goes to the right person, and not to a test login even when it is active
  if (_work_person(kin, 'documents'), _work_person(kin, 'accounts'), _work_person(kin, 'containers')) is distinct from (chi, sud, dha) then raise exception 'jobs at Kinetic'; end if;
  if (_work_person(rks, 'documents'), _work_person(rks, 'accounts'), _work_person(rks, 'containers')) is distinct from (chi, sud, dha) then raise exception 'jobs at RKS'; end if;
  select x.user_id into strict t from memberships x join profiles p on p.id = x.user_id where x.tenant_id = kin and x.role = 'staff' and p.status = 'Suspended' and p.name ~* '\mtest\M' order by 1 limit 1;
  set local session_replication_role = replica; update profiles set status = 'Active', name = 'AAA Test' where id = t; set local session_replication_role = origin;
  insert into access_grants (tenant_id, user_id, key, granted_by) values (kin, t, 'acc.receipts.use', 'test'), (kin, t, 'home.card.missing.view', 'test') on conflict do nothing;
  if _work_person(kin, 'accounts') <> sud or _work_person(kin, 'documents') <> chi then raise exception 'a test login got the job'; end if;
  raise notice 'ok jobs';
  -- the three people hold exactly their set
  for s in select * from (values ('Documents', chi), ('Accounts', sud), ('Containers', dha)) v(name, who) loop
    if exists (select 1 from access_sets a, unnest(a.keys) x where a.company_kind = 'kinetic' and a.name = s.name and not access_new(kin, s.who, 'staff', x) and x not like 'master.%.remove.use') then raise exception '% has less than the set', s.name; end if;
    if exists (select 1 from access_grants g join access_catalogue c on c.key = g.key and not c.retired where g.tenant_id = kin and g.user_id = s.who and not g.key = any ((select keys from access_sets a where a.company_kind = 'kinetic' and a.name = s.name)::text[])) then raise exception '% has more than the set', s.name; end if;
  end loop;
  -- the five "remove or archive" boxes stay on record (3731) and still open nothing for staff
  if (select count(*) from access_grants g where g.tenant_id = kin and g.user_id in (chi, sud) and g.key like 'master.%.remove.use') <> 10 or access_new(kin, chi, 'staff', 'master.parties.remove.use') or access_new(kin, sud, 'staff', 'master.vendors.remove.use') then raise exception 'master remove boxes'; end if;
  -- an Admin applies a set, exactly
  perform pg_temp.be(sid, kin);
  if (select count(*) from access_sets) <> 3 then raise exception 'an Admin at Kinetic reads the three sets'; end if;
  -- "Reset to it" on Chitra and Sudarshan: no offered box goes
  for s in select * from (values ('Documents', chi), ('Accounts', sud)) v(name, who) loop
    n := (select count(*) from person_grants(s.who) where granted);
    perform rks_access_set_apply(s.who, (select keys from access_sets where name = s.name), true);
    if (select count(*) from person_grants(s.who) where granted) <> n then raise exception 'Reset took a box off %', s.name; end if;
  end loop;
  perform rks_access_set_apply(t, (select keys from access_sets where name = 'Containers'), true);
  perform set_config('role', 'postgres', true);
  if exists (select key from access_grants where tenant_id = kin and user_id = t except select unnest(keys) from access_sets where name = 'Containers') or exists (select unnest(keys) from access_sets where name = 'Containers' except select key from access_grants where tenant_id = kin and user_id = t) then raise exception 'Reset is not exact'; end if;
  if exists (select 1 from access_grants where tenant_id = kin and user_id = t and (kl_money_key(key) or profit_key(key) or rks_sensitive_key(key) or key ~ '^(acc|fin)\.')) then raise exception 'money in Containers'; end if;
  perform pg_temp.be(sid, kin);
  -- anything that is not one of Kinetic's sets is refused, and so is a hidden box
  if pg_temp.refused(format('select public.rks_access_set_apply(%L, array[''bookings.list.view'',''rb.container.view'',''rb.documents.view'',''rb.overview.view'',''rb.shipment.view''], true)', t)) is distinct from 'That access set does not belong to this company.' then raise exception 'another set was taken'; end if;
  if pg_temp.refused(format('select public.set_grant(%L, ''kb.yard.view'', true)', t)) is null then raise exception 'a hidden box could be ticked'; end if;
  if exists (select 1 from person_grants(chi) where key = 'kb.yard.view') then raise exception 'a hidden box is offered'; end if;
  perform pg_temp.be(sid, rks); if (select count(*) from access_sets) <> 0 then raise exception 'RKS reads Kinetic sets'; end if;
  raise notice 'ok sets';
  -- the lists open for Dhananjay; money and other people's work do not
  perform pg_temp.be(dha, kin);
  select count(*) into nv from bookings; select count(*) into ff from ff_shipments;
  if nv = 0 or ff = 0 or not can('kbookings.nvocc_list.view') or not can('kbookings.ff_list.view') then raise exception 'lists: % %', nv, ff; end if;
  if can('rb.reuse.use') or can('rb.documents.share_portal.use') or can('rb.comments.use') then raise exception 'a right that should be gone'; end if;
  if not can('kl.do_desk.use') or not can('mnr.jobs.use') or not can('rb.lifecycle.container_dates.use') or not can('rb.container.repairs.use') then raise exception 'a right that should have stayed'; end if;
  if pg_temp.refused('select sell_amount from public.ff_shipments limit 1') is null then raise exception 'the sell of a booking can be read'; end if;
  if (select count(*) from access_sets) <> 0 then raise exception 'staff read the sets'; end if;
  foreach t in array array[chi, sud] loop perform pg_temp.be(t, kin);
    if can('master.lines.use') or can('master.lifecycle_steps.use') then raise exception 'lines and steps are for Admins'; end if;
    update lines set name = name where tenant_id = kin; get diagnostics n = row_count; if n > 0 then raise exception 'a line was changed'; end if;
    update lifecycle_steps set name = name where tenant_id = kin; get diagnostics n = row_count; if n > 0 then raise exception 'a step was changed'; end if;
  end loop;
  perform set_config('role', 'postgres', true); raise notice 'ok people';
end $$;
rollback;
