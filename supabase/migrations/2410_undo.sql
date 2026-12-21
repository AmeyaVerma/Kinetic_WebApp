-- Undo SQL 2410: removes the private to-do lists (every person's items are deleted with the table).
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'my_todos') then
    execute 'alter publication supabase_realtime drop table public.my_todos';
  end if;
end $$;
drop table if exists public.my_todos;
drop function if exists public.my_todos_touch();
drop function if exists public.my_todos_cap();
