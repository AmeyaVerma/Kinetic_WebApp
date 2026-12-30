-- 4053: one set of lists for a pair; calls, texts, next call and remarks stay each person's own; the words of a remark are read one way only. Everything is rolled back.
\set ON_ERROR_STOP on
begin;
create temp table t_who as select '594349ec-eea9-40e1-82c9-3cf75ec36ac2'::uuid a, '2aee237f-6dc4-4a4a-8fc6-4d77839cd579'::uuid b,
  (select p.id from profiles p join memberships m on m.user_id = p.id where p.status = 'Active' and m.role = 'admin' and p.id not in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579') limit 1) c;
grant select on t_who to authenticated;
create function pg_temp.be(u uuid) returns void language sql as $$ select set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true), set_config('request.jwt.claim.sub', u::text, true) $$;
create function pg_temp.no(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare x text[]; begin
  foreach x slice 1 in array array[['Remarks','remark'],['REMARK','remark'],['Last called','private'],['LAST CALL','private'],['Last texted','private'],['Last Called/Texted','private'],['Last remark & last called','private'],['Next call','private'],['Called on','private'],['Last contacted','private'],
    ['Customer',''],['POL',''],['Rate',''],['Contact',''],['Lastly',''],['Phone no.',''],['Last rate',''],['Remarkable','']] loop
    assert _my_list_own_column(x[1]) = x[2], x[1]; end loop;
end $$;
set local role authenticated;
do $$ declare a uuid := (select t.a from t_who t); b uuid := (select t.b from t_who t); o uuid := (select t.c from t_who t); l uuid; l2 uuid; c uuid; s uuid; r uuid; r2 uuid; n int; e text; j jsonb; d date := (now() at time zone 'Asia/Kolkata')::date; begin
  perform pg_temp.be(a);
  insert into my_lists (section, name) values ('Sales', 'TEST marbles') returning id into l;
  c := my_list_add_customer(l, jsonb_build_object('company', 'TEST Marble Co', 'people', '[{"name":"TEST One","designation":"Owner","phone":"1","email":"a@b.co","state":"Gujarat"},{"name":"TEST Two","designation":"Accounts","phone":"2","email":"","state":"Rajasthan"}]'::jsonb, 'last_called', d - 5, 'remark', 'A secret call words', 'next_call', d + 2));
  insert into my_list_remarks (customer_id, kind, on_date) values (c, 'Text', d - 1);
  insert into my_list_remarks (customer_id, kind, on_date, body) values (c, 'Note', d - 2, 'A note words') returning id into r;
  assert (select last_called = d - 5 and last_texted = d - 1 and last_remark = 'A note words' and next_call = d + 2 from my_list_mine where customer_id = c), 'a: own';
  assert (select person = 'TEST One' and jsonb_array_length(people) = 2 and last_called is null and next_call is null and last_remark is null from my_list_customers where id = c), 'nothing private in the shared row';
  s := my_list_import_sheet('TEST sheet', 'T.xlsx', null, '["Customer","Remarks","Last called","Rate"]', '[["X","A words","05/12/2026","10"],["Y","","",""]]');
  assert (select bool_and(cells->>1 = '' and cells->>2 = '') from my_list_rows where list_id = s), 'own cells out of the shared row';
  assert (select array_agg(x.cells order by x.pos) = array['["X","A words","05/12/2026","10"]'::jsonb, '["Y","","",""]'] from my_list_sheet(s) x), 'a: sheet as typed';
  select id into r2 from my_list_rows where list_id = s and pos = 1;

  l2 := my_list_import_customers('TEST sheet of customers', 'T.xlsx', '[{"company":"TEST Co 1","people":[{"name":"P1","designation":"","phone":"1","email":"","state":""},{"name":"P2","designation":"","phone":"","email":"","state":""}],"offices":["Belapur","Vashi"],"details":[{"label":"Source","value":"S"}],"lanes":["All"],"remark":"R"},{"company":"TEST Co 2"}]');
  assert (select section = 'Sales' from my_lists where id = l2) and (select offices = '{Belapur,Vashi}' and details->0->>'value' = 'S' and jsonb_array_length(people) = 2 from my_list_customers where list_id = l2 and company = 'TEST Co 1'), 'a customer sheet as a list, offices and other columns kept';
  assert (select m.last_remark = 'R' and m.last_called is null from my_list_mine m join my_list_customers x on x.id = m.customer_id where x.list_id = l2), 'a remark is no call';
  e := pg_temp.no($q$select my_list_import_customers('TEST none', null, '[{"company":"ok"},{"company":" "}]')$q$); assert e is not null and not exists (select 1 from my_lists where name = 'TEST none'), 'all or nothing';
  perform pg_temp.be(b); -- the other of the pair
  assert (select count(*) = 1 from my_lists where id = l) and (select people->1->>'state' = 'Rajasthan' from my_list_customers where id = c), 'b: sees the list and the people';
  assert (select count(*) = 0 from my_list_mine where customer_id = c) and (select count(*) = 0 from my_list_remarks where customer_id = c) and (select count(*) = 0 from my_list_cells_mine), 'b: no calls, texts or days';
  j := my_list_their_remarks(c); assert jsonb_array_length(j->c::text) = 2 and j::text !~ '(Call|Text|20\d\d-)' and j->c::text->0->>'body' = 'A note words', 'b: reads the words only, newest first';
  assert jsonb_array_length(my_list_their_remarks()->c::text) = 1, 'b: newest of each';
  assert (select x.cells = '["X","","","10"]' and x.theirs = '{"1":"A words"}' from my_list_sheet(s) x where x.id = r2), 'b: sheet with the remark beside, no last called';
  update my_list_customers set company = 'TEST Marble Co 2' where id = c; get diagnostics n = row_count; assert n = 1, 'b: changes the customer';
  insert into my_list_remarks (customer_id, kind, on_date, body) values (c, 'Call', d, 'B words');
  assert (select last_called = d and last_remark = 'B words' and last_texted is null and next_call is null from my_list_mine where customer_id = c), 'b: own';
  update my_list_remarks set body = 'x' where id = r; get diagnostics n = row_count; assert n = 0, 'b: cannot change the other''s remark';
  delete from my_list_remarks where id = r; get diagnostics n = row_count; assert n = 0, 'b: cannot delete it';
  e := pg_temp.no(format('insert into my_list_remarks (customer_id, user_id, body) values (%L, %L, ''x'')', c, a)); assert e ~ 'row-level security', 'b: not in the other''s name';
  perform my_list_cell_save(r2, 3, '20'), my_list_cell_save(r2, 1, 'B cell'), my_list_cell_save(r2, 2, '30/12/2026');
  assert (select x.cells = '["X","B cell","30/12/2026","20"]' and x.theirs = '{"1":"A words"}' from my_list_sheet(s) x where x.id = r2), 'b: own cells';
  l2 := my_list_import_sheet('TEST b sheet', 'T.xlsx', null, '["Customer"]', '[["Z"]]');
  e := pg_temp.no('select * from my_list_pairs'); assert e ~ 'permission denied', 'pairs are closed';

  perform pg_temp.be(a);
  assert (select company = 'TEST Marble Co 2' from my_list_customers where id = c), 'a: has the change';
  assert (select count(*) = 1 from my_list_sheet(l2)), 'a: has the sheet b added';
  assert (select last_called = d - 5 and last_remark = 'A note words' from my_list_mine where customer_id = c) and my_list_their_remarks() = '{}', 'a: own unchanged, b''s remarks not shown';
  assert (select x.cells = '["X","A words","05/12/2026","20"]' and x.theirs is null from my_list_sheet(s) x where x.id = r2), 'a: sheet';
  delete from my_list_remarks where id = r; assert (select last_remark = 'A secret call words' from my_list_mine where customer_id = c), 'a: back to the one before';
  -- a page that was open before the release writes the whole row
  update my_list_rows set cells = '["X","A old page","","21"]' where id = r2;
  assert (select cells = '["X","","","21"]' from my_list_rows where id = r2) and (select x.cells = '["X","A old page","05/12/2026","21"]' from my_list_sheet(s) x where x.id = r2), 'whole row from an old page';
  -- a column renamed in and out
  perform my_list_column_save(s, 3, 'Last texted'); assert (select x.cells->>3 = '21' from my_list_sheet(s) x where x.id = r2) and (select cells->>3 = '' from my_list_rows where id = r2), 'becomes own';
  perform my_list_column_save(s, 3, 'Rate'), my_list_column_save(s, 1, 'Info'), my_list_column_save(s, 4, 'New'); assert (select cells = '["X","A old page","","21"]' from my_list_rows where id = r2) and (select jsonb_array_length(columns) = 5 from my_lists where id = s), 'becomes shared';
  perform my_list_cell_save(r2, 4, 'n'); assert (select cells->>4 = 'n' from my_list_rows where id = r2), 'cell in the added column';
  e := pg_temp.no(format('select my_list_cell_save(%L, 9, ''x'')', r2)); assert e ~ 'not there', 'no such column';
  perform pg_temp.be(b); assert (select x.cells->>1 = 'A old page' and x.cells->>2 = '30/12/2026' from my_list_sheet(s) x where x.id = r2) and (select body = 'B cell' from my_list_cells_mine where row_id = r2 and col = 1), 'b: what b wrote stays b''s';

  perform pg_temp.be(o); -- another Admin
  assert (select count(*) = 0 from my_lists where id in (l, s)) and (select count(*) = 0 from my_list_customers where id = c) and my_list_their_remarks(c) = '{}' and (select count(*) = 0 from my_list_shared_with()), 'nobody else';
  e := pg_temp.no(format('select * from my_list_sheet(%L)', s)); assert e ~ 'not in your lists', 'nobody else: sheet';
  e := pg_temp.no(format('select my_list_cell_save(%L, 0, ''x'')', r2)); assert e ~ 'not there', 'nobody else: cell';
  e := pg_temp.no(format('insert into my_list_mine (customer_id) values (%L)', c)); assert e ~ 'row-level security', 'nobody else: mine';
end $$;
reset role;
update profiles set status = 'Suspended' where id = (select b from t_who);
set local role authenticated;
do $$ begin perform pg_temp.be((select b from t_who)); assert (select count(*) = 0 from my_lists) and my_list_their_remarks() = '{}' and (select count(*) = 0 from my_list_shared_with()), 'suspended login'; end $$;
set local role anon;
do $$ declare q text; begin foreach q in array array['select 1 from my_list_mine', 'select 1 from my_list_cells_mine', 'select my_list_their_remarks()', 'select my_list_shared_with()'] loop assert pg_temp.no(q) ~ 'permission denied', q; end loop; end $$;
rollback;
\echo shared lists: ok
