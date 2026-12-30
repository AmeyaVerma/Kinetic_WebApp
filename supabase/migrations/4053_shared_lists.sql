-- 4053 (Siddharth, 30 Dec 2026): two people can keep one set of Sales and Tracker lists (Siddharth and Capt. Khurana). Whatever either changes, both have.
-- Each person's own, never shared: Last called, Last texted, Next call and the history of calls. Remarks are each person's own too; where the pair says so the
-- other person reads the words, without the day and without "call" or "text". The same for Tracker columns with those names (Remarks, Last called, Last texted...).
-- A customer can have several people: name, designation, phone, mail and the state of their office; and several office addresses. A text is kept beside calls and notes.
-- The customer sheets of an Excel become Sales lists; what such a sheet says beside that (product, source, last meeting...) is kept in "details".
-- Undo: 4053_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4053) then raise exception '4053 has already been run. Nothing was changed.'; end if; end $g$;

-- who keeps one set of lists with whom: one row in each direction. Nobody reads or writes it through the website.
create table public.my_list_pairs (
  user_id uuid not null references public.profiles(id) on delete cascade,
  with_user uuid not null references public.profiles(id) on delete cascade,
  reads_remarks boolean not null default false,
  primary key (user_id, with_user), check (user_id <> with_user));
comment on table public.my_list_pairs is 'user_id works in the Sales and Tracker lists of with_user. reads_remarks: user_id reads the remarks of with_user (words only).';
alter table public.my_list_pairs enable row level security;
revoke all on public.my_list_pairs from public, anon, authenticated;
insert into public.my_list_pairs (user_id, with_user, reads_remarks)
select a.id, b.id, a.id = '2aee237f-6dc4-4a4a-8fc6-4d77839cd579' from public.profiles a, public.profiles b
where a.id <> b.id and a.id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579') and b.id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '2aee237f-6dc4-4a4a-8fc6-4d77839cd579');

create function public._my_list_with() returns setof uuid language sql stable security definer set search_path to 'public' as $f$
  select with_user from public.my_list_pairs where user_id = auth.uid() $f$;
-- for the line "Shared with ..." on the page
create function public.my_list_shared_with() returns table (name text, reads_mine boolean, i_read boolean) language sql stable security definer set search_path to 'public' as $f$
  select p.name, coalesce(b.reads_remarks, false), a.reads_remarks from public.my_list_pairs a join public.profiles p on p.id = a.with_user
  left join public.my_list_pairs b on b.user_id = a.with_user and b.with_user = a.user_id where a.user_id = auth.uid() and public._my_lists_ok() $f$;
drop policy my_lists_own on public.my_lists;
create policy my_lists_own on public.my_lists for all to authenticated
  using ((user_id = (select auth.uid()) or user_id in (select public._my_list_with())) and (select public._my_lists_ok()))
  with check ((user_id = (select auth.uid()) or user_id in (select public._my_list_with())) and (select public._my_lists_ok()));

-- the people of a customer. person, phone and email stay as the first of them.
alter table public.my_list_customers add column people jsonb not null default '[]' check (jsonb_typeof(people) = 'array' and jsonb_array_length(people) <= 30 and length(people::text) <= 20000);
update public.my_list_customers set people = jsonb_build_array(jsonb_build_object('name', coalesce(person, ''), 'designation', '', 'phone', coalesce(phone, ''), 'email', coalesce(email, ''), 'state', '')) where coalesce(person, phone, email) is not null;
alter table public.my_list_customers add column offices text[] not null default '{}' check (cardinality(offices) <= 30 and length(array_to_string(offices, '')) <= 12000),
  add column details jsonb not null default '[]' check (jsonb_typeof(details) = 'array' and jsonb_array_length(details) <= 60 and length(details::text) <= 40000);
comment on column public.my_list_customers.offices is 'Office addresses, one entry for each.';
comment on column public.my_list_customers.details is 'Other columns of the Excel the customer came from: [{"label": "Source", "value": "..."}].';
create function public._my_list_first_person() returns trigger language plpgsql set search_path to 'public' as $f$
begin
  if tg_op = 'INSERT' and new.people = '[]' then return new; end if;
  new.person := left(nullif(new.people->0->>'name', ''), 120); new.phone := left(nullif(new.people->0->>'phone', ''), 60); new.email := left(nullif(new.people->0->>'email', ''), 200);
  return new;
end $f$;
create trigger my_list_first_person before insert or update of people on public.my_list_customers for each row execute function public._my_list_first_person();

