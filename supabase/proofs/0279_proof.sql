-- name: 0279_proof
-- Rolled back. Migration 0279, then the Admin Access functions tried as Admin and as staff (Chitra). Result 8 Dec: all 'ok', person_grants 326 rows, 72 granted = what the DB holds.
begin;
-- A2: the Admin Access screen's server side. Admin only, for staff of this company. Nothing reads access_grants for enforcement yet (A3 onwards),
-- so ticking here changes no one's real access today. Every change goes to the audit log (who, whose, which key, from what to what).
--
-- person_grants(p_user)        every key that exists for this company, with the person's tick (+ whether it is today's copy or set by an Admin)
-- set_grant(p_user, p_key, on) one tick. A Use needs its View ticked first; unticking a View also unticks the Uses that need it.
-- copy_grants(p_from, p_to)    one-click fill: the target gets exactly the source person's ticks (replaces theirs). Still editable after.
-- access_changes(p_user, n)    the access audit log for one person (or everyone when p_user is null), newest first.

-- audit: every insert, update and delete on access_grants lands in audit_log with the Admin's id (same generic trigger as the other tables)
drop trigger if exists access_grants_audit on public.access_grants;
create trigger access_grants_audit after insert or update or delete on public.access_grants
  for each row execute function public.audit_row_change();

create or replace function public.access_admin_check(p_user uuid) returns text
language plpgsql stable security definer set search_path = public as $$
declare v_role text;
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change access.' using errcode = 'insufficient_privilege'; end if;
  select m.role into v_role from public.memberships m where m.user_id = p_user and m.tenant_id = public.auth_tenant_id();
  if v_role is null then raise exception 'That person is not a member of this company.' using errcode = 'no_data_found'; end if;
  if v_role in ('admin', 'customer', 'agent') then raise exception 'Admins have everything and portal logins are not staff: nothing to tick.' using errcode = 'restrict_violation'; end if;
  return v_role;
end $$;
revoke all on function public.access_admin_check(uuid) from public, anon, authenticated;

