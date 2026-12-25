-- 3441 (M1): the morning summary itself, for one reader. Monday to Saturday the database makes it just before 8:00 (IST), and the reader can check again at any time.
--  * It uses the tables, the reader, the "This is fine" list and the privacy lock of the weekly check (3421): forced row level security, the reader's own rows only,
--    nobody else, Admins included. The timed job answers with one word.
--  * One report a day (kind 'morning'). Checking again updates that report: a line that is no longer true is marked done and stays readable, it never just vanishes.
--  * No to-do item, no bell notice, no mail, no push: the button in his to-do list reads this report.

alter table public.rks_check_settings add column if not exists morning_on boolean not null default true;
alter table public.rks_check_reports add column if not exists checked_at timestamptz, add column if not exists opened_at timestamptz;
-- morning only: the second line, the tag and its colour, whether it is for today, when it was found done, and whether that was before this summary
alter table public.rks_check_rows add column if not exists note text, add column if not exists tag text, add column if not exists tone text, add column if not exists is_today boolean not null default false,
  add column if not exists done_at timestamptz, add column if not exists done_before boolean not null default false;

create or replace function public._rks_morning_facts(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text, failed text)
language plpgsql stable security definer set search_path to 'public' as $$
declare r record;
begin
  if not public.is_rks_tenant(p_tenant) then return; end if;
  for r in select q.source::text src, array_agg(q.code) codes from public.rks_check_rules q where q.active and 'morning' = any (q.reports) group by 1 order by 1 loop
    begin -- a department that breaks never stops the others: it gives one row per rule saying so
      return query execute format('select f.*, null::text from %s($1, $2) f where f.rule = any ($3)', r.src) using p_tenant, p_day, r.codes;
    exception when others then
      return query select c, null::text, ''::text, null::uuid, null::text, null::text, null::text, null::text, null::text, false, 0, null::text, sqlerrm from unnest(r.codes) c;
    end;
  end loop;
end $$;

-- makes the day's report, or checks it again. p_morning = the timed job: from here on "done" means done since this moment.
create or replace function public._rks_morning_make(p_tenant uuid, p_day date, p_morning boolean) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_user uuid; v_prev uuid; v_new boolean := false; v_bad text[]; f jsonb; g jsonb; v_past text[];
begin
  select s.recipient into v_user from public.rks_check_settings s where s.tenant_id = p_tenant;
  if v_user is null or not public.is_rks_tenant(p_tenant) then return null; end if;
  perform pg_advisory_xact_lock(hashtext('rks_morning'), hashtext(p_tenant::text)); -- two presses, or the job and a press
  select r.id into v_id from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = 'morning' and r.for_day = p_day;
  select r.id into v_prev from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = 'morning' and r.for_user = v_user and r.for_day < p_day and r.status = 'done' order by r.for_day desc limit 1;
  if v_id is null then
    insert into public.rks_check_reports (tenant_id, for_user, kind, for_day, is_first) values (p_tenant, v_user, 'morning', p_day, v_prev is null) returning id into v_id; v_new := true;
  else
    v_new := not exists (select 1 from public.rks_check_rows where report_id = v_id); -- the first try failed
    update public.rks_check_reports set status = 'done', health = null, for_user = v_user, made_at = case when p_morning or status = 'failed' then now() else made_at end, opened_at = case when p_morning then null else opened_at end where id = v_id;
    if p_morning then update public.rks_check_rows set done_before = true where report_id = v_id and state = 'fixed'; end if;
  end if;

  select coalesce(jsonb_agg(to_jsonb(x)), '[]') into f from public._rks_morning_facts(p_tenant, p_day) x;
  select coalesce(array_agg(distinct e ->> 'rule'), '{}') into v_bad from jsonb_array_elements(f) e where e ->> 'failed' is not null;

  select coalesce(jsonb_agg(to_jsonb(y)), '[]') into g from (
  select distinct on (x.item_key)
         case when exists (select 1 from public.rks_check_fine n where n.tenant_id = p_tenant and n.for_user = v_user and n.undone_at is null and n.item_key = x.item_key and n.mark = x.mark) then 'fine' else 'open' end state,
         q.code rule, q.grp, q.dept, q.who, q.title, q.fix, (q.sort / 1000) * 1000 + x.rank sort, x.item_key, x.mark, x.item, x.ref, x.what, x.note, x.tag, x.tone, coalesce(x.is_today, false) is_today, x.link,
         coalesce((select min(p.first_seen) from public.rks_check_rows p where p.report_id = v_prev and p.item_key = x.item_key and p.state <> 'fixed' and not q.one_week), p_day) first_seen
    from jsonb_to_recordset(f) x(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text, failed text) join public.rks_check_rules q on q.code = x.rule
   where x.failed is null order by x.item_key, x.rank) y;

  update public.rks_check_rows w set state = m.state, rule = m.rule, dept = m.dept, who = m.who, title = m.title, fix = m.fix, sort = m.sort, mark = m.mark, item = m.item, ref = m.ref, what = m.what, note = m.note, tag = m.tag, tone = m.tone,
         is_today = m.is_today, link = m.link, done_at = null, done_before = false from jsonb_populate_recordset(null::public.rks_check_rows, g) m where w.report_id = v_id and w.item_key = m.item_key;
  insert into public.rks_check_rows (report_id, tenant_id, for_user, state, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, note, tag, tone, is_today, link, first_seen)
  select v_id, p_tenant, v_user, m.state, m.rule, m.grp, m.dept, m.who, m.title, m.fix, m.sort, m.item_key, m.mark, m.item, m.ref, m.what, m.note, m.tag, m.tone, m.is_today, m.link, m.first_seen
    from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.state = 'open' and not exists (select 1 from public.rks_check_rows w where w.report_id = v_id and w.item_key = m.item_key);
  -- open here a moment ago and no longer true: done. A department that could not be checked says nothing, so its lines stay open.
  update public.rks_check_rows w set state = 'fixed', done_at = now() where w.report_id = v_id and w.state = 'open' and w.rule <> all (v_bad) and not exists (select 1 from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.item_key = w.item_key);
  -- the last summary's open lines that are gone this morning are said once. A line that only fell out of a rule's days (it would still stand on that day) is not done, so it is not called done.
  if v_new and v_prev is not null then
    select coalesce(array_agg(x.item_key) filter (where x.failed is null), '{}') into v_past from public._rks_morning_facts(p_tenant, (select r.for_day from public.rks_check_reports r where r.id = v_prev)) x;
    insert into public.rks_check_rows (report_id, tenant_id, for_user, state, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, note, tag, tone, is_today, link, first_seen, done_at, done_before)
    select v_id, p_tenant, v_user, case when p.rule = any (v_bad) then 'open' else 'fixed' end, p.rule, p.grp, p.dept, p.who, p.title, p.fix, p.sort, p.item_key, p.mark, p.item, p.ref, p.what, p.note, p.tag, p.tone, false, p.link, p.first_seen,
           case when p.rule = any (v_bad) then null else now() end, p.rule <> all (v_bad)
      from public.rks_check_rows p join public.rks_check_rules q on q.code = p.rule and q.active and 'morning' = any (q.reports) and not q.one_week
     where p.report_id = v_prev and p.state = 'open' and not exists (select 1 from jsonb_populate_recordset(null::public.rks_check_rows, g) m where m.item_key = p.item_key)
       and (p.rule = any (v_bad) or p.item_key <> all (v_past));
  end if;
  update public.rks_check_reports set checked_at = now(), missing = (select count(*) from public.rks_check_rows where report_id = v_id and state = 'open'), to_correct = 0,
         health = (select 'Could not be checked: ' || string_agg(q.title, ', ' order by q.sort) || '.' from public.rks_check_rules q where q.code = any (v_bad)) where id = v_id;
  return v_id;
