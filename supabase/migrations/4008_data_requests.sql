-- 4008 (kr/023): "Correct or delete my data". A portal user asks, an Admin answers within 30 days, and the record of it stays.
-- Nothing is deleted by this file or by an answer: the Admin does what was agreed by hand and says so in the reply.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $once$ begin if exists (select 1 from public._functions_before where migration = 4008) then raise exception '4008 has already been run. Nothing was changed.'; end if; end $once$;

create table public.data_requests (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), no int not null,
  kind text not null check (kind in ('See', 'Correct', 'Delete')), body text not null check (length(btrim(body)) between 3 and 2000),
  asked_by uuid, person_name text not null, person_email text, company_name text, source text not null default 'Portal' check (source in ('Portal', 'Mail', 'Phone', 'Letter')),
  asked_on date not null default (now() at time zone 'Asia/Kolkata')::date, due_on date not null, created_at timestamptz not null default now(), created_by text,
  status text not null default 'Open' check (status in ('Open', 'Done', 'Refused')), reply text, answered_at timestamptz, answered_by text,
  unique (tenant_id, no));
create index data_requests_open on public.data_requests (tenant_id, due_on) where status = 'Open';
create index data_requests_asker on public.data_requests (asked_by) where asked_by is not null;
alter table public.data_requests enable row level security;
revoke all on public.data_requests from public, anon, authenticated;
grant all on public.data_requests to service_role;
grant select on public.data_requests to authenticated;
create policy read_data_requests on public.data_requests for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and ((select public.is_admin()) or (asked_by = (select auth.uid()) and (select public.portal_kind()) is not null)));

create function public._data_request_add(p_tenant uuid, p_kind text, p_body text, p_user uuid, p_name text, p_email text, p_company text, p_source text, p_on date, p_by text) returns public.data_requests
language plpgsql security definer set search_path to 'public' as $$
declare v public.data_requests; v_on date := coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date);
begin
  if p_kind is null or p_kind not in ('See', 'Correct', 'Delete') then raise exception 'Say whether you want to see, correct or delete data.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_body, ''))) not between 3 and 2000 then raise exception 'Say which data it is about.' using errcode = 'check_violation'; end if;
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the name of the person.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('data_requests' || p_tenant::text));
  insert into public.data_requests (tenant_id, no, kind, body, asked_by, person_name, person_email, company_name, source, asked_on, due_on, created_by)
  values (p_tenant, (select coalesce(max(no), 0) + 1 from public.data_requests where tenant_id = p_tenant), p_kind, btrim(p_body), p_user, btrim(p_name), nullif(btrim(p_email), ''), nullif(btrim(p_company), ''), p_source, v_on, v_on + 30, p_by)
  returning * into v;
  return v;
end $$;

create function public.portal_data_request(p_kind text, p_body text) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); a public.portal_accounts; p record; v public.data_requests; v_co text;
begin
  select * into a from public.portal_accounts where user_id = auth.uid() and tenant_id = v_t;
  if not found or public.portal_kind() is null then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if (select count(*) from public.data_requests where asked_by = auth.uid() and status = 'Open') >= 5 then raise exception 'You have 5 open requests already. We answer those first.' using errcode = 'check_violation'; end if;
  select name, email into p from public.profiles where id = auth.uid();
  v_co := coalesce((select display_name from public.parties where id = a.party_id), (select name from public.agents where id = a.agent_id));
  v := public._data_request_add(v_t, p_kind, p_body, auth.uid(), coalesce(nullif(btrim(p.name), ''), p.email), p.email, v_co, 'Portal', null, p.name);
  perform public.notify_admins(v_t, 'data_request', 'Data request ' || v.no || ': ' || lower(v.kind) || ' data', concat_ws(', ', v.person_name, v.company_name) || '. Answer by ' || to_char(v.due_on, 'DD Mon YYYY') || '.', '/admin/users?tab=portal&sub=portal');
  return jsonb_build_object('no', v.no, 'due_on', v.due_on);
end $$;

-- one that came by mail, phone or letter: an Admin writes it down, so its 30 days are counted too
create function public.data_request_log(p_kind text, p_body text, p_name text, p_email text, p_company text, p_source text, p_on date) returns int language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  if p_source is null or p_source not in ('Mail', 'Phone', 'Letter') then raise exception 'Say how it came: mail, phone or letter.' using errcode = 'check_violation'; end if;
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date it came cannot be in the future.' using errcode = 'check_violation'; end if;
  return (public._data_request_add(public.auth_tenant_id(), p_kind, p_body, null, p_name, p_email, p_company, p_source, p_on, (select name from public.profiles where id = auth.uid()))).no;
end $$;

create function public.data_request_answer(p_id uuid, p_done boolean, p_reply text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v public.data_requests;
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_reply, ''))) < 10 then raise exception 'Write the reply: what was done, or why not.' using errcode = 'check_violation'; end if;
  update public.data_requests set status = case when p_done then 'Done' else 'Refused' end, reply = left(btrim(p_reply), 4000), answered_at = now(), answered_by = (select name from public.profiles where id = auth.uid())
   where id = p_id and tenant_id = public.auth_tenant_id() and status = 'Open' returning * into v;
  if not found then raise exception 'This request is answered already, or it is not there.' using errcode = 'no_data_found'; end if;
  if v.asked_by is not null then
    perform public.portal_notify(v.tenant_id, v.asked_by, 'request_reply', 'Your data request ' || v.no || ' is answered', v.reply, public.portal_link_for(v.tenant_id, v.asked_by, 'profile'));
  end if;
end $$;

-- each morning: Admins are reminded of what is due within 7 days or late
create function public.data_requests_remind() returns int language plpgsql security definer set search_path to 'public' as $$
declare r record; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in select tenant_id, count(*) c, count(*) filter (where due_on < v_today) late, min(due_on) first from public.data_requests where status = 'Open' and due_on <= v_today + 7 group by tenant_id loop
    perform public.notify_admins(r.tenant_id, 'data_request', r.c || ' data request' || case when r.c > 1 then 's' else '' end || ' to answer' || case when r.late > 0 then ', ' || r.late || ' late' else '' end, 'The first was due on, or is due by, ' || to_char(r.first, 'DD Mon YYYY') || '.', '/admin/users?tab=portal&sub=portal');
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public._data_request_add(uuid, text, text, uuid, text, text, text, text, date, text), public.portal_data_request(text, text), public.data_request_log(text, text, text, text, text, text, date),
  public.data_request_answer(uuid, boolean, text), public.data_requests_remind() from public, anon, authenticated;
grant execute on function public.portal_data_request(text, text), public.data_request_log(text, text, text, text, text, text, date), public.data_request_answer(uuid, boolean, text) to authenticated;
do $do$ begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then perform cron.schedule('data-requests-due', '7 4 * * *', 'select public.data_requests_remind()'); end if;
end $do$;
insert into public._functions_before (migration, signature, body) values (4008, '(done)', 'select 1');
notify pgrst, 'reload schema';