create or replace function public.person_grants(p_user uuid) returns table (key text, page text, label text, kind text, requires text, sort int, granted boolean, set_by text, set_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_rks boolean := public.ff_rules_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  return query
    select c.key, c.page, c.label, c.kind, c.requires, c.sort, (g.key is not null), g.granted_by, g.granted_at
      from public.access_catalogue c
      left join public.access_grants g on g.tenant_id = v_ten and g.user_id = p_user and g.key = c.key
     where c.company = 'both' or (c.company = 'rks' and v_rks) or (c.company = 'kinetic' and not v_rks)
     order by c.sort;
end $$;
revoke all on function public.person_grants(uuid) from public, anon;
grant execute on function public.person_grants(uuid) to authenticated;

create or replace function public.set_grant(p_user uuid, p_key text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; c record; v_rks boolean := public.ff_rules_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  select * into c from public.access_catalogue where key = p_key;
  if not found then raise exception 'Unknown permission %.', p_key using errcode = 'no_data_found'; end if;
  if (c.company = 'rks' and not v_rks) or (c.company = 'kinetic' and v_rks) then raise exception 'That permission does not exist for this company.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_on then
    if c.requires is not null and not exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key = c.requires) then
      raise exception 'Tick the View first: %.', (select label from public.access_catalogue where key = c.requires) using errcode = 'restrict_violation';
    end if;
    insert into public.access_grants (tenant_id, user_id, key, granted_by) values (v_ten, p_user, p_key, 'Admin ' || coalesce(v_me, '?'))
    on conflict (tenant_id, user_id, key) do nothing;
  else
    delete from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key in (select k.key from public.access_catalogue k where k.key = p_key or k.requires = p_key);
  end if;
end $$;
revoke all on function public.set_grant(uuid, text, boolean) from public, anon;
grant execute on function public.set_grant(uuid, text, boolean) to authenticated;

create or replace function public.copy_grants(p_from uuid, p_to uuid) returns int
language plpgsql security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; v_from_name text; n int;
begin
  perform public.access_admin_check(p_to);
  perform public.access_admin_check(p_from);
  if p_from = p_to then raise exception 'Pick a different person to copy from.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  select name into v_from_name from public.profiles where id = p_from;
  delete from public.access_grants where tenant_id = v_ten and user_id = p_to;
  insert into public.access_grants (tenant_id, user_id, key, granted_by)
    select v_ten, p_to, g.key, 'Admin ' || coalesce(v_me, '?') || ' (copied from ' || coalesce(v_from_name, '?') || ')' from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_from;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.copy_grants(uuid, uuid) from public, anon;
grant execute on function public.copy_grants(uuid, uuid) to authenticated;

create or replace function public.access_changes(p_user uuid, p_limit int default 200) returns table (changed_at timestamptz, actor text, person text, key text, label text, action text, how text)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can see access changes.' using errcode = 'insufficient_privilege'; end if;
  return query
    select a.changed_at, coalesce(pa.name, 'system'), pp.name, coalesce(a.new_data ->> 'key', a.old_data ->> 'key'), c.label,
           case a.action when 'INSERT' then 'ticked' when 'DELETE' then 'unticked' else 'changed' end,
           coalesce(a.new_data ->> 'granted_by', a.old_data ->> 'granted_by')
      from public.audit_log a
      left join public.profiles pa on pa.id = a.actor_id
      left join public.profiles pp on pp.id = coalesce((a.new_data ->> 'user_id')::uuid, (a.old_data ->> 'user_id')::uuid)
      left join public.access_catalogue c on c.key = coalesce(a.new_data ->> 'key', a.old_data ->> 'key')
     where a.table_name = 'access_grants' and a.tenant_id = public.auth_tenant_id()
       and (p_user is null or coalesce((a.new_data ->> 'user_id')::uuid, (a.old_data ->> 'user_id')::uuid) = p_user)
     order by a.changed_at desc limit least(greatest(p_limit, 1), 1000);
end $$;
revoke all on function public.access_changes(uuid, int) from public, anon;
grant execute on function public.access_changes(uuid, int) to authenticated;

do $p$
declare adm uuid; ten uuid; chitra uuid; other uuid; r text := ''; n int; n0 int; n1 int;
begin
  select m.user_id, m.tenant_id into chitra, ten from public.memberships m join public.profiles p on p.id = m.user_id where p.name = 'Chitra Lad' and m.role not in ('admin','customer','agent') limit 1;
  select m.user_id into adm from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = ten and m.role = 'admin' and p.name = 'Ameya' limit 1;
  select m.user_id into other from public.memberships m join public.profiles p on p.id = m.user_id where m.tenant_id = ten and m.role not in ('admin','customer','agent') and m.user_id <> chitra order by p.name limit 1;
  update public.profiles set active_tenant_id = ten where id in (adm, chitra);
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.person_grants(chitra); r := r || 'person_grants rows=' || n || E'\n';
  perform public.set_grant(chitra, 'rb.documents.view', false);
  select count(*) into n from public.access_grants where user_id = chitra and key like 'rb.documents.%' and key <> 'rb.documents.view'; r := r || 'uses left after untick view=' || n || E'\n';
  begin perform public.set_grant(chitra, 'rb.documents.upload.use', true); r := r || 'BAD use without view' || E'\n'; exception when restrict_violation then r := r || 'use without view refused: ok' || E'\n'; end;
  begin perform public.set_grant(chitra, 'kbookings.nvocc_list.view', true); r := r || 'BAD other company key' || E'\n'; exception when restrict_violation then r := r || 'other-company key refused: ok' || E'\n'; end;
  begin perform public.set_grant(adm, 'home.page.view', true); r := r || 'BAD admin target' || E'\n'; exception when restrict_violation then r := r || 'ticking an Admin refused: ok' || E'\n'; end;
  n := public.copy_grants(chitra, other); r := r || 'copied=' || n || E'\n';
  select count(*) into n from public.access_changes(chitra, 50); r := r || 'log rows=' || n || E'\n';
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', chitra, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform public.set_grant(chitra, 'home.page.view', true); r := r || 'BAD staff set_grant' || E'\n'; exception when insufficient_privilege then r := r || 'staff set_grant refused: ok' || E'\n'; end;
  begin perform * from public.access_changes(null); r := r || 'BAD staff log' || E'\n'; exception when insufficient_privilege then r := r || 'staff log refused: ok' || E'\n'; end;
  reset role;
  raise exception 'PROOF_RESULT:%', E'\n' || r;
end $p$;
rollback;
