-- Proof for SQL 2410 (private to-do lists). Run after 2410. It writes test rows as two real people and then rolls every one of
-- them back (the test runs inside a block that always ends in an error it catches), so nothing is left behind.
-- Expected: every row says pass = true.
create temp table if not exists _p2410 (n int, check_name text, pass boolean, detail text);
truncate _p2410;

do $proof$
declare
  a uuid; b uuid;
  res text[] := '{}';
  c int; ok boolean; d text;
  add_res text := '';
begin
  select id into a from auth.users order by created_at limit 1;
  select id into b from auth.users where id <> a order by created_at limit 1;
  if a is null or b is null then raise exception 'need two people in auth.users for this proof'; end if;

  begin
    -- person A signs in and adds two to-dos
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    insert into public.my_todos (title) values ('proof 2410 one'), ('proof 2410 two');
    select count(*) into c from public.my_todos where title like 'proof 2410%' and user_id = a;
    res := res || format('1|A adds two to-dos; the database fills in A as owner|%s|%s rows owned by A', c = 2, c);
    select count(*) into c from public.my_todos where title like 'proof 2410%';
    res := res || format('2|A sees their own two|%s|%s rows', c = 2, c);

    -- A's empty to-do is refused
    begin
      insert into public.my_todos (title) values ('   ');
      res := res || ('3|An empty to-do is refused|false|it was saved')::text;
    exception when check_violation then res := res || ('3|An empty to-do is refused|true|refused')::text;
    end;

    -- A cannot hand a to-do to B
    begin
      update public.my_todos set user_id = b where title = 'proof 2410 one';
      select count(*) into c from public.my_todos where title = 'proof 2410 one' and user_id = a;
      res := res || format('4|A cannot move a to-do to B|%s|row still with A: %s', c = 1, c);
    exception when others then res := res || format('4|A cannot move a to-do to B|true|refused: %s', sqlerrm);
    end;

    -- person B signs in
    perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
    select count(*) into c from public.my_todos where user_id = a;
    res := res || format('5|B sees none of A''s to-dos|%s|%s rows of A visible to B', c = 0, c);
    update public.my_todos set title = 'changed by B' where user_id = a or title like 'proof 2410%';
    get diagnostics c = row_count;
    res := res || format('6|B cannot change A''s to-dos|%s|%s rows changed', c = 0, c);
    delete from public.my_todos where user_id = a or title like 'proof 2410%';
    get diagnostics c = row_count;
    res := res || format('7|B cannot delete A''s to-dos|%s|%s rows deleted', c = 0, c);
    begin
      insert into public.my_todos (user_id, title) values (a, 'planted by B');
      res := res || ('8|B cannot add a to-do to A''s list|false|it was saved')::text;
    exception when insufficient_privilege then res := res || ('8|B cannot add a to-do to A''s list|true|refused by row level security')::text;
    end;

    -- signed out (anon)
    perform set_config('role', 'anon', true);
    perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    begin
      select count(*) into c from public.my_todos;
      res := res || format('9|Signed out sees nothing|%s|%s rows', c = 0, c);
    exception when insufficient_privilege then res := res || ('9|Signed out sees nothing|true|no access at all')::text;
    end;

    -- back to A: still exactly the two, untouched
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
    select count(*) into c from public.my_todos where title in ('proof 2410 one', 'proof 2410 two') and user_id = a;
    res := res || format('10|A''s two to-dos are still there, unchanged|%s|%s rows', c = 2, c);

    raise exception 'proof_2410_rollback';
  exception when raise_exception then
    if sqlerrm <> 'proof_2410_rollback' then raise; end if;
  end;

  -- set-up facts (read as the owner, outside the test)
  select relrowsecurity and relforcerowsecurity into ok from pg_class where oid = 'public.my_todos'::regclass;
  res := res || format('11|Row level security is on and forced|%s|', ok);
  select count(*) into c from pg_policies where schemaname = 'public' and tablename = 'my_todos';
  select string_agg(policyname || ':' || array_to_string(roles, ','), ' ') into d from pg_policies where schemaname = 'public' and tablename = 'my_todos';
  res := res || format('12|Exactly 4 policies, all for signed-in owners|%s|%s', c = 4 and d not like '%public%' and d not like '%anon%', d);
  select not has_table_privilege('anon', 'public.my_todos', 'select') into ok;
  res := res || format('13|Signed out has no grant on the table|%s|', ok);
  select count(*) into c from public.my_todos where title like 'proof 2410%' or title in ('changed by B', 'planted by B');
  res := res || format('14|Nothing from this proof was left behind|%s|%s rows', c = 0, c);

  insert into _p2410 select split_part(x, '|', 1)::int, split_part(x, '|', 2), split_part(x, '|', 3)::boolean, split_part(x, '|', 4) from unnest(res) x;
end
$proof$;

select n, check_name, pass, detail from _p2410 order by n;