end $$;

-- the job. It runs twice (7:58 and 8:05): the second time does something only when the first one failed.
create or replace function public.rks_morning_summary() returns text language plpgsql security definer set search_path to 'public' as $$
declare s record; v_now timestamp := now() at time zone 'Asia/Kolkata';
begin
  for s in select * from public.rks_check_settings where morning_on loop
    if exists (select 1 from public.rks_check_reports x where x.tenant_id = s.tenant_id and x.kind = 'morning' and x.for_day = v_now::date and x.status = 'done' and (x.made_at at time zone 'Asia/Kolkata') >= v_now::date + time '07:50') then continue; end if;
    begin
      perform public._rks_morning_make(s.tenant_id, v_now::date, true);
    exception when others then
      insert into public.rks_check_reports (tenant_id, for_user, kind, for_day, status, health) values (s.tenant_id, s.recipient, 'morning', v_now::date, 'failed', left(sqlerrm, 300))
        on conflict (tenant_id, kind, for_day) do nothing; -- one he made himself earlier stays
    end;
  end loop;
  return 'done';
end $$;

-- "Refresh" on the page: today's list, checked now. Only the reader, only while RKS is open.
create or replace function public.rks_morning_refresh() returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_id uuid;
begin
  if auth.uid() is null or not exists (select 1 from public.rks_check_settings s where s.tenant_id = v_t and s.recipient = auth.uid()) then raise exception 'You cannot open this.' using errcode = 'insufficient_privilege'; end if;
  v_id := public._rks_morning_make(v_t, (now() at time zone 'Asia/Kolkata')::date, false);
  update public.rks_check_reports set opened_at = now() where id = v_id;
  return v_id;
end $$;
-- the red dot goes once he has opened that day's summary
create or replace function public.rks_morning_opened(p_report uuid) returns void language sql security definer set search_path to 'public' as $$
  update public.rks_check_reports set opened_at = now() where id = p_report and kind = 'morning' and opened_at is null and for_user = auth.uid() and tenant_id = public.auth_tenant_id()
$$;

revoke all on function public._rks_morning_facts(uuid, date), public._rks_morning_make(uuid, date, boolean), public.rks_morning_summary() from public, anon, authenticated, service_role;
revoke all on function public.rks_morning_refresh(), public.rks_morning_opened(uuid) from public, anon, service_role;
grant execute on function public.rks_morning_refresh(), public.rks_morning_opened(uuid) to authenticated;

-- Monday to Saturday 2:28 and 2:35 UTC = 7:58 and 8:05 in India
select cron.schedule('rks-morning-summary', '28,35 2 * * 1-6', 'select public.rks_morning_summary()');
