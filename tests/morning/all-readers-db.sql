-- 4015: a morning summary for each person. Run on a local copy that has 4015; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/morning/all-readers-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.me() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.want(ok boolean, t text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAILED: %', t; end if; raise notice 'ok  %', t; end $$;
set client_min_messages = notice;
select public.rks_morning_summary() is not null as made \gset
do $$ declare
  c record; w record; r record; n int; v text; row_id uuid; other uuid; before int; fed uuid := (select id from tenants where company_kind not in ('rks', 'kinetic') limit 1);
  boss uuid; adm uuid := (select id from profiles where split_part(name, ' ', 1) = 'Ameya' and role::text = 'admin');
begin
  for c in select t.id, t.company_kind::text kind from tenants t where t.company_kind in ('rks', 'kinetic') order by 2 loop
    boss := (select recipient from rks_check_settings where tenant_id = c.id);
    for w in select p.id, split_part(p.name, ' ', 1) who, x.depts from (values ('Dhananjay', array['Containers', 'Sailing and arriving']), ('Chitra', array['Documents and delivery orders']), ('Sudarshan', array['Accounts'])) x(who, depts) join profiles p on split_part(p.name, ' ', 1) = x.who and p.role::text = 'staff' loop
      perform pg_temp.be(w.id, c.id);
      perform pg_temp.want(rks_morning_mine() = w.depts, c.kind || ' ' || w.who || ': own departments');
      select count(*) into n from rks_check_reports; perform pg_temp.want(n >= 1 and not exists (select 1 from rks_check_reports where for_user <> w.id), c.kind || ' ' || w.who || ': reads only the own summary');
      perform pg_temp.want(not exists (select 1 from rks_check_rows where for_user <> w.id or tenant_id <> c.id or not dept = any (w.depts)), c.kind || ' ' || w.who || ': only lines of the own departments and company');
      perform pg_temp.want(not exists (select 1 from rks_check_reports where kind <> 'morning'), c.kind || ' ' || w.who || ': no weekly check');
      perform pg_temp.want(not exists (select 1 from rks_check_rows where what || coalesce(note, '') ~* '\mbuy|\mprofit|\mmargin'), c.kind || ' ' || w.who || ': no buy or profit in any line');
      perform pg_temp.want(pg_temp.err('select * from rks_morning_readers') like 'permission denied%', c.kind || ' ' || w.who || ': cannot read who gets what');
      perform pg_temp.want(pg_temp.err(format('select _rks_morning_make_for(%L, %L, current_date, true)', c.id, boss)) like 'permission denied%', c.kind || ' ' || w.who || ': cannot make someone else''s');
      v := pg_temp.err('select rks_morning_refresh()'); perform pg_temp.want(v is null, c.kind || ' ' || w.who || ': Refresh works ' || coalesce(v, ''));
      -- "This is fine" is for the own list only
      select id into row_id from rks_check_rows where state = 'open' order by sort, id limit 1;
      if row_id is not null then
        v := pg_temp.err(format('select rks_check_say_fine(%L)', row_id)); perform pg_temp.want(v is null and (select state from rks_check_rows where id = row_id) = 'fine', c.kind || ' ' || w.who || ': This is fine ' || coalesce(v, ''));
        perform pg_temp.me();
        select count(*) into n from rks_check_rows a join rks_check_rows b on b.rule = a.rule and b.item_key = a.item_key and b.tenant_id = a.tenant_id and b.for_user = boss join rks_check_reports p on p.id = b.report_id and p.kind = 'morning' where a.id = row_id and b.state = 'fine';
        perform pg_temp.want(n = 0, c.kind || ' ' || w.who || ': the main reader still sees that line');
        perform pg_temp.be(w.id, c.id); perform rks_morning_refresh();
        perform pg_temp.want(not exists (select 1 from rks_check_rows a join rks_check_fine f on f.item_key = a.item_key and f.mark = a.mark where a.state = 'open'), c.kind || ' ' || w.who || ': it stays off after a refresh');
      end if;
      perform pg_temp.me(); select x.id into other from rks_check_rows x join rks_check_reports p on p.id = x.report_id and p.kind = 'morning' where x.for_user = boss and x.tenant_id = c.id and x.state = 'open' limit 1;
      perform pg_temp.be(w.id, c.id); v := pg_temp.err(format('select rks_check_say_fine(%L)', other));
      perform pg_temp.me(); perform pg_temp.want((select state from rks_check_rows where id = other) = 'open', c.kind || ' ' || w.who || ': cannot tick off a line of another person');
      -- somebody taken out of the company gets nothing
      delete from memberships where user_id = w.id and tenant_id = c.id; perform pg_temp.want(_rks_morning_depts(c.id, w.id) is null, c.kind || ' ' || w.who || ': out of the company, no summary');
    end loop;
    perform pg_temp.be(boss, c.id); perform pg_temp.want(cardinality(rks_morning_mine()) = 5 and pg_temp.err('select rks_morning_refresh()') is null, c.kind || ' main reader: all five, Refresh works');
    perform pg_temp.be(adm, c.id); perform pg_temp.want(cardinality(rks_morning_mine()) = 5 and pg_temp.err('select rks_morning_refresh()') is null, c.kind || ' second admin: all five, Refresh works');
    perform pg_temp.me();
    for r in select p.id, p.name from profiles p join memberships m on m.user_id = p.id and m.tenant_id = c.id where p.id <> boss and p.id <> adm and not exists (select 1 from rks_morning_readers x where x.user_id = p.id) loop
      perform pg_temp.be(r.id, c.id); if rks_morning_mine() is not null or pg_temp.err('select rks_morning_refresh()') is null or exists (select 1 from rks_check_rows) then raise exception 'FAILED: % gets something', r.id; end if; perform pg_temp.me();
    end loop;
    raise notice 'ok  % everybody else: nothing, and Refresh is refused', c.kind;
    perform pg_temp.want(not exists (select 1 from rks_check_reports where tenant_id = c.id and kind = 'morning' and status <> 'done'), c.kind || ': every summary is done');
  end loop;
  if fed is not null then perform pg_temp.want(not exists (select 1 from rks_morning_readers where tenant_id = fed) and not exists (select 1 from rks_check_reports where tenant_id = fed and kind = 'morning'), 'the third company: nothing made'); end if;
  select count(*) into before from rks_check_reports where kind = 'morning'; perform rks_morning_summary(); select count(*) into n from rks_check_reports where kind = 'morning'; perform pg_temp.want(n = before, 'a second run on the same day adds nothing');
end $$;
-- a line stands only with people who can open its page: agent statements and Kinetic's mail inbox are for Admins
select pg_temp.want((select count(*) from public.rks_check_rules where code in ('mk_soa', 'mk_mail', 'm_soa', 'm_soa_none', 'mk_agreement', 'm_close', 'm_kyc') and dept = 'Rates and approvals') = 7, 'agent statements, agreements, KYC and Kinetic mail stand with the Admins');
do $$ declare r tenants; n int; begin for r in select * from tenants where company_kind in ('rks', 'kinetic') loop
  insert into public.rks_mail_inbox (tenant_id, message_id, subject, matched, dismissed) values (r.id, 'test-' || r.id, 'test', false, false);
  select count(*) into n from public._rks_mng_gaps(r.id, current_date) f join public.rks_check_rules q on q.code = f.rule and r.company_kind::text = any (q.companies::text[]) where f.rule = case r.company_kind::text when 'rks' then 'm_mail' else 'mk_mail' end;
  perform pg_temp.want(n = 1, r.company_kind || ': an unmatched mail makes its line'); end loop; end $$;
set local role anon; select pg_temp.want(pg_temp.err('select public.rks_morning_mine()') like 'permission denied%', 'signed out: refused'); reset role;
select set_config('request.jwt.claims', '', true); select pg_temp.want(pg_temp.err('select public.rks_weekly_check()') is null, 'the weekly check still runs');
select pg_temp.want(not exists (select 1 from public.rks_check_reports p where kind = 'weekly' and not exists (select 1 from public.rks_check_settings s where s.recipient = p.for_user)), 'the weekly check is only for its one reader');
rollback;
