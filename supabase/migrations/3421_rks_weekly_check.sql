-- 3421 (W1): the weekly RKS system check itself. Every Friday 22:30 (IST) the database keeps one report and puts one item in the reader's own to-do list.
--  * One reader, named in rks_check_settings. Row level security is forced: the reader sees his reports while RKS is open, and nobody else does, Admins included.
--    There is no function that shows a report to anyone, and the timed job answers with one word, so the job log says nothing either.
--  * "This is fine" (rks_check_fine) takes a row off this report and stops it coming back, until the value itself changes. It can be undone.
--  * The to-do item is an ordinary my_todos row (2410: only its owner can read it) that also remembers which report it opens. No bell notice, no mail, no push.
-- kind is 'weekly' today; another report can use the same tables.

create table if not exists public.rks_check_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  for_user uuid not null references auth.users(id),
  kind text not null default 'weekly',
  for_day date not null,
  made_at timestamptz not null default now(),
  status text not null default 'done' check (status in ('done', 'failed')),
  is_first boolean not null default false,
  to_correct integer not null default 0,
  missing integer not null default 0,
  health text,
  unique (tenant_id, kind, for_day)
);
create table if not exists public.rks_check_rows (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.rks_check_reports(id),
  tenant_id uuid not null,
  for_user uuid not null,
  state text not null default 'open' check (state in ('open', 'fixed', 'fine')),
  rule text not null, grp text not null, dept text not null, who text not null, title text not null, fix text not null, sort integer not null,
  item_key text not null, mark text not null default '', item uuid, ref text, what text not null, link text, first_seen date not null
);
create index if not exists rks_check_rows_report on public.rks_check_rows (report_id, sort);
create table if not exists public.rks_check_fine (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null, for_user uuid not null,
  item_key text not null, mark text not null default '', title text not null, ref text, what text not null,
  said_at timestamptz not null default now(), undone_at timestamptz
);
create unique index if not exists rks_check_fine_live on public.rks_check_fine (tenant_id, for_user, item_key, mark) where undone_at is null;

