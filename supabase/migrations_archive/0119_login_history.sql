-- Login history (spec v2: "login history").
--
-- Each sign-in is recorded once: who, when, from which address and browser. The
-- address and browser come from the request headers the API gateway sets, read
-- on the server, not from anything the page says about itself. The page only
-- tells the server "I signed in at this time", and a unique key on
-- (user, sign-in time) makes repeating the call harmless, so a refreshed tab
-- does not write a second row for the same sign-in.
--
-- Admins read the history for their company; a person reads their own.

create table if not exists public.login_history (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null,
  tenant_id    uuid,
  signed_in_at timestamptz not null,
  ip           text,
  user_agent   text,
  recorded_at  timestamptz not null default now(),
  unique (user_id, signed_in_at)
);

create index if not exists login_history_user_idx on public.login_history (user_id, signed_in_at desc);

alter table public.login_history enable row level security;

drop policy if exists "read own login history" on public.login_history;
create policy "read own login history" on public.login_history for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "admins read login history" on public.login_history;
create policy "admins read login history" on public.login_history for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_admin());

create or replace function public.record_login(p_signed_in_at timestamptz)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_headers json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
  v_ip text := split_part(coalesce(v_headers ->> 'x-forwarded-for', v_headers ->> 'cf-connecting-ip', ''), ',', 1);
begin
  if auth.uid() is null then
    return;
  end if;
  -- A signed-in time in the future, or years old, is not a real sign-in.
  if p_signed_in_at > now() + interval '5 minutes' or p_signed_in_at < now() - interval '2 days' then
    return;
  end if;
  insert into public.login_history (user_id, tenant_id, signed_in_at, ip, user_agent)
  values (auth.uid(), public.auth_tenant_id(), p_signed_in_at, nullif(trim(v_ip), ''), left(v_headers ->> 'user-agent', 300))
  on conflict (user_id, signed_in_at) do nothing;
end
$fn$;
