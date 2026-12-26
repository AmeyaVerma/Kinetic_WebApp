-- A second run stops here and changes nothing; 3843_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3843 and signature = '(done)') then raise exception '3843 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3843 (docs/KINETIC_PORTAL_RULES.md, Agent portal, rule 5, 26 Dec 2026): the agent's own SOA for a month. After 3842.
-- The agent sends one file per month; a new file takes the place of one that still waits. An Admin approves it or sends ours in its place. Either is final; after that the agent writes a message.
-- The line by line answers on our statement are closed for agents. Our own statement (kl_settlements) stays as it is for staff.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table if not exists public.kl_agent_soa_files (
  id uuid primary key, tenant_id uuid not null references public.tenants(id), agent_id uuid not null references public.agents(id), month date not null check (extract(day from month) = 1), version int not null,
  storage_path text not null unique, file_name text not null, note text, status text not null default 'Waiting' check (status in ('Waiting', 'Approved', 'Changed')),
  sent_at timestamptz not null default now(), sent_by uuid, sent_by_name text, replaced_at timestamptz,
  decided_at timestamptz, decided_by uuid, decided_by_name text, our_doc_id uuid unique, our_path text unique, our_file_name text, our_note text,
  check ((status = 'Waiting') = (decided_at is null)), check ((status = 'Changed') = (our_path is not null)), check ((our_path is null) = (our_doc_id is null)));
create unique index if not exists kl_agent_soa_files_one on public.kl_agent_soa_files (tenant_id, agent_id, month) where replaced_at is null;
alter table public.kl_agent_soa_files enable row level security;
revoke all on public.kl_agent_soa_files from public, anon, authenticated;
comment on table public.kl_agent_soa_files is '3843: the SOA files agents sent for a month, with our answer. Read and written only by functions.';
create trigger kl_agent_soa_files_audit after insert or update or delete on public.kl_agent_soa_files for each row execute function public.audit_row_change();

-- ---------- files: an agent's Admin or Accounts login may put a file in its own folder, and read none. Only our Admins open them and put ours there
-- the SOA stays open for 60 days after the agreement ended
create or replace function public._kl_agent_soa_need() returns uuid language sql stable security definer set search_path to 'public' as $$ select case when public.kl_on() and public._kl_agent_writer() is not null then public._kl_agent_writer() else public._kl_agent_need() end $$;
revoke all on function public._kl_agent_soa_need() from public, anon, authenticated;
create or replace function public.kl_agent_soa_path_mine(p_name text) returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.kl_on() and public._kl_agent_writer() is not null and public.portal_role_can('accounts') and p_name ~ ('^' || public.auth_tenant_id()::text || '/agent-soa/' || public._kl_agent_writer()::text || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png)$'), false) $$;
drop policy if exists "agent soa insert" on storage.objects;
create policy "agent soa insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[2] = 'agent-soa' and public.kl_agent_soa_path_mine(name));
drop policy if exists "agent soa admin insert" on storage.objects;
create policy "agent soa admin insert" on storage.objects for insert to authenticated with check (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'agent-soa' and (select public.is_admin()));
drop policy if exists "agent soa admin read" on storage.objects;
create policy "agent soa admin read" on storage.objects for select to authenticated using (bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (storage.foldername(name))[2] = 'agent-soa' and (select public.is_admin()));
drop policy if exists "agent soa admin only" on storage.objects;
create policy "agent soa admin only" on storage.objects as restrictive for all to authenticated using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'agent-soa' or (select public.is_admin()))
  with check (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'agent-soa' or (select public.is_admin()) or public.kl_agent_soa_path_mine(name));

-- a file that is there, of a kind we take, at most 10 MB
create or replace function public._kl_agent_file_need(p_path text) returns void language plpgsql stable security definer set search_path to 'public' as $$
declare m jsonb; v_type text;
begin
  select o.metadata into m from storage.objects o where o.bucket_id = 'ff-doc-files' and o.name = p_path;
  if not found then raise exception 'The file did not finish uploading. Send it again.' using errcode = 'no_data_found'; end if;
  v_type := lower(coalesce(m ->> 'mimetype', ''));
  if p_path !~* '\.(pdf|jpg|jpeg|png)$' or v_type <> '' and v_type not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only a PDF, JPG or PNG can be sent.' using errcode = 'check_violation'; end if;
  if m ->> 'size' ~ '^[0-9]+$' and (m ->> 'size')::numeric > 10 * 1024 * 1024 then raise exception 'A file can be at most 10 MB.' using errcode = 'check_violation'; end if;
end $$;

-- ---------- agent
create or replace function public.kl_agent_soas() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_agent uuid := public._kl_agent_soa_need();
begin
  if not public.portal_role_can('accounts') then raise exception 'The SOA is for the Admin and Accounts logins of your office.' using errcode = 'insufficient_privilege'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'month', s.month, 'version', s.version, 'file_name', s.file_name, 'note', s.note, 'status', s.status, 'sent_at', s.sent_at, 'sent_by', s.sent_by_name, 'decided_at', s.decided_at,
      'our_file_name', s.our_file_name, 'our_note', s.our_note, 'doc_id', s.id, 'our_doc_id', s.our_doc_id) order by s.month desc), '[]')
    from public.kl_agent_soa_files s where s.agent_id = v_agent and s.tenant_id = public.auth_tenant_id() and s.replaced_at is null);