do $x$
declare t text;
begin
  foreach t in array array['rks_check_reports', 'rks_check_rows', 'rks_check_fine'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "the reader only" on public.%I', t);
    execute format('create policy "the reader only" on public.%I for select to authenticated using (for_user = (select auth.uid()) and tenant_id = (select public.auth_tenant_id()))', t);
  end loop;
end $x$;
-- the reader's screens ask this row whether to show "Weekly check" at all
grant select on public.rks_check_settings to authenticated;
drop policy if exists "the reader only" on public.rks_check_settings;
create policy "the reader only" on public.rks_check_settings for select to authenticated using (recipient = (select auth.uid()) and tenant_id = (select public.auth_tenant_id()));

-- the to-do item knows its report. Nobody may empty the whole table either (2410 left that right behind).
alter table public.my_todos add column if not exists kind text, add column if not exists ref_id uuid;
revoke truncate, references, trigger on public.my_todos from authenticated, anon;

create or replace function public._rks_check_count(p_day date, p_correct integer, p_missing integer) returns text language sql immutable set search_path to 'public' as $$
  select 'Weekly check, ' || to_char(p_day, 'FMDD Mon') || ': ' || case when p_correct + p_missing = 0 then 'nothing to correct, nothing major missing'
    else p_correct || ' to correct, ' || p_missing || ' major thing' || case when p_missing = 1 then '' else 's' end || ' missing' end
$$;

-- one line about the system itself
create or replace function public._rks_check_health(p_tenant uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare v text[] := '{}'; a text; n int; d timestamptz;
begin
  begin
    select string_agg(x.jobname || ' (' || x.c || ')', ', ' order by x.c desc, x.jobname), count(*) into a, n from (select coalesce(j.jobname, 'job ' || r.jobid) jobname, count(*) c from cron.job_run_details r left join cron.job j on j.jobid = r.jobid
      where r.start_time > now() - interval '7 days' and r.status = 'failed' group by 1) x;
    v := v || case when n = 0 then 'No timed job failed this week.' else n || ' timed job' || case when n = 1 then '' else 's' end || ' failed this week: ' || a || '.' end;
    select string_agg(coalesce(jobname, jobid::text), ', ') into a from cron.job where not active;
    if a is not null then v := v || ('Switched off: ' || a || '.'); end if;
  exception when others then v := v || 'The timed jobs could not be read.'::text; end;
  begin
    select last_ok_at into d from public.zoho_books_state where tenant_id = p_tenant;
    v := v || case when d is null then 'Zoho has not been read yet.' else 'Zoho last read ' || to_char(d at time zone 'Asia/Kolkata', 'DD/MM HH24:MI') || case when d < now() - interval '3 hours' then ', which is late.' else '.' end end;
  exception when others then v := v || 'The Zoho reading time could not be read.'::text; end;
  begin
    select count(*) into n from public.client_errors where tenant_id = p_tenant and created_at > now() - interval '7 days';
    v := v || (n || ' screen error' || case when n = 1 then '' else 's' end || ' logged this week.');
  exception when others then null; end;
  return array_to_string(v, ' ');
end $$;

create or replace function public._rks_check_make(p_tenant uuid, p_kind text, p_day date) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_user uuid; v_prev uuid; v_c int; v_m int; v_bad text; v_health text; f jsonb;
begin
  select s.recipient into v_user from public.rks_check_settings s where s.tenant_id = p_tenant;
  if v_user is null or not public.is_rks_tenant(p_tenant) then return null; end if;
  select r.id into v_id from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = p_kind and r.for_day = p_day;
  if v_id is null then insert into public.rks_check_reports (tenant_id, for_user, kind, for_day) values (p_tenant, v_user, p_kind, p_day) returning id into v_id;
  else update public.rks_check_reports set status = 'done', made_at = now() where id = v_id; end if;
  select r.id into v_prev from public.rks_check_reports r where r.tenant_id = p_tenant and r.kind = p_kind and r.for_user = v_user and r.for_day < p_day and r.status = 'done' order by r.for_day desc limit 1;

  select jsonb_agg(to_jsonb(x)) into f from public._rks_check_facts(p_tenant, p_day, p_kind) x;
  insert into public.rks_check_rows (report_id, tenant_id, for_user, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, link, first_seen)
  select v_id, p_tenant, v_user, q.code, q.grp, q.dept, q.who, q.title, coalesce(x.should, q.fix), q.sort, x.item_key, x.mark, x.item, x.ref, x.what, x.link, coalesce(o.first_seen, p_day)
    from jsonb_to_recordset(coalesce(f, '[]')) x(rule text, item_key text, mark text, item uuid, ref text, what text, should text, link text, failed text) join public.rks_check_rules q on q.code = x.rule
    left join lateral (select min(p.first_seen) first_seen from public.rks_check_rows p where p.report_id = v_prev and p.item_key = x.item_key and p.state <> 'fixed' and not q.one_week) o on true
   where x.failed is null and not exists (select 1 from public.rks_check_fine n where n.tenant_id = p_tenant and n.for_user = v_user and n.undone_at is null and n.item_key = x.item_key and n.mark = x.mark);
  -- last week's open rows: gone from the facts = corrected; a check that could not run says nothing, so its rows stay open; one that was switched off is not called corrected
  insert into public.rks_check_rows (report_id, tenant_id, for_user, state, rule, grp, dept, who, title, fix, sort, item_key, mark, item, ref, what, link, first_seen)
  select v_id, p_tenant, v_user, case when b.bad then 'open' else 'fixed' end, p.rule, p.grp, p.dept, p.who, p.title, p.fix, p.sort, p.item_key, p.mark, p.item, p.ref, p.what, p.link, p.first_seen
    from public.rks_check_rows p cross join lateral (select exists (select 1 from jsonb_array_elements(coalesce(f, '[]')) e where e ->> 'rule' = p.rule and e ->> 'failed' is not null) bad) b
   where p.report_id = v_prev and p.state = 'open' and not exists (select 1 from public.rks_check_rules q where q.code = p.rule and (q.one_week or not q.active or not p_kind = any (q.reports))) and not exists (select 1 from jsonb_array_elements(coalesce(f, '[]')) e where e ->> 'item_key' = p.item_key);

  select count(*) filter (where grp = 'correct'), count(*) filter (where grp = 'missing') into v_c, v_m from public.rks_check_rows where report_id = v_id and state = 'open';
  select string_agg(distinct q.title, ', ') into v_bad from jsonb_array_elements(coalesce(f, '[]')) e join public.rks_check_rules q on q.code = e ->> 'rule' where e ->> 'failed' is not null;
  v_health := public._rks_check_health(p_tenant) || coalesce(' Could not be checked this week: ' || v_bad || '.', '');
  update public.rks_check_reports set to_correct = v_c, missing = v_m, health = v_health, is_first = v_prev is null where id = v_id;
  return v_id;
end $$;

-- the Friday job. It runs twice (22:30 and 23:00): the second time does something only when the first one failed.
create or replace function public.rks_weekly_check() returns text language plpgsql security definer set search_path to 'public' as $$
declare s record; v_day date := (now() at time zone 'Asia/Kolkata')::date; v_id uuid; r public.rks_check_reports%rowtype; v_title text;
begin
  for s in select * from public.rks_check_settings where weekly_on loop
    if exists (select 1 from public.rks_check_reports x where x.tenant_id = s.tenant_id and x.kind = 'weekly' and x.for_day = v_day and x.status = 'done') then continue; end if;
    begin
      v_id := public._rks_check_make(s.tenant_id, 'weekly', v_day);
      if v_id is null then continue; end if;
      select * into r from public.rks_check_reports where id = v_id;
      v_title := public._rks_check_count(v_day, r.to_correct, r.missing);
    exception when others then
      insert into public.rks_check_reports (tenant_id, for_user, kind, for_day, status, health) values (s.tenant_id, s.recipient, 'weekly', v_day, 'failed', left(sqlerrm, 300))
        on conflict (tenant_id, kind, for_day) do update set health = excluded.health, made_at = now() returning id into v_id;
      v_title := 'Weekly check, ' || to_char(v_day, 'FMDD Mon') || ': could not be made this week';
    end;
    begin
      update public.my_todos set title = v_title, done_at = null where user_id = s.recipient and ref_id = v_id;
      if not found then
        insert into public.my_todos (user_id, title, kind, ref_id, position)
        select s.recipient, v_title, 'weekly_check', v_id, coalesce(min(t.position), 1) - 1 from public.my_todos t where t.user_id = s.recipient and t.done_at is null;
      end if;
    exception when others then -- a full list (1000 items) never loses the report: it is on the Weekly check page
      update public.rks_check_reports set health = concat_ws(' ', health, 'The to-do item could not be added:', sqlerrm) where id = v_id;
    end;
  end loop;
  return 'done';
end $$;

create or replace function public.rks_check_say_fine(p_row uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare w public.rks_check_rows%rowtype;
begin
  select x.* into w from public.rks_check_rows x join public.rks_check_settings s on s.tenant_id = x.tenant_id and s.recipient = x.for_user
   where x.id = p_row and x.for_user = auth.uid() and x.tenant_id = public.auth_tenant_id();
  if not found then raise exception 'This is not on your list.' using errcode = 'insufficient_privilege'; end if;
  if w.state <> 'open' then return; end if;
  insert into public.rks_check_fine (tenant_id, for_user, item_key, mark, title, ref, what) values (w.tenant_id, w.for_user, w.item_key, w.mark, w.title, w.ref, w.what)
    on conflict (tenant_id, for_user, item_key, mark) where undone_at is null do nothing;
  update public.rks_check_rows x set state = 'fine' from public.rks_check_reports r
   where r.id = x.report_id and r.for_day >= (select q.for_day from public.rks_check_reports q where q.id = w.report_id) and x.for_user = w.for_user and x.tenant_id = w.tenant_id and x.item_key = w.item_key and x.mark = w.mark and x.state = 'open';
end $$;
create or replace function public.rks_check_undo_fine(p_fine uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare n public.rks_check_fine%rowtype;
begin
  update public.rks_check_fine set undone_at = now() where id = p_fine and for_user = auth.uid() and tenant_id = public.auth_tenant_id() and undone_at is null returning * into n;
  if not found then raise exception 'This is not on your list.' using errcode = 'insufficient_privilege'; end if;
  update public.rks_check_rows x set state = 'open' where x.for_user = n.for_user and x.tenant_id = n.tenant_id and x.item_key = n.item_key and x.mark = n.mark and x.state = 'fine';
end $$;

revoke all on function public._rks_check_count(date, integer, integer), public._rks_check_health(uuid), public._rks_check_make(uuid, text, date), public.rks_weekly_check() from public, anon, authenticated, service_role;
revoke all on function public.rks_check_say_fine(uuid), public.rks_check_undo_fine(uuid) from public, anon, service_role;
grant execute on function public.rks_check_say_fine(uuid), public.rks_check_undo_fine(uuid) to authenticated;

-- Friday 17:00 and 17:30 UTC = 22:30 and 23:00 in India
select cron.schedule('rks-weekly-check', '0,30 17 * * 5', 'select public.rks_weekly_check()');
