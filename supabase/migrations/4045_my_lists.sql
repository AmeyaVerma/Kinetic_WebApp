-- 4045 (Siddharth, 29 Dec 2026): everybody's own lists on My page. Sales: lists of customers with lanes, mail, phone, last call and a history of remarks.
-- Tracker: the sheets of an Excel, one list for each sheet. A list belongs to the person, not to a company: it is the same at every company the person opens.
-- Nobody else reads or changes it. No portal login has lists.
-- Undo: 4045_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4045) then raise exception '4045 has already been run. Nothing was changed.'; end if; end $g$;

create table public.my_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  section text not null check (section in ('Sales', 'Tracker')),
  name text not null check (length(btrim(name)) between 1 and 80),
  colour smallint not null default 0 check (colour between 0 and 5),
  pos integer not null default 0,
  columns jsonb check (columns is null or (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) between 1 and 100)),
  file_name text check (length(file_name) <= 200),
  heading text check (length(heading) <= 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((section = 'Tracker') = (columns is not null)));
create index my_lists_user on public.my_lists (user_id, section, pos);

create table public.my_list_customers (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.my_lists(id) on delete cascade,
  company text not null check (length(btrim(company)) between 1 and 160),
  person text check (length(person) <= 120),
  phone text check (length(phone) <= 60),
  email text check (length(email) <= 200),
  lanes text[] not null default '{}' check (cardinality(lanes) <= 30),
  last_called date,
  last_remark text,
  next_call date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz);
create index my_list_customers_list on public.my_list_customers (list_id);
comment on column public.my_list_customers.last_called is 'The newest call in my_list_remarks. Written by a trigger, never typed.';
comment on column public.my_list_customers.last_remark is 'The newest words in my_list_remarks. Written by a trigger, never typed.';

create table public.my_list_remarks (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.my_list_customers(id) on delete cascade,
  kind text not null default 'Note' check (kind in ('Call', 'Note')),
  on_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  body text not null default '' check (length(body) <= 4000),
  created_at timestamptz not null default now(),
  check (kind = 'Call' or btrim(body) <> ''));
create index my_list_remarks_customer on public.my_list_remarks (customer_id, on_date desc, created_at desc);

create table public.my_list_rows (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.my_lists(id) on delete cascade,
  pos integer not null,
  cells jsonb not null check (jsonb_typeof(cells) = 'array' and jsonb_array_length(cells) <= 100));
create index my_list_rows_list on public.my_list_rows (list_id, pos);

-- an active staff member: a portal login or a suspended login has no lists
create function public._my_lists_ok() returns boolean language sql stable security definer set search_path to 'public' as $f$
  select exists (select 1 from public.profiles p join public.memberships m on m.user_id = p.id where p.id = auth.uid() and p.status = 'Active') $f$;
revoke all on function public._my_lists_ok() from public, anon;
grant execute on function public._my_lists_ok() to authenticated;

do $p$ declare t text; begin
  foreach t in array array['my_lists', 'my_list_customers', 'my_list_remarks', 'my_list_rows'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $p$;
create policy my_lists_own on public.my_lists for all to authenticated
  using (user_id = (select auth.uid()) and (select public._my_lists_ok())) with check (user_id = (select auth.uid()) and (select public._my_lists_ok()));
create policy my_list_customers_own on public.my_list_customers for all to authenticated
  using (exists (select 1 from public.my_lists l where l.id = list_id)) with check (exists (select 1 from public.my_lists l where l.id = list_id and l.section = 'Sales'));
create policy my_list_remarks_own on public.my_list_remarks for all to authenticated
  using (exists (select 1 from public.my_list_customers c where c.id = customer_id)) with check (exists (select 1 from public.my_list_customers c where c.id = customer_id));
create policy my_list_rows_own on public.my_list_rows for all to authenticated
  using (exists (select 1 from public.my_lists l where l.id = list_id)) with check (exists (select 1 from public.my_lists l where l.id = list_id and l.section = 'Tracker'));

create function public._my_list_last_called() returns trigger language plpgsql set search_path to 'public' as $f$
declare v uuid;
begin
  foreach v in array array_remove(array[case when tg_op <> 'INSERT' then old.customer_id end, case when tg_op <> 'DELETE' then new.customer_id end], null) loop
    update public.my_list_customers c set updated_at = now(), last_called = (select max(r.on_date) from public.my_list_remarks r where r.customer_id = v and r.kind = 'Call'),
      last_remark = (select r.body from public.my_list_remarks r where r.customer_id = v and btrim(r.body) <> '' order by r.on_date desc, r.created_at desc limit 1) where c.id = v;
  end loop;
  return null;
end $f$;
revoke all on function public._my_list_last_called() from public, anon;
create trigger my_list_last_called after insert or update or delete on public.my_list_remarks for each row execute function public._my_list_last_called();

-- a customer typed in with the last call and its remark, all or nothing
create function public.my_list_add_customer(p_list uuid, p jsonb) returns uuid language plpgsql security invoker set search_path to 'public' as $f$
declare v uuid; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_called date := nullif(p->>'last_called', '')::date;
begin
  if v_called > v_today then raise exception 'The last call cannot be in the future.' using errcode = 'check_violation'; end if;
  insert into public.my_list_customers (list_id, company, person, phone, email, lanes, next_call)
  values (p_list, btrim(p->>'company'), nullif(btrim(p->>'person'), ''), nullif(btrim(p->>'phone'), ''), nullif(btrim(p->>'email'), ''),
          coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p->'lanes') = 'array' then p->'lanes' else '[]' end) x), '{}'), nullif(p->>'next_call', '')::date) returning id into v;
  if v_called is not null then insert into public.my_list_remarks (customer_id, kind, on_date, body) values (v, 'Call', v_called, coalesce(btrim(p->>'remark'), ''));
  elsif btrim(coalesce(p->>'remark', '')) <> '' then insert into public.my_list_remarks (customer_id, kind, body) values (v, 'Note', btrim(p->>'remark')); end if;
  return v;
end $f$;

-- one sheet of an Excel as a Tracker list, all or nothing
create function public.my_list_import_sheet(p_name text, p_file text, p_heading text, p_columns jsonb, p_rows jsonb) returns uuid language plpgsql security invoker set search_path to 'public' as $f$
declare v uuid;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 20000 then raise exception 'A sheet can have 20,000 rows at most.' using errcode = 'check_violation'; end if;
  insert into public.my_lists (section, name, file_name, heading, columns, pos)
  values ('Tracker', left(btrim(p_name), 80), left(p_file, 200), left(nullif(p_heading, ''), 4000), p_columns, (select coalesce(max(pos), 0) + 1 from public.my_lists where section = 'Tracker')) returning id into v;
  insert into public.my_list_rows (list_id, pos, cells) select v, o::int, r from jsonb_array_elements(p_rows) with ordinality x(r, o);
  return v;
end $f$;
revoke all on function public.my_list_add_customer(uuid, jsonb), public.my_list_import_sheet(text, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.my_list_add_customer(uuid, jsonb), public.my_list_import_sheet(text, text, text, jsonb, jsonb) to authenticated;

insert into public._functions_before (migration, signature, body) values (4045, '(done)', 'select 1');
notify pgrst, 'reload schema';