-- each person's own calls, texts and remarks
alter table public.my_list_remarks drop constraint my_list_remarks_kind_check, drop constraint my_list_remarks_check;
alter table public.my_list_remarks add constraint my_list_remarks_kind_check check (kind in ('Call', 'Text', 'Note')), add constraint my_list_remarks_check check (kind <> 'Note' or btrim(body) <> ''),
  add column user_id uuid references public.profiles(id) on delete cascade default auth.uid();
update public.my_list_remarks r set user_id = l.user_id from public.my_list_customers c join public.my_lists l on l.id = c.list_id where c.id = r.customer_id;
alter table public.my_list_remarks alter column user_id set not null;
drop policy my_list_remarks_own on public.my_list_remarks;
create policy my_list_remarks_own on public.my_list_remarks for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.my_list_customers c where c.id = customer_id))
  with check (user_id = (select auth.uid()) and exists (select 1 from public.my_list_customers c where c.id = customer_id));

create table public.my_list_mine (
  customer_id uuid not null references public.my_list_customers(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  last_called date, last_texted date, last_remark text, next_call date,
  primary key (customer_id, user_id));
comment on table public.my_list_mine is 'What one person has with one customer. last_called, last_texted and last_remark are written by a trigger from my_list_remarks, never typed.';
insert into public.my_list_mine (customer_id, user_id, last_called, last_remark, next_call)
select c.id, l.user_id, c.last_called, c.last_remark, c.next_call from public.my_list_customers c join public.my_lists l on l.id = c.list_id where c.last_called is not null or c.last_remark is not null or c.next_call is not null;
update public.my_list_customers set last_called = null, last_remark = null, next_call = null where last_called is not null or last_remark is not null or next_call is not null;
comment on column public.my_list_customers.last_called is 'Not used since 4053: see my_list_mine.';
comment on column public.my_list_customers.last_remark is 'Not used since 4053: see my_list_mine.';
comment on column public.my_list_customers.next_call is 'Not used since 4053: see my_list_mine.';

create or replace function public._my_list_last_called() returns trigger language plpgsql set search_path to 'public' as $f$
declare r public.my_list_remarks; o public.my_list_remarks;
begin
  if tg_op <> 'DELETE' then r := new; else r := old; end if;
  if tg_op = 'UPDATE' then o := old; if (o.customer_id, o.user_id) is distinct from (r.customer_id, r.user_id) then raise exception 'A remark stays with its customer.' using errcode = 'check_violation'; end if; end if;
  if not exists (select 1 from public.my_list_customers c where c.id = r.customer_id) then return null; end if;
  insert into public.my_list_mine as m (customer_id, user_id, last_called, last_texted, last_remark)
  select r.customer_id, r.user_id, max(x.on_date) filter (where x.kind = 'Call'), max(x.on_date) filter (where x.kind = 'Text'),
    (array_agg(x.body order by x.on_date desc, x.created_at desc) filter (where btrim(x.body) <> ''))[1]
  from public.my_list_remarks x where x.customer_id = r.customer_id and x.user_id = r.user_id
  on conflict (customer_id, user_id) do update set last_called = excluded.last_called, last_texted = excluded.last_texted, last_remark = excluded.last_remark;
  return null;
end $f$;

-- the other person's remarks: the words only. One customer: all of them. No customer: the newest of each.
create function public.my_list_their_remarks(p_customer uuid default null) returns jsonb language sql stable security definer set search_path to 'public' as $f$
  select coalesce(jsonb_object_agg(z.customer_id, z.words), '{}') from (
    select y.customer_id, jsonb_agg(jsonb_build_object('name', y.name, 'body', y.body) order by y.n) as words from (
      select r.customer_id, p.name, r.body, row_number() over (partition by r.customer_id order by r.on_date desc, r.created_at desc) as n
      from public.my_list_pairs a join public.my_list_remarks r on r.user_id = a.with_user join public.profiles p on p.id = a.with_user
      join public.my_list_customers c on c.id = r.customer_id join public.my_lists l on l.id = c.list_id
      where a.user_id = auth.uid() and a.reads_remarks and public._my_lists_ok() and btrim(r.body) <> '' and c.deleted_at is null and l.deleted_at is null
        and (l.user_id = auth.uid() or l.user_id = a.with_user) and (p_customer is null or r.customer_id = p_customer)) y
    where p_customer is not null or y.n = 1 group by y.customer_id) z $f$;

-- Tracker: a column named like Remarks, or like Last called / Last texted / Next call, is each person's own
create function public._my_list_own_column(p text) returns text language sql immutable set search_path to 'public' as $f$
  select case when x ~ '\m(last|next)\s*(call|called|calling|text|texted|msg|message|messaged|whatsapp|contact|contacted|spoke|spoken|follow\s*up)\M' or x ~ '^(called|texted|messaged|call|text)(\s*(on|date|at))?$' or x ~ '\m(call|text)\s*(date|on)\M' then 'private'
              when x ~ '\mremarks?\M' then 'remark' else '' end from (select btrim(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g')) as x) q $f$;
-- for the website: beside "columns", what each column is ('' shared, 'remark', 'private')
create function public.own_columns(l public.my_lists) returns text[] language sql stable set search_path to 'public' as $f$
  select coalesce(array_agg(public._my_list_own_column(c) order by o), '{}') from jsonb_array_elements_text(coalesce(l.columns, '[]')) with ordinality x(c, o) $f$;

create table public.my_list_cells_mine (
  row_id uuid not null references public.my_list_rows(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  col smallint not null check (col between 0 and 99),
  body text not null,
  primary key (row_id, user_id, col));

do $p$ declare t text; begin
  foreach t in array array['my_list_mine', 'my_list_cells_mine'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $p$;
create policy my_list_mine_own on public.my_list_mine for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.my_list_customers c where c.id = customer_id)) with check (user_id = (select auth.uid()) and exists (select 1 from public.my_list_customers c where c.id = customer_id));
create policy my_list_cells_mine_own on public.my_list_cells_mine for all to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.my_list_rows r where r.id = row_id)) with check (user_id = (select auth.uid()) and exists (select 1 from public.my_list_rows r where r.id = row_id));

-- takes what stands in a person's own columns out of the shared rows and keeps it as that person's
create function public._my_list_split(p_rows uuid[], p_cols int[]) returns void language plpgsql set search_path to 'public' as $f$
begin
  insert into public.my_list_cells_mine (row_id, user_id, col, body)
  select r.id, coalesce(auth.uid(), l.user_id), k, r.cells->>k from public.my_list_rows r join public.my_lists l on l.id = r.list_id, unnest(p_cols) k where r.id = any (p_rows) and coalesce(r.cells->>k, '') <> ''
  on conflict (row_id, user_id, col) do update set body = excluded.body;
  update public.my_list_rows r set cells = (select jsonb_agg(case when (o - 1) = any (p_cols) then '""'::jsonb else c end order by o) from jsonb_array_elements(r.cells) with ordinality x(c, o))
  where r.id = any (p_rows) and exists (select 1 from unnest(p_cols) k where coalesce(r.cells->>k, '') <> '');
end $f$;
create function public._my_list_rows_split() returns trigger language plpgsql set search_path to 'public' as $f$
declare x record;
begin
  for x in select l.id, array_agg(distinct n.id) as ids, w.cols from new_rows n join public.my_lists l on l.id = n.list_id
    cross join lateral (select array_agg((o - 1)::int) as cols from unnest(public.own_columns(l)) with ordinality u(k, o) where k <> '') w
    where exists (select 1 from unnest(w.cols) k where coalesce(n.cells->>k, '') <> '') group by l.id, w.cols loop
    perform public._my_list_split(x.ids, x.cols);
  end loop;
  return null;
end $f$;
create trigger my_list_rows_split_i after insert on public.my_list_rows referencing new table as new_rows for each statement execute function public._my_list_rows_split();
create trigger my_list_rows_split_u after update on public.my_list_rows referencing new table as new_rows for each statement execute function public._my_list_rows_split();

-- a column renamed into or out of these names: what the person who renames it has there goes with it; what the other person has stays the other person's
create function public._my_list_columns_split() returns trigger language plpgsql set search_path to 'public' as $f$
declare v_own int[]; v_back int[]; v_me uuid := coalesce(auth.uid(), new.user_id);
begin
  select array_agg((n.o - 1)::int) filter (where n.k <> '' and coalesce(b.k, '') = ''), array_agg((n.o - 1)::int) filter (where n.k = '' and coalesce(b.k, '') <> '') into v_own, v_back
  from unnest(public.own_columns(new)) with ordinality n(k, o) left join unnest(public.own_columns(old)) with ordinality b(k, o) on b.o = n.o;
  if v_own is not null then perform public._my_list_split(array(select id from public.my_list_rows where list_id = new.id), v_own); end if;
  if v_back is not null then
    update public.my_list_rows r set cells = (select jsonb_agg(coalesce(to_jsonb(m.body), r.cells->g, '""') order by g) from generate_series(0, greatest(jsonb_array_length(r.cells), (select max(k) + 1 from unnest(v_back) k)) - 1) g
      left join public.my_list_cells_mine m on m.row_id = r.id and m.user_id = v_me and m.col = g and g = any (v_back))
    where r.list_id = new.id and exists (select 1 from public.my_list_cells_mine m where m.row_id = r.id and m.user_id = v_me and m.col = any (v_back));
    delete from public.my_list_cells_mine m using public.my_list_rows r where r.id = m.row_id and r.list_id = new.id and m.user_id = v_me and m.col = any (v_back);
  end if;
  return null;
end $f$;
create trigger my_list_columns_split after update of columns on public.my_lists for each row when (old.columns is distinct from new.columns) execute function public._my_list_columns_split();

-- a sheet as this person sees it: the shared cells, this person's own cells, and beside them the other person's remarks where they may be read
create function public.my_list_sheet(p_list uuid) returns table (id uuid, pos integer, cells jsonb, theirs jsonb) language plpgsql stable security definer set search_path to 'public' as $f$
declare v_owner uuid; v_remarks int[]; v_own int[];
begin
  select l.user_id, (select array_agg((o - 1)::int) from unnest(public.own_columns(l)) with ordinality u(k, o) where k = 'remark'),
    (select array_agg((o - 1)::int) from unnest(public.own_columns(l)) with ordinality u(k, o) where k <> '') into v_owner, v_remarks, v_own from public.my_lists l where l.id = p_list and l.section = 'Tracker';
  if v_owner is null or not public._my_lists_ok() or not (v_owner = auth.uid() or v_owner in (select public._my_list_with())) then raise exception 'This sheet is not in your lists.' using errcode = 'insufficient_privilege'; end if;
  return query
  select r.id, r.pos,
    case when m.own is null then r.cells else (select jsonb_agg(coalesce(m.own->g::text, r.cells->g, '""') order by g) from generate_series(0, greatest(jsonb_array_length(r.cells), m.top + 1) - 1) g) end,
    t.words
  from public.my_list_rows r
  left join lateral (select jsonb_object_agg(x.col::text, x.body) as own, max(x.col)::int as top from public.my_list_cells_mine x where x.row_id = r.id and x.user_id = auth.uid() and x.col = any (v_own)) m on true
  left join lateral (select jsonb_object_agg(x.col::text, x.body) as words from public.my_list_pairs a join public.my_list_cells_mine x on x.user_id = a.with_user and x.row_id = r.id
                     where a.user_id = auth.uid() and a.reads_remarks and x.col = any (v_remarks) and x.body <> '') t on true
  where r.list_id = p_list order by r.pos, r.id;
end $f$;

-- one cell: two people can type in the same row without undoing each other
create function public.my_list_cell_save(p_row uuid, p_col integer, p_value text) returns void language plpgsql security invoker set search_path to 'public' as $f$
declare l public.my_lists; v text := coalesce(p_value, '');
begin
  select x.* into l from public.my_lists x join public.my_list_rows r on r.list_id = x.id where r.id = p_row for update of r;
  if l.id is null then raise exception 'This row is not there any more.' using errcode = 'no_data_found'; end if;
  if p_col is null or p_col < 0 or p_col >= jsonb_array_length(l.columns) then raise exception 'This column is not there any more.' using errcode = 'check_violation'; end if;
  if public._my_list_own_column(l.columns->>p_col) <> '' then
    if v = '' then delete from public.my_list_cells_mine where row_id = p_row and user_id = auth.uid() and col = p_col;
    else insert into public.my_list_cells_mine (row_id, col, body) values (p_row, p_col, v) on conflict (row_id, user_id, col) do update set body = excluded.body; end if;
  else
    update public.my_list_rows r set cells = (select jsonb_agg(case when g = p_col then to_jsonb(v) else coalesce(r.cells->g, '""') end order by g) from generate_series(0, greatest(jsonb_array_length(r.cells), p_col + 1) - 1) g) where r.id = p_row;
  end if;
end $f$;
-- one column: named again, or added at the end
create function public.my_list_column_save(p_list uuid, p_col integer, p_name text) returns void language plpgsql security invoker set search_path to 'public' as $f$
declare c jsonb;
begin
  if btrim(coalesce(p_name, '')) = '' then raise exception 'Give the column a name.' using errcode = 'check_violation'; end if;
  select columns into c from public.my_lists where id = p_list and section = 'Tracker' for update;
  if c is null then raise exception 'This sheet is not there any more.' using errcode = 'no_data_found'; end if;
  update public.my_lists set updated_at = now(), columns = case when p_col >= 0 and p_col < jsonb_array_length(c) then jsonb_set(c, array[p_col::text], to_jsonb(btrim(p_name))) else c || to_jsonb(btrim(p_name)) end where id = p_list;
end $f$;

create or replace function public.my_list_add_customer(p_list uuid, p jsonb) returns uuid language plpgsql security invoker set search_path to 'public' as $f$
declare v uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_called date := nullif(p->>'last_called', '')::date; v_next date := nullif(p->>'next_call', '')::date;
begin
  if v_called > v_today then raise exception 'The last call cannot be in the future.' using errcode = 'check_violation'; end if;
  insert into public.my_list_customers (list_id, company, people, offices, details, lanes)
  values (p_list, btrim(p->>'company'), case when jsonb_typeof(p->'people') = 'array' then p->'people' when coalesce(nullif(btrim(p->>'person'), ''), nullif(btrim(p->>'phone'), ''), nullif(btrim(p->>'email'), '')) is null then '[]'
          else jsonb_build_array(jsonb_build_object('name', coalesce(btrim(p->>'person'), ''), 'designation', '', 'phone', coalesce(btrim(p->>'phone'), ''), 'email', coalesce(btrim(p->>'email'), ''), 'state', '')) end,
          coalesce((select array_agg(x order by o) from jsonb_array_elements_text(case when jsonb_typeof(p->'offices') = 'array' then p->'offices' else '[]' end) with ordinality y(x, o)), '{}'),
          case when jsonb_typeof(p->'details') = 'array' then p->'details' else '[]' end,
          coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'lanes') = 'array' then p->'lanes' else '[]' end) x), '{}')) returning id into v;
  if v_called is not null then insert into public.my_list_remarks (customer_id, kind, on_date, body) values (v, 'Call', v_called, coalesce(btrim(p->>'remark'), ''));
  elsif btrim(coalesce(p->>'remark', '')) <> '' then insert into public.my_list_remarks (customer_id, kind, body) values (v, 'Note', btrim(p->>'remark')); end if;
  if v_next is not null then insert into public.my_list_mine (customer_id, next_call) values (v, v_next) on conflict (customer_id, user_id) do update set next_call = excluded.next_call; end if;
  return v;
