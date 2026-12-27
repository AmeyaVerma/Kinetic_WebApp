-- A second run stops here and changes nothing; 4000_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4000 and signature = '(done)') then raise exception '4000 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4000 (27 Dec 2026): My Views. A person saves the filters of any list under a name and opens it again from the top bar, the menu or the search.
-- Personal only, by the owner's word: a row is read, changed and deleted by the person who made it, in the company it was made in, and by nobody else, Admin included.
create table if not exists public.my_views (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tenant_id  uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  path       text not null check (path like '/%' and path not like '//%' and char_length(path) <= 200),
  search     text not null default '' check (char_length(search) <= 1000),
  kept       jsonb not null default '{}'::jsonb check (jsonb_typeof(kept) = 'object' and pg_column_size(kept) <= 60000),
  position   double precision not null default 0,
  last_count integer,
  counted_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists my_views_name_idx on public.my_views (user_id, tenant_id, lower(btrim(name)));

create or replace function public.my_views_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.tenant_id is distinct from old.tenant_id then raise exception 'A view stays with the person and the company it was made in'; end if;
  elsif (select count(*) from public.my_views where user_id = new.user_id and tenant_id = new.tenant_id) >= 100 then
    raise exception 'You have 100 saved views. Delete one you no longer use first.';
  end if;
  return new;
end $$;
drop trigger if exists my_views_guard on public.my_views;
create trigger my_views_guard before insert or update on public.my_views for each row execute function public.my_views_guard();

alter table public.my_views enable row level security;
alter table public.my_views force row level security;
drop policy if exists my_views_own on public.my_views;
create policy my_views_own on public.my_views for all to authenticated
  using (user_id = (select auth.uid()) and tenant_id = (select public.auth_tenant_id()))
  with check (user_id = (select auth.uid()) and tenant_id = (select public.auth_tenant_id()));
revoke all on table public.my_views from public, anon, authenticated;
grant select, insert, update, delete on table public.my_views to authenticated;
revoke all on function public.my_views_guard() from public, anon, authenticated;

insert into public._functions_before (migration, signature, body) values (4000, '(done)', 'select 1');
notify pgrst, 'reload schema';
