-- 0501 (RKS 10 Dec spec, F6): two-factor backup codes, Admin reset, and who has 2FA on.
-- TOTP enrolment itself is Supabase Auth (auth.mfa_factors). This adds what the spec asks on top:
--  * 10 one-time backup codes per person, stored hashed (bcrypt); the plain codes are shown once, at the moment they are made.
--  * using a backup code removes the person's authenticator (they lost the phone) so they can set up a new one at once.
--  * Admin can reset 2FA for a person in the same company (removes their authenticator and codes).
--  * Admin can see who has 2FA on.
-- Every function is a database function under the caller's own login; the service role is never used in the browser.
create table if not exists public.mfa_backup_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists mfa_backup_codes_user on public.mfa_backup_codes (user_id);
alter table public.mfa_backup_codes enable row level security;
revoke all on public.mfa_backup_codes from anon, authenticated;
-- no policies: nothing reads or writes this table except the functions below

create or replace function public.mfa_make_backup_codes()
returns text[] language plpgsql security definer set search_path to 'public', 'extensions'
as $$
declare v_uid uuid := auth.uid(); v_codes text[] := '{}'; v_code text; i int;
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from auth.mfa_factors where user_id = v_uid and status = 'verified') then
    raise exception 'Turn on two-factor authentication first';
  end if;
  if coalesce(auth.jwt() ->> 'aal', '') <> 'aal2' then raise exception 'Enter your authenticator code to sign in fully first'; end if;
  delete from public.mfa_backup_codes where user_id = v_uid;
  for i in 1..10 loop
    v_code := upper(substr(encode(gen_random_bytes(5), 'hex'), 1, 5) || '-' || substr(encode(gen_random_bytes(5), 'hex'), 1, 5));
    v_codes := v_codes || v_code;
    insert into public.mfa_backup_codes (user_id, code_hash) values (v_uid, crypt(v_code, gen_salt('bf')));
  end loop;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (coalesce(public.auth_tenant_id(), public.default_tenant_id()), 'mfa', v_uid, 'UPDATE', v_uid, public.auth_role(), jsonb_build_object('event', 'backup_codes_made', 'count', 10));
  return v_codes;
end $$;

-- Returns 'ok', 'bad' or 'locked'. A wrong code is counted (5 in 15 minutes locks the person out of this for 15 minutes). A good code
-- removes the person's authenticator, so the next screen is the set-up screen.
create or replace function public.mfa_use_backup_code(p_code text)
returns text language plpgsql security definer set search_path to 'public', 'extensions'
as $$
declare v_uid uuid := auth.uid(); v_id uuid; v_tenant uuid := coalesce(public.auth_tenant_id(), public.default_tenant_id());
begin
  if v_uid is null then raise exception 'Sign in first'; end if;
  if (select count(*) from public.audit_log where actor_id = v_uid and table_name = 'mfa' and new_data ->> 'event' = 'backup_failed' and changed_at > now() - interval '15 minutes') >= 5 then
    return 'locked';
  end if;
  select id into v_id from public.mfa_backup_codes
   where user_id = v_uid and used_at is null and code_hash = crypt(upper(trim(coalesce(p_code, ''))), code_hash) limit 1;
  if v_id is null then
    insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
    values (v_tenant, 'mfa', v_uid, 'UPDATE', v_uid, public.auth_role(), jsonb_build_object('event', 'backup_failed'));
    return 'bad';
  end if;
  update public.mfa_backup_codes set used_at = now() where id = v_id;
  delete from auth.mfa_factors where user_id = v_uid;
  delete from public.mfa_backup_codes where user_id = v_uid;
  update public.profiles set mfa_enabled = false where id = v_uid;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (v_tenant, 'mfa', v_uid, 'UPDATE', v_uid, public.auth_role(), jsonb_build_object('event', 'backup_code_used'));
  return 'ok';
end $$;

-- Admin only, for a person who belongs to this company.
create or replace function public.admin_reset_mfa(p_user uuid)
returns void language plpgsql security definer set search_path to 'public'
as $$
declare v_tenant uuid := public.auth_tenant_id();
begin
  if not public.is_admin() then raise exception 'Only an Admin can reset two-factor authentication'; end if;
  if not exists (select 1 from public.memberships where user_id = p_user and tenant_id = v_tenant) then raise exception 'That person is not in this company'; end if;
  delete from auth.mfa_factors where user_id = p_user;
  delete from public.mfa_backup_codes where user_id = p_user;
  update public.profiles set mfa_enabled = false where id = p_user;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (v_tenant, 'mfa', p_user, 'UPDATE', auth.uid(), public.auth_role(), jsonb_build_object('event', 'admin_reset'));
end $$;

-- Admin only: who has an authenticator on, and how many backup codes are left, for the people of this company.
create or replace function public.mfa_overview()
returns table (user_id uuid, has_2fa boolean, backup_left int)
language sql stable security definer set search_path to 'public'
as $$
  select m.user_id,
         exists (select 1 from auth.mfa_factors f where f.user_id = m.user_id and f.status = 'verified'),
         (select count(*)::int from public.mfa_backup_codes b where b.user_id = m.user_id and b.used_at is null)
    from public.memberships m
   where public.is_admin() and m.tenant_id = public.auth_tenant_id()
$$;

-- How many unused backup codes the signed-in person has left (never the codes).
create or replace function public.mfa_my_backup_left()
returns int language sql stable security definer set search_path to 'public'
as $$ select count(*)::int from public.mfa_backup_codes where user_id = auth.uid() and used_at is null $$;

revoke all on function public.mfa_make_backup_codes(), public.mfa_use_backup_code(text), public.admin_reset_mfa(uuid), public.mfa_overview(), public.mfa_my_backup_left() from public, anon;
grant execute on function public.mfa_make_backup_codes(), public.mfa_use_backup_code(text), public.admin_reset_mfa(uuid), public.mfa_overview(), public.mfa_my_backup_left() to authenticated;
