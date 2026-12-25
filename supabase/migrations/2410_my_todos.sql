-- SQL 2410: a private to-do list for every signed-in person (Ameya, 21 Dec: "add a individual to-do list for every user,
-- will be separate for every user and only they can see it").
-- One table, my_todos. Every row belongs to the person who made it (user_id = auth.uid(), filled in by the database).
-- Row level security is forced: a person can read, add, change and delete only their own rows. There is no admin view,
-- no tenant column and no security definer function that reads it, so nobody else (Admin included) can see a list through the app.
-- A person who signs out or is not signed in (anon) has no grant at all.
-- Safe to run twice. Undo: 2410_undo.sql (drops the table and everything in it).

create table if not exists public.my_todos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null,
  due_on date,
  starred boolean not null default false,
  done_at timestamptz,
  position double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint my_todos_title_len check (char_length(btrim(title)) between 1 and 300)
);

create index if not exists my_todos_user_idx on public.my_todos (user_id, done_at, position);

-- updated_at moves on every change; the owner can never be changed after a row is made
create or replace function public.my_todos_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A to-do cannot be moved to another person';
  end if;
  new.updated_at := now();
  return new;
end $$;

-- a soft cap so one person cannot fill the table: 1000 to-dos each (open and done together)
create or replace function public.my_todos_cap()
returns trigger language plpgsql set search_path = public as $$
begin
  if (select count(*) from public.my_todos where user_id = new.user_id) >= 1000 then
    raise exception 'Your to-do list is full (1000 items). Clear some done items first.';
  end if;
  return new;
end $$;

drop trigger if exists my_todos_touch on public.my_todos;
create trigger my_todos_touch before update on public.my_todos for each row execute function public.my_todos_touch();
drop trigger if exists my_todos_cap on public.my_todos;
create trigger my_todos_cap before insert on public.my_todos for each row execute function public.my_todos_cap();

alter table public.my_todos enable row level security;
alter table public.my_todos force row level security;

drop policy if exists my_todos_select_own on public.my_todos;
drop policy if exists my_todos_insert_own on public.my_todos;
drop policy if exists my_todos_update_own on public.my_todos;
drop policy if exists my_todos_delete_own on public.my_todos;
create policy my_todos_select_own on public.my_todos for select to authenticated using (user_id = (select auth.uid()));
create policy my_todos_insert_own on public.my_todos for insert to authenticated with check (user_id = (select auth.uid()));
create policy my_todos_update_own on public.my_todos for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy my_todos_delete_own on public.my_todos for delete to authenticated using (user_id = (select auth.uid()));

revoke all on table public.my_todos from public, anon;
grant select, insert, update, delete on table public.my_todos to authenticated;
revoke all on function public.my_todos_touch() from public, anon, authenticated;
revoke all on function public.my_todos_cap() from public, anon, authenticated;

-- live updates between a person's own tabs and devices (Realtime still applies the policies above, so only their own rows arrive)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'my_todos') then
    execute 'alter publication supabase_realtime add table public.my_todos';
  end if;
end $$;
-- a DELETE event carries only the row id (Supabase sends no old values for a table with row level security), so nobody learns another person's text
