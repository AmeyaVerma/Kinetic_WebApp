#!/usr/bin/env bash
# My Views (SQL 4000): only the person's own rows, in the company they were made in. On a LOCAL copy only: tests/views/my-views-db.sh <db>
set -euo pipefail
psql -XAtq -v ON_ERROR_STOP=1 -d "$1" <<'SQL'
begin;
create temp table w on commit drop as select r.user_id u, r.tenant_id t, row_number() over (order by r.tenant_id, r.user_id) n from user_roles r;
create temp table p on commit drop as select (select u from w where n = 1) a, (select t from w where n = 1) t, (select w2.u from w w2 where w2.t = (select t from w where n = 1) and w2.u <> (select u from w where n = 1) limit 1) b;
grant select on p to authenticated;
do $$
declare v p; k int; tn text := (select 1::text);
begin
  select * into v from p;
  assert v.b is not null, 'needs two people in one company';
  perform set_config('request.jwt.claims', json_build_object('sub', v.a, 'role', 'authenticated')::text, true);
  set local role authenticated;
  insert into my_views (name, path, kept, tenant_id) values ('Pending VGM', '/freight', '{"a":1}', auth_tenant_id());
  select count(*) into k from my_views; assert k = 1, 'the maker sees it';
  begin insert into my_views (name, path) values (' pending vgm', '/nvocc'); raise exception 'same name went in twice'; exception when unique_violation then null; end;
  begin insert into my_views (name, path) values ('x', 'https://bad.example'); raise exception 'an outside address went in'; exception when check_violation then null; end;
  begin insert into my_views (name, path, user_id) values ('y', '/nvocc', v.b); raise exception 'made a view for someone else'; exception when insufficient_privilege then null; end;
  begin update my_views set user_id = v.b; raise exception 'gave a view away' using errcode = 'XX001'; exception when raise_exception or insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', json_build_object('sub', v.b, 'role', 'authenticated')::text, true);
  select count(*) into k from my_views; assert k = 0, 'a colleague sees nothing';
  delete from my_views; update my_views set name = 'z';
  perform set_config('request.jwt.claims', json_build_object('sub', v.a, 'role', 'authenticated')::text, true);
  select count(*) into k from my_views where name = 'Pending VGM'; assert k = 1, 'a colleague changed or deleted it';
  reset role; set local role anon;
  begin perform 1 from my_views; raise exception 'open without a login' using errcode = 'XX001'; exception when insufficient_privilege then null; end;
end $$;
rollback;
select 'PASS my views: own rows only';
SQL
