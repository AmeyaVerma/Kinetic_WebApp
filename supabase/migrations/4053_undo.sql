-- Undo 4053: each person's lists are their own again. It stops when that would lose what somebody has written.
set local lock_timeout = '5s';
do $u$ begin
  if not exists (select 1 from public._functions_before where migration = 4053 and signature = '(done)') then raise exception '4053 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.my_list_customers where jsonb_array_length(people) > 1 or coalesce(people->0->>'designation', '') <> '' or coalesce(people->0->>'state', '') <> '' or offices <> '{}' or details <> '[]')
    or exists (select 1 from public.my_list_remarks r join public.my_list_customers c on c.id = r.customer_id join public.my_lists l on l.id = c.list_id where r.kind = 'Text' or r.user_id <> l.user_id)
    or exists (select 1 from public.my_list_mine m join public.my_list_customers c on c.id = m.customer_id join public.my_lists l on l.id = c.list_id where m.user_id <> l.user_id and m.next_call is not null)
    or exists (select 1 from public.my_list_cells_mine m join public.my_list_rows r on r.id = m.row_id join public.my_lists l on l.id = r.list_id where m.user_id <> l.user_id) then
    raise exception '4053: people, office addresses, texts or a second person''s remarks are there. Put the website back and leave the lists where they are. To stop the sharing alone: delete from my_list_pairs.'; end if;
end $u$;
drop trigger my_list_rows_split_i on public.my_list_rows; drop trigger my_list_rows_split_u on public.my_list_rows; drop trigger my_list_columns_split on public.my_lists; drop trigger my_list_first_person on public.my_list_customers;
update public.my_list_rows r set cells = (select jsonb_agg(coalesce(to_jsonb(m.body), r.cells->g, '""') order by g) from generate_series(0, greatest(jsonb_array_length(r.cells), (select max(col) + 1 from public.my_list_cells_mine where row_id = r.id)) - 1) g left join public.my_list_cells_mine m on m.row_id = r.id and m.col = g)
where exists (select 1 from public.my_list_cells_mine m where m.row_id = r.id);
update public.my_list_customers c set last_called = m.last_called, last_remark = m.last_remark, next_call = m.next_call from public.my_list_mine m, public.my_lists l where m.customer_id = c.id and l.id = c.list_id and l.user_id = m.user_id;
drop function public.my_list_import_customers(text, text, jsonb), public.my_list_shared_with(), public.my_list_their_remarks(uuid), public.my_list_sheet(uuid), public.my_list_cell_save(uuid, integer, text), public.my_list_column_save(uuid, integer, text),
  public._my_list_columns_split(), public._my_list_rows_split(), public._my_list_split(uuid[], int[]), public.own_columns(public.my_lists), public._my_list_own_column(text), public._my_list_first_person();
drop table public.my_list_mine, public.my_list_cells_mine;
drop policy my_lists_own on public.my_lists;
create policy my_lists_own on public.my_lists for all to authenticated
  using (user_id = (select auth.uid()) and (select public._my_lists_ok())) with check (user_id = (select auth.uid()) and (select public._my_lists_ok()));
drop policy my_list_remarks_own on public.my_list_remarks;
create policy my_list_remarks_own on public.my_list_remarks for all to authenticated
  using (exists (select 1 from public.my_list_customers c where c.id = customer_id)) with check (exists (select 1 from public.my_list_customers c where c.id = customer_id));
drop function public._my_list_with(); drop table public.my_list_pairs;
alter table public.my_list_remarks drop column user_id, drop constraint my_list_remarks_kind_check, drop constraint my_list_remarks_check;
alter table public.my_list_remarks add constraint my_list_remarks_kind_check check (kind in ('Call', 'Note')), add constraint my_list_remarks_check check (kind = 'Call' or btrim(body) <> '');
alter table public.my_list_customers drop column people, drop column offices, drop column details;
comment on column public.my_list_customers.last_called is 'The newest call in my_list_remarks. Written by a trigger, never typed.';
comment on column public.my_list_customers.last_remark is 'The newest words in my_list_remarks. Written by a trigger, never typed.';
comment on column public.my_list_customers.next_call is null;
create or replace function public._my_list_last_called() returns trigger language plpgsql set search_path to 'public' as $f$
declare v uuid;
begin
  foreach v in array array_remove(array[case when tg_op <> 'INSERT' then old.customer_id end, case when tg_op <> 'DELETE' then new.customer_id end], null) loop
    update public.my_list_customers c set updated_at = now(), last_called = (select max(r.on_date) from public.my_list_remarks r where r.customer_id = v and r.kind = 'Call'),
      last_remark = (select r.body from public.my_list_remarks r where r.customer_id = v and btrim(r.body) <> '' order by r.on_date desc, r.created_at desc limit 1) where c.id = v;
  end loop;
  return null;
end $f$;
create or replace function public.my_list_add_customer(p_list uuid, p jsonb) returns uuid language plpgsql security invoker set search_path to 'public' as $f$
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
delete from public._functions_before where migration = 4053;
notify pgrst, 'reload schema';