end $f$;

-- one customer sheet of an Excel as a Sales list, all or nothing
create function public.my_list_import_customers(p_name text, p_file text, p_customers jsonb) returns uuid language plpgsql security invoker set search_path to 'public' as $f$
declare v uuid; n integer; c jsonb;
begin
  if jsonb_typeof(p_customers) is distinct from 'array' or jsonb_array_length(p_customers) not between 1 and 5000 then raise exception 'A list can take 1 to 5,000 customers at a time.' using errcode = 'check_violation'; end if;
  select coalesce(max(pos), 0) + 1 into n from public.my_lists where section = 'Sales' and deleted_at is null;
  insert into public.my_lists (section, name, file_name, colour, pos) values ('Sales', left(btrim(p_name), 80), left(p_file, 200), (n - 1) % 6, n) returning id into v;
  for c in select x from jsonb_array_elements(p_customers) x loop perform public.my_list_add_customer(v, c); end loop;
  return v;
end $f$;

do $p$ declare f text; begin
  foreach f in array array['_my_list_with()', 'my_list_shared_with()', '_my_list_first_person()', 'my_list_their_remarks(uuid)', '_my_list_own_column(text)', 'own_columns(public.my_lists)', '_my_list_split(uuid[], int[])', '_my_list_rows_split()', '_my_list_columns_split()',
      'my_list_import_customers(text, text, jsonb)', 'my_list_sheet(uuid)', 'my_list_cell_save(uuid, integer, text)', 'my_list_column_save(uuid, integer, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    if f !~ '(first_person|rows_split|columns_split)' then execute format('grant execute on function public.%s to authenticated', f); end if;
  end loop;
end $p$;

insert into public._functions_before (migration, signature, body) values (4053, '(done)', 'select 1');
notify pgrst, 'reload schema';