end $$;

create or replace function public.kl_agent_soa_send(p_id uuid, p_month date, p_path text, p_file_name text, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_agent uuid := public._kl_agent_soa_need(); v_t uuid := public.auth_tenant_id(); v_m date := date_trunc('month', p_month)::date; o record; v_me text; v_name text; v_word text := btrim(to_char(p_month, 'FMMonth YYYY'));
begin
  if not public.portal_role_can('accounts') then raise exception 'The SOA is for the Admin and Accounts logins of your office.' using errcode = 'insufficient_privilege'; end if;
  if p_month is null then raise exception 'Choose the month.' using errcode = 'check_violation'; end if;
  if v_m > public.kl_local_date(now()) then raise exception '% has not begun yet.', v_word using errcode = 'check_violation'; end if;
  if v_m < date '2020-01-01' then raise exception 'Choose the month.' using errcode = 'check_violation'; end if;
  if length(p_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = 'check_violation'; end if;
  if p_id is null or p_path is null or not public.kl_agent_soa_path_mine(p_path) or split_part(split_part(p_path, '/', 4), '.', 1) <> p_id::text then raise exception 'The file did not finish uploading. Send it again.' using errcode = 'no_data_found'; end if;
  perform public._kl_agent_file_need(p_path);
  perform pg_advisory_xact_lock(hashtextextended('kl_agent_soa:' || v_agent::text || v_m::text, 0)); -- two people of the office, or our Admin deciding, at the same moment
  if exists (select 1 from public.kl_agent_soa_files x where x.id = p_id) then raise exception 'This file was sent already.' using errcode = 'unique_violation'; end if;
  select s.id, s.status, s.version into o from public.kl_agent_soa_files s where s.tenant_id = v_t and s.agent_id = v_agent and s.month = v_m and s.replaced_at is null for update;
  if o.status <> 'Waiting' then raise exception 'The SOA for % is final. Write us a message if you do not agree.', v_word using errcode = 'restrict_violation'; end if;
  update public.kl_agent_soa_files set replaced_at = now() where id = o.id;
  select coalesce(nullif(btrim(p.name), ''), p.email, 'Agent') into v_me from public.profiles p where p.id = auth.uid();
  insert into public.kl_agent_soa_files (id, tenant_id, agent_id, month, version, storage_path, file_name, note, sent_by, sent_by_name)
  values (p_id, v_t, v_agent, v_m, coalesce(o.version, 0) + 1, p_path, left(coalesce(nullif(btrim(p_file_name), ''), 'SOA'), 200), nullif(btrim(p_note), ''), auth.uid(), v_me);
  select a.name into v_name from public.agents a where a.id = v_agent;
  perform public._portal_note_agent(v_t, v_agent, auth.uid(), 'Sent the SOA', v_word);
  perform public._kl_agent_tell_staff('SOA from ' || v_name, v_name || ' sent ' || case when o.version is null then 'the SOA for ' else 'a new file for the SOA of ' end || v_word || '. An Admin checks it.', '/soa/nvocc', true);
  return p_id;
end $$;

-- ---------- our Admins
create or replace function public.kl_agent_soas_staff(p_status text default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin can see the SOA of an agent.' using errcode = 'insufficient_privilege'; end if;
  if not public._agent_portal_on(public.auth_tenant_id()) then raise exception 'The agent portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'agent_id', s.agent_id, 'agent', a.name, 'month', s.month, 'version', s.version, 'file_name', s.file_name, 'path', s.storage_path, 'note', s.note, 'status', s.status, 'sent_at', s.sent_at, 'sent_by', s.sent_by_name,
      'decided_at', s.decided_at, 'decided_by', s.decided_by_name, 'our_file_name', s.our_file_name, 'our_path', s.our_path, 'our_note', s.our_note) order by s.status <> 'Waiting', s.month desc, a.name), '[]')
    from public.kl_agent_soa_files s join public.agents a on a.id = s.agent_id where s.tenant_id = public.auth_tenant_id() and s.replaced_at is null and (p_status is null or s.status = p_status));
end $$;

