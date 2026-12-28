do $once$ begin if exists (select 1 from public._functions_before where migration = 3909 and signature = '(done)') then raise exception '3909 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3909 (Siddharth, 28 Dec 2026: a Fedrex Admin can suspend a login and open it again):
--  1. cfs_set_login: Suspend or Reactivate a staff member, with a reason. The status itself is set by set_person_status, which RKS and Kinetic use: it stops the sign-in and ends open sessions;
--     A suspension is for the whole login. So an Admin of another company is not suspended from here, and a person of another company whom Fedrex did not suspend is not opened again from here;
--  2. cfs_login_log: who did it, when and why. Only these functions write and read it;
--  3. cfs_people_logins: the status of each person for the Users and roles page.
create table if not exists public.cfs_login_log (
  id bigint generated always as identity primary key, tenant_id uuid not null references public.tenants(id), user_id uuid not null, user_name text,
  status text not null check (status in ('Active', 'Suspended')), reason text not null, by_id uuid, by_name text, at timestamptz not null default now()
);
create index if not exists cfs_login_log_person on public.cfs_login_log (tenant_id, user_id, id desc);
alter table public.cfs_login_log enable row level security;
revoke all on public.cfs_login_log from public, anon, authenticated;

create function public.cfs_set_login(p_user uuid, p_status text, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $f$
declare v_ten uuid := public.auth_tenant_id(); v_role text; v_name text; v_now text; v_else boolean;
begin
  if v_ten is null or not public.is_fedrex_tenant(v_ten) or coalesce(public.auth_role(), '-') <> 'admin' then raise exception 'Only a Fedrex Admin.' using errcode = 'insufficient_privilege'; end if;
  if p_status is null or p_status not in ('Active', 'Suspended') then raise exception 'Choose Suspend or Reactivate.' using errcode = 'restrict_violation'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'A reason is needed.' using errcode = 'restrict_violation'; end if;
  if p_user = auth.uid() then raise exception 'You cannot suspend yourself.' using errcode = 'restrict_violation'; end if;
  select m.role into v_role from public.memberships m where m.user_id = p_user and m.tenant_id = v_ten;
  if v_role is null then raise exception 'That person is not in Fedrex.' using errcode = 'no_data_found'; end if;
  if v_role = 'admin' then raise exception 'An Admin is not suspended from here.' using errcode = 'restrict_violation'; end if;
  select p.name, p.status into v_name, v_now from public.profiles p where p.id = p_user for update;
  if v_now = p_status then raise exception '% is % already.', v_name, lower(p_status) using errcode = 'restrict_violation'; end if;
  if p_status = 'Active' and v_now is distinct from 'Suspended' then raise exception 'This login is not suspended.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id <> v_ten and m.role = 'admin') then
    raise exception '% is an Admin of another company, so this is not done from Fedrex.', v_name using errcode = 'restrict_violation';
  end if;
  v_else := exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id <> v_ten);
  if p_status = 'Active' and v_else and coalesce((select l.status from public.cfs_login_log l where l.tenant_id = v_ten and l.user_id = p_user order by l.id desc limit 1), '-') <> 'Suspended' then
    raise exception 'Another company suspended %, so an Admin there opens the login again.', v_name using errcode = 'restrict_violation';
  end if;
  perform public.set_person_status(p_user, p_status);
  insert into public.cfs_login_log (tenant_id, user_id, user_name, status, reason, by_id, by_name)
  values (v_ten, p_user, v_name, p_status, btrim(p_reason), auth.uid(), (select p.name from public.profiles p where p.id = auth.uid()));
end $f$;

create function public.cfs_people_logins() returns table (user_id uuid, status text, elsewhere boolean, last_status text, last_reason text, last_by text, last_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $f$
declare v_ten uuid := public.auth_tenant_id();
begin
  if v_ten is null or not public.is_fedrex_tenant(v_ten) or coalesce(public.auth_role(), '-') <> 'admin' then raise exception 'Only a Fedrex Admin.' using errcode = 'insufficient_privilege'; end if;
  return query select m.user_id, p.status, exists (select 1 from public.memberships o where o.user_id = m.user_id and o.tenant_id <> v_ten), l.status, l.reason, l.by_name, l.at
    from public.memberships m join public.profiles p on p.id = m.user_id
    left join lateral (select x.* from public.cfs_login_log x where x.tenant_id = v_ten and x.user_id = m.user_id order by x.id desc limit 1) l on true
    where m.tenant_id = v_ten;
end $f$;
revoke all on function public.cfs_set_login(uuid, text, text), public.cfs_people_logins() from public, anon;
grant execute on function public.cfs_set_login(uuid, text, text), public.cfs_people_logins() to authenticated;
insert into public._functions_before (migration, signature, body) values (3909, '(done)', 'select 1');
notify pgrst, 'reload schema';
