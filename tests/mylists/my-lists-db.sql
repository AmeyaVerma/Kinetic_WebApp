-- 4045 (last call, remark and next call in my_list_mine since 4053): a list belongs to one person, at every company; nobody else reads or changes it; the last call follows the history. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
create temp table t_who as select (select p.id from profiles p join memberships m on m.user_id = p.id where p.status = 'Active' and m.role = 'admin' group by p.id order by count(*) desc, p.id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2', p.id limit 1) a,
  (select p.id from profiles p join memberships m on m.user_id = p.id where p.status = 'Active' and m.role = 'staff' order by p.id limit 1) b;
grant select on t_who to authenticated;
create function pg_temp.be(u uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true) $$;
create function pg_temp.no(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
set local role authenticated;
do $$ declare a uuid := (select t.a from t_who t); b uuid := (select t.b from t_who t); l uuid; l2 uuid; c uuid; s uuid; r uuid; n int; e text; d date := (now() at time zone 'Asia/Kolkata')::date; begin
  perform pg_temp.be(b);
  insert into my_lists (section, name) values ('Sales', 'TEST marbles') returning id into l;
  c := my_list_add_customer(l, jsonb_build_object('company', ' TEST Marble Co ', 'phone', '1', 'lanes', array['Mersin to Nhava Sheva'], 'last_called', d - 5, 'remark', 'asked for a rate'));
  assert (select company = 'TEST Marble Co' and phone = '1' and lanes = '{Mersin to Nhava Sheva}' from my_list_customers where id = c) and (select last_called = d - 5 from my_list_mine where customer_id = c), 'customer';
  insert into my_list_remarks (customer_id, kind, on_date, body) values (c, 'Call', d, 'ok') returning id into r;
  assert (select last_called = d from my_list_mine where customer_id = c), 'last call moves on';
  assert (select last_remark = 'ok' from my_list_mine where customer_id = c), 'last remark';
  insert into my_list_remarks (customer_id, kind, body) values (c, 'Note', 'a note');
  delete from my_list_remarks where id = r;
  assert (select last_called = d - 5 from my_list_mine where customer_id = c), 'last call follows the history';
  s := my_list_import_sheet('Sheet 1', 'TEST.xlsx', null, '["A","B"]', '[["1","2"],["3",""]]');
  assert (select array_agg(cells order by pos) = array['["1","2"]'::jsonb, '["3",""]'] from my_list_rows where list_id = s), 'sheet in order';
  e := pg_temp.no(format('insert into my_list_customers (list_id, company) values (%L, ''x'')', s)); assert e ~ 'row-level security', 'customer in a sheet';
  e := pg_temp.no(format('select my_list_add_customer(%L, %L)', l, jsonb_build_object('company', 'x', 'last_called', d + 1))); assert e ~ 'future', 'future call';
  e := pg_temp.no(format('insert into my_lists (user_id, section, name) values (%L, ''Sales'', ''x'')', a)); assert e ~ 'row-level security', 'list for somebody else';
  -- an Admin, and any other person
  perform pg_temp.be(a);
  assert (select count(*) = 0 from my_lists where id in (l, s)) and (select count(*) = 0 from my_list_customers where id = c) and (select count(*) = 0 from my_list_remarks where customer_id = c) and (select count(*) = 0 from my_list_rows where list_id = s), 'nobody else reads it';
  update my_list_customers set company = 'x' where id = c; get diagnostics n = row_count; assert n = 0, 'nobody else changes it';
  e := pg_temp.no(format('select my_list_add_customer(%L, ''{"company":"x"}'')', l)); assert e ~ 'row-level security', 'nobody else adds';
  e := pg_temp.no(format('insert into my_list_remarks (customer_id, body) values (%L, ''x'')', c)); assert e ~ 'row-level security', 'nobody else remarks';
  e := pg_temp.no(format('insert into my_list_rows (list_id, pos, cells) values (%L, 9, ''[]'')', s)); assert e ~ 'row-level security', 'nobody else adds rows';
  -- somebody without a company (a portal login)
  perform pg_temp.be(gen_random_uuid());
  e := pg_temp.no('insert into my_lists (section, name) values (''Sales'', ''x'')'); assert e ~ 'row-level security', 'portal login';
end $$;
-- the same at every company the person opens
reset role;
do $$ declare b uuid := (select t.b from t_who t); t uuid; n int; begin
  for t in select id from tenants loop
    perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
    update profiles set active_tenant_id = t where id = b;
    set local role authenticated; perform pg_temp.be(b); select count(*) into n from my_lists where name in ('TEST marbles', 'Sheet 1'); reset role;
    assert n = 2, 'not the same at every company';
  end loop;
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);
  update profiles set status = 'Suspended' where id = b;
  set local role authenticated; perform pg_temp.be(b); select count(*) into n from my_lists; reset role; assert n = 0, 'suspended login';
end $$;
set local role anon;
do $$ declare e text := pg_temp.no('select 1 from public.my_lists'); begin assert e ~ 'permission denied', 'anon'; end $$;
rollback;
\echo my lists: ok