create or replace function public.kl_agent_soa_decide(p_id uuid, p_approve boolean, p_path text default null, p_file_name text default null, p_note text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare s public.kl_agent_soa_files%rowtype; v_t uuid := public.auth_tenant_id(); v_me text; v_yes boolean := coalesce(p_approve, false); v_word text; u uuid;
begin
  if not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin can decide the SOA of an agent.' using errcode = 'insufficient_privilege'; end if;
  if not public._agent_portal_on(v_t) then raise exception 'The agent portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  select * into s from public.kl_agent_soa_files x where x.id = p_id and x.tenant_id = v_t;
  if not found then raise exception 'That SOA was not found.' using errcode = 'no_data_found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_agent_soa:' || s.agent_id::text || s.month::text, 0));
  select * into s from public.kl_agent_soa_files x where x.id = p_id for update;
  if s.replaced_at is not null then raise exception 'The agent sent a newer file. Open that one.' using errcode = 'restrict_violation'; end if;
  if s.status <> 'Waiting' then raise exception 'This SOA is decided already. It is final.' using errcode = 'restrict_violation'; end if;
  if length(p_note) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = 'check_violation'; end if;
  if v_yes then
    if p_path is not null then raise exception 'To send our file, press Send corrected.' using errcode = 'restrict_violation'; end if;
  else
    if p_path is null then raise exception 'Add our corrected SOA.' using errcode = 'check_violation'; end if;
    if p_path = s.storage_path or left(p_path, length(v_t::text || '/agent-soa/' || s.agent_id::text || '/')) <> v_t::text || '/agent-soa/' || s.agent_id::text || '/' or exists (select 1 from public.kl_agent_soa_files x where p_path in (x.storage_path, x.our_path)) then
      raise exception 'Our corrected SOA did not finish uploading. Send it again.' using errcode = 'restrict_violation'; end if;
    perform public._kl_agent_file_need(p_path);
  end if;
  select coalesce(nullif(btrim(name), ''), email, 'Admin') into v_me from public.profiles where id = auth.uid();
  update public.kl_agent_soa_files set status = case when v_yes then 'Approved' else 'Changed' end, decided_at = now(), decided_by = auth.uid(), decided_by_name = v_me, our_note = nullif(btrim(p_note), ''),
         our_path = case when not v_yes then p_path end, our_doc_id = case when not v_yes then gen_random_uuid() end, our_file_name = case when not v_yes then left(coalesce(nullif(btrim(p_file_name), ''), 'SOA'), 200) end where id = s.id;
  v_word := to_char(s.month, 'FMMonth YYYY');
  for u in select a.user_id from public.portal_accounts a where a.tenant_id = v_t and a.agent_id = s.agent_id and a.kind = 'agent' and coalesce(a.portal_role, 'Admin') in ('Admin', 'Accounts') loop
    perform public.portal_notify(v_t, u, 'statement_ready', case when v_yes then 'SOA approved: ' else 'Corrected SOA: ' end || v_word,
      case when v_yes then 'Your SOA for ' || v_word || ' is approved.' else 'We corrected the SOA for ' || v_word || '. Our file is final. Write us a message if you do not agree.' end, '/agent/soa');
  end loop;
end $$;

-- ---------- the old statement pages are closed for agents
do $x$ declare r record; begin
  for r in select p.oid::regprocedure::text sig, pg_get_functiondef(p.oid) def, pg_get_function_result(p.oid) res, pg_get_function_arguments(p.oid) args from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('kl_agent_statements', 'kl_agent_statement_lines', 'kl_agent_answer_line', 'kl_agent_dispute_note', 'kl_agent_confirm_statement') loop
    insert into public._functions_before (migration, signature, body) values (3843, 'public.' || r.sig, r.def) on conflict do nothing;
    execute format('create or replace function public.%s(%s) returns %s language plpgsql %s security definer set search_path to ''public'' as $f$ begin raise exception ''Send your SOA on the SOA page.'' using errcode = ''insufficient_privilege''; end $f$ /* 3843 */',
      split_part(r.sig, '(', 1), r.args, r.res, case when r.def ~ '\mSTABLE\M' then 'stable' else 'volatile' end);
  end loop;
end $x$;
select pg_temp.swap(3843, 'public.kl_settlement_agent_answer(uuid,boolean,text)', $a$coalesce(public.portal_kind() = 'agent' and public.portal_agent_id() = l.agent_id and public._kl_portal_money(), false)$a$, 'false /* 3843: agents send their own SOA */');
select pg_temp.swap(3843, 'public.kl_settlement_balance(uuid)', $a$coalesce(public.portal_kind() = 'agent' and public.portal_agent_id() = s.agent_id and s.status <> 'draft' and public._kl_portal_money(), false)$a$, 'false /* 3843 */');
select pg_temp.swap(3843, 'public.kl_portal_request_allowed(text,text)', $a$('gate_event','survey','soa_dispute','soa_confirm','hbl_change','do_request')$a$, $b$('gate_event','survey','hbl_change') /* 3843 */$b$);

do $g$ declare s text; begin
  foreach s in array array['kl_agent_soa_path_mine(text)', 'kl_agent_soas()', 'kl_agent_soa_send(uuid,date,text,text,text)', 'kl_agent_soas_staff(text)', 'kl_agent_soa_decide(uuid,boolean,text,text,text)'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated', s);
  end loop;
end $g$;
revoke all on function public._kl_agent_file_need(text) from public, anon, authenticated;
insert into public._functions_before (migration, signature, body) values (3843, '(done)', 'select 1');
notify pgrst, 'reload schema';
