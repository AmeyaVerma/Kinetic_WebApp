-- Terms and privacy for portal users (spec v2): "Accepting the terms is
-- recorded at first login."
--
-- The terms text is the company's own and is set by an Admin; nothing here
-- invents legal wording. A portal user must accept the current text before
-- using the portal. The acceptance records who, which version and when. The
-- version is a hash of the text, so editing the terms asks everyone to accept
-- again, and an old acceptance never counts for new wording.

alter table public.company_settings add column if not exists portal_terms text;

create table if not exists public.portal_terms_acceptances (
  user_id     uuid not null,
  tenant_id   uuid not null,
  version     text not null,
  accepted_at timestamptz not null default now(),
  primary key (user_id, version)
);

alter table public.portal_terms_acceptances enable row level security;

drop policy if exists "read own acceptances" on public.portal_terms_acceptances;
create policy "read own acceptances" on public.portal_terms_acceptances for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "admins read acceptances" on public.portal_terms_acceptances;
create policy "admins read acceptances" on public.portal_terms_acceptances for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin());

-- What the signed-in portal user must accept, and whether they have.
create or replace function public.portal_terms_status()
returns jsonb
language plpgsql stable security definer set search_path to 'public'
as $fn$
declare
  v_text text;
  v_ver  text;
begin
  if public.portal_kind() is null then
    return jsonb_build_object('required', false);
  end if;
  select portal_terms into v_text from public.company_settings where tenant_id = public.auth_tenant_id();
  v_ver := md5(coalesce(v_text, ''));
  return jsonb_build_object(
    'required', true,
    'text', coalesce(v_text, ''),
    'version', v_ver,
    'accepted', exists (select 1 from public.portal_terms_acceptances
                         where user_id = auth.uid() and version = v_ver)
  );
end
$fn$;

create or replace function public.accept_portal_terms(p_version text)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_text text;
begin
  if public.portal_kind() is null then
    raise exception 'Only portal users accept portal terms.' using errcode = 'insufficient_privilege';
  end if;
  select portal_terms into v_text from public.company_settings where tenant_id = public.auth_tenant_id();
  if p_version is distinct from md5(coalesce(v_text, '')) then
    raise exception 'The terms have changed. Please read them again.' using errcode = 'restrict_violation';
  end if;
  insert into public.portal_terms_acceptances (user_id, tenant_id, version)
  values (auth.uid(), public.auth_tenant_id(), p_version)
  on conflict (user_id, version) do nothing;
end
$fn$;

create or replace function public.set_portal_terms(p_text text)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  if not public.is_admin() then
    raise exception 'Only an Admin can set the portal terms.' using errcode = 'insufficient_privilege';
  end if;
  update public.company_settings set portal_terms = nullif(trim(p_text), '')
   where tenant_id = public.auth_tenant_id();
  if not found then
    raise exception 'This company has no settings row.' using errcode = 'no_data_found';
  end if;
end
$fn$;
