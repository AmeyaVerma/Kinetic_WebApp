-- What every function answers and how many rows every table shows, for the people of one company on real records of a LOCAL copy; each call is taken back.
-- One line per call with a fingerprint of the answer. Used by tests/release/fedrex-db.sh.   psql -d <copy> -v ten=<company id> -f tests/release/answers-db.sql
\set QUIET 1
\pset tuples_only on
\pset format unaligned
set statement_timeout='0';
begin;
create temp table out_(who text, f text, arg text, r text) on commit drop; grant all on out_ to public;
create or replace function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
 perform set_config('role','postgres',true); update public.profiles set active_tenant_id=t where id=u;
 perform set_config('app.auth_tenant_c','',true); perform set_config('request.jwt.claims', json_build_object('sub',u,'role','authenticated')::text,true);
 perform set_config('role','authenticated',true); perform public.auth_tenant_id(); end $$;
create or replace function pg_temp.one(q text) returns text language plpgsql as $$ declare h text; begin
  begin execute format('select md5(coalesce(string_agg(regexp_replace(regexp_replace(x::text,''\d\d:\d\d:\d\d[.\d+:]*'',''T'',''g''),''[0-9a-f]{8}-[0-9a-f-]{27}'',''U'',''g''),''|'' order by x::text),''''))||'' ''||count(*) from (%s) x',q) into h; raise exception '%', h using errcode='ZZ998';
  exception when sqlstate 'ZZ998' then return sqlerrm; when query_canceled then return 'timeout'; when others then return 'ERR '||sqlerrm; end; end $$;
create temp table a_ as
  select 'ff' k, id::text v from (select id from ff_shipments where tenant_id=:'ten' order by md5(id::text) limit 14) x
  union all select 'bk', id::text from (select id from bookings where tenant_id=:'ten' order by md5(id::text) limit 6) x
  union all select 'inv', id::text from (select id from invoices where tenant_id=:'ten' order by md5(id::text) limit 14) x
  union all select 'party', id::text from (select id from parties where tenant_id=:'ten' order by md5(id::text) limit 5) x
  union all select 'agent', id::text from (select id from agents where tenant_id=:'ten' order by md5(id::text) limit 4) x
  union all select 'ten', :'ten';
grant select on a_ to public;
create temp table f_ as select p.oid, p.oid::regprocedure::text sig, p.proname, p.pronargs-p.pronargdefaults need, (select string_agg(t::regtype::text,',' order by o) from unnest(p.proargtypes) with ordinality z(t,o) where o<=p.pronargs-p.pronargdefaults) ty, coalesce(p.proargnames[1],'') an
  from pg_proc p where pronamespace='public'::regnamespace and prokind='f' and prorettype not in ('trigger'::regtype,'event_trigger'::regtype) and proname !~ '(view_as_portal|pg_|http|zoho_sync|mfa|session)';
grant select on f_ to public;
do $$ declare u record; f record; a record; begin
 for u in select m.user_id from memberships m where m.tenant_id=(select v from a_ where k='ten')::uuid and m.user_id in ('03fa248f-d9df-4be8-b43b-8e43d22c40e2','be7d3715-3883-4584-82d2-323e96d64cc8','0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','594349ec-eea9-40e1-82c9-3cf75ec36ac2','2aee237f-6dc4-4a4a-8fc6-4d77839cd579') order by 1 loop
  perform pg_temp.be(u.user_id,(select v from a_ where k='ten')::uuid);
  for f in select * from f_ order by sig loop
   if not has_function_privilege(f.oid,'execute') then insert into out_ values(u.user_id,f.sig,'','no right'); continue; end if;
   if f.need=0 then insert into out_ values(u.user_id,f.sig,'',pg_temp.one(format('select * from public.%I()',f.proname)));
   elsif f.ty='uuid' then for a in select * from a_ where case when f.an ~ 'ff|ship' then k='ff' when f.an ~ 'booking|bk' then k in ('bk','ff') when f.an ~ 'inv' then k='inv' when f.an ~ 'party|cust' then k='party' when f.an ~ 'agent' then k='agent' when f.an ~ 'ten' then k='ten' else k in ('ff','inv') and v<'3' end loop
     insert into out_ values(u.user_id,f.sig,a.k||left(a.v,8),pg_temp.one(format('select * from public.%I(%L::uuid)',f.proname,a.v))); end loop;
   elsif f.ty='uuid,uuid' then for a in select * from a_ where k in ('ff','bk') loop insert into out_ values(u.user_id,f.sig,a.k||left(a.v,8),pg_temp.one(format('select * from public.%I(%s)',f.proname,case when a.k='bk' then quote_literal(a.v)||'::uuid,null::uuid' else 'null::uuid,'||quote_literal(a.v)||'::uuid' end))); end loop;
   elsif f.ty='date' then insert into out_ values(u.user_id,f.sig,'',pg_temp.one(format('select * from public.%I(date ''2026-12-01'')',f.proname)));
   elsif f.ty='date,date' then insert into out_ values(u.user_id,f.sig,'',pg_temp.one(format('select * from public.%I(date ''2026-11-01'',date ''2026-12-31'')',f.proname)));
   end if;
  end loop;
  for a in select * from a_ where k='bk' loop insert into out_ values(u.user_id,'booking_issue_problem BL',left(a.v,8),pg_temp.one(format('select public.booking_issue_problem(%L,''BL'')',a.v))),(u.user_id,'booking_issue_problem CRO',left(a.v,8),pg_temp.one(format('select public.booking_issue_problem(%L,''CRO'')',a.v))); end loop;
  for f in select c.relname from pg_class c where relkind in ('r','v') and relnamespace='public'::regnamespace and has_table_privilege(c.oid,'select') and relname not in ('profiles','_functions_before') order by 1 loop
   insert into out_ values(u.user_id,'rows '||f.relname,'',pg_temp.one(format('select count(*) from public.%I',f.relname))); end loop;
 end loop; perform set_config('role','postgres',true); end $$;
select who,f,arg,r from out_ order by 1,2,3;
rollback;
