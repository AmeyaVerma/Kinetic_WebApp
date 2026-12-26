-- Office expenses (SQL 3580) as the real people of a database copy: psql -d <copy> -v ON_ERROR_STOP=1 -f tests/office/office.sql. Ends in a rollback; made-up amounts.
begin;
-- a copy of the database may lack the storage grants the live one has
grant usage on schema storage to authenticated; grant select, insert on storage.objects to authenticated; alter table storage.objects enable row level security;
create function pg_temp.be(p_user uuid, p_t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true), set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = p_t where id = p_user;
  perform set_config('app.auth_tenant_c', '', true), set_config('app.auth_role_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); end $$;
create function pg_temp.no(p_sql text, p_like text) returns void language plpgsql as $$ begin
  begin execute p_sql; exception when others then if sqlerrm ilike p_like then return; end if; raise exception 'refused, but with other words: % (wanted %)', sqlerrm, p_like; end; raise exception 'NOT refused: %', p_sql; end $$;
do $$ declare
  rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; kl uuid := '346b813c-572d-487a-ba55-e800f04753fd'; fed uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  adm uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; acc uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; doc uuid := '0137b53c-1264-43df-82ca-938a564fc977'; mnr uuid := '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
  t uuid; u uuid; j jsonb; r jsonb; rent uuid; item uuid; ren uuid; x jsonb; d date := (now() at time zone 'Asia/Kolkata')::date; m date := date_trunc('month', d)::date; n int; k int := 0;
begin
  foreach t in array array[kl, rks] loop
    foreach u in array array[doc, mnr] loop -- other staff: nothing
      perform pg_temp.be(u, t);
      if public.office_can_see() or public.office_can_use() then raise exception 'other staff see it'; end if;
      perform pg_temp.no('select public.office_expenses()', '%do not have access%'); perform pg_temp.no($q$select public.office_bill_save('{"name":"Rent","amount":"5"}')$q$, '%do not have access%');
      perform pg_temp.no('select * from public.office_expense_bills', '%permission denied%'); k := k + 3;
    end loop;
    perform pg_temp.be(acc, t); -- the accounts person types
    if not public.office_can_use() then raise exception 'accounts cannot use it'; end if;
    r := public.office_bill_save(jsonb_build_object('name', ' Office   rent ', 'repeat', true, 'month', m, 'bill_date', m + 3, 'paid_on', m + 4, 'base', '1000', 'gst_pct', '18', 'tds_pct', '10')); rent := (r ->> 'id')::uuid;
    j := public.office_expenses(m); x := j -> 'bills' -> 0;
    if (x ->> 'name', (x ->> 'amount')::numeric, (x ->> 'tds_amt')::numeric, (x ->> 'gst_amt')::numeric, (x ->> 'cost')::numeric) is distinct from ('Office rent', 1080.00, 100.00, 180.00, 1000.00) then raise exception 'rent: %', x; end if;
    item := (x ->> 'item_id')::uuid;
    if item is null or not (x ->> 'monthly')::boolean then raise exception 'not monthly'; end if;
    if (j -> 'tds' -> 0 ->> 'due')::date <> (m + interval '1 month' + case when extract(month from m) = 3 then interval '29 days' else interval '6 days' end)::date then raise exception 'tds due %', j -> 'tds'; end if;
    -- the paid amount alone, with the rates: the amount before GST is worked back
    r := public.office_bill_save(jsonb_build_object('id', rent, 'name', 'Office rent', 'bill_date', m + 3, 'paid_on', m + 4, 'gst_pct', '18', 'tds_pct', '10', 'amount', '1080'));
    x := public.office_expenses(m) -> 'bills' -> 0; if (x ->> 'base')::numeric <> 1000 then raise exception 'worked back: %', x; end if;
    -- the paid amount alone, nothing else
    r := public.office_bill_save(jsonb_build_object('name', 'Cleaning', 'month', m, 'amount', '200')); if r ->> 'id' is null then raise exception 'amount alone: %', r; end if;
    -- the same bill twice: a warning, then allowed
    r := public.office_bill_save(jsonb_build_object('name', 'CLEANING.', 'month', m, 'amount', '200')); if r ->> 'warn' is distinct from 'same' then raise exception 'no warning: %', r; end if;
    r := public.office_bill_save(jsonb_build_object('name', 'CLEANING.', 'month', m, 'amount', '200', 'sure', true)); if r ->> 'id' is null then raise exception 'not saved: %', r; end if;
    -- a second rent of the same month stands on its own
    r := public.office_bill_save(jsonb_build_object('item_id', item, 'name', 'Office rent', 'month', m, 'amount', '50', 'sure', true));
    -- due and paid before the bill: saved, never refused
    r := public.office_bill_save(jsonb_build_object('name', 'WiFi', 'month', m, 'bill_date', m + 5, 'due_date', m - 15, 'paid_on', m - 15, 'amount', '88')); if r ->> 'id' is null then raise exception 'odd dates refused'; end if;
    -- wrong input: refused in words
    perform pg_temp.no($q$select public.office_bill_save('{"name":"Tea"}')$q$, '%amount%'); perform pg_temp.no($q$select public.office_bill_save('{"name":"","amount":"5"}')$q$, '%what the expense is%');
    perform pg_temp.no($q$select public.office_bill_save('{"name":"Tea","amount":"-5"}')$q$, '%below zero%'); perform pg_temp.no($q$select public.office_bill_save('{"name":"Tea","amount":"abc"}')$q$, '%Type a number%');
    perform pg_temp.no($q$select public.office_bill_save('{"name":"Tea","amount":"5","bill_date":"31/02/2026"}')$q$, '%cannot be read%');
    -- someone else changed it meanwhile
    perform pg_temp.no(format($q$select public.office_bill_save('{"id":"%s","name":"Office rent","amount":"5","was":"2020-01-01T00:00:00Z"}')$q$, rent), '%Someone else%');
    -- it comes back by itself: last month's item in this month, before anything is typed
    r := public.office_bill_save(jsonb_build_object('name', 'Phone', 'repeat', true, 'month', m - 20, 'amount', '70', 'tds_pct', null));
    select count(*) into n from jsonb_array_elements(public.office_expenses(m) -> 'bills') q where q ->> 'name' = 'Phone' and q ->> 'id' is null; if n <> 1 then raise exception 'phone did not come back: %', n; end if;
    select count(*) into n from jsonb_array_elements(public.office_expenses((m + 40)) -> 'bills') q; if n <> 0 then raise exception 'a month that has not started asks for bills'; end if;
    select (q ->> 'item_id')::uuid into item from jsonb_array_elements(public.office_expenses(m) -> 'bills') q where q ->> 'name' = 'Phone';
    perform pg_temp.no(format($q$select public.office_remove('skip', '%s', '')$q$, item), '%reason%');
    perform public.office_remove('skip', item, 'Free this month', m); select count(*) into n from jsonb_array_elements(public.office_expenses(m) -> 'bills') q where q ->> 'name' = 'Phone'; if n <> 0 then raise exception 'skip'; end if;
    perform public.office_bring_back('skip', (q ->> 'id')::uuid) from jsonb_array_elements(public.office_expenses(m) -> 'removed') q where q ->> 'kind' = 'skip';
    select count(*) into n from jsonb_array_elements(public.office_expenses(m) -> 'bills') q where q ->> 'name' = 'Phone'; if n <> 1 then raise exception 'skip undone'; end if;
    perform public.office_remove('stop', item, 'Line closed', m); select count(*) into n from jsonb_array_elements(public.office_expenses(m) -> 'bills') q where q ->> 'name' = 'Phone'; if n <> 0 then raise exception 'stop'; end if;
    -- remove with a reason, bring back, history
    perform pg_temp.no(format($q$select public.office_remove('bill', '%s', ' ')$q$, rent), '%reason%'); perform public.office_remove('bill', rent, 'Typed twice');
    select count(*) into n from jsonb_array_elements(public.office_expenses(m) -> 'removed') q where q ->> 'reason' = 'Typed twice' and q ->> 'by' is not null; if n <> 1 then raise exception 'removed list'; end if;
    perform public.office_bring_back('bill', rent); if jsonb_array_length(public.office_history(rent)) < 3 then raise exception 'history %', public.office_history(rent); end if;
    -- TDS deposited, and back
    perform pg_temp.no(format('select public.office_tds_deposited(%L, %L)', m, d + 3), '%ahead of today%');
    n := public.office_tds_deposited(m, d, '00123'); if n <> 1 or jsonb_array_length(public.office_expenses(m) -> 'tds') <> 0 then raise exception 'tds'; end if; perform public.office_tds_deposited(m, null);
    -- files: own company's folder only
    perform pg_temp.no(format($q$select public.office_file_set('bill', '%s', '%s/2026/x.pdf', 'x.pdf')$q$, rent, fed), '%does not belong%'); perform pg_temp.no(format($q$select public.office_file_set('bill', '%s', '%s/2026/x.pdf', 'x.pdf')$q$, rent, t), '%did not arrive%');
    insert into storage.objects (bucket_id, name) values ('office-bills', t || '/2026/x.pdf'); perform public.office_file_set('bill', rent, t || '/2026/x.pdf', 'x.pdf');
    perform pg_temp.no(format($q$insert into storage.objects (bucket_id, name) values ('office-bills', '%s/2026/y.pdf')$q$, case when t = kl then rks else kl end), '%row-level security%');
    -- renewals: the old record stays
    r := public.office_renewal_save(jsonb_build_object('name', 'Software', 'last_renewed', d - 356, 'renew_by', d + 9, 'amount', '900')); ren := (r ->> 'id')::uuid;
    perform pg_temp.no(format($q$select public.office_renewal_save('{"id":"%s","name":"Software","renew":true,"last_renewed":"%s","renew_by":"%s"}')$q$, ren, d, d + 2), '%must be after%');
    r := public.office_renewal_save(jsonb_build_object('id', ren, 'name', 'Software', 'renew', true, 'last_renewed', d, 'renew_by', d + 370, 'amount', '950'));
    x := public.office_expenses(m) -> 'renewals'; if jsonb_array_length(x) <> 1 or (x -> 0 -> 'before' -> 0 ->> 'amount')::numeric <> 900 then raise exception 'renewal %', x; end if;
    perform pg_temp.be(adm, t); if not public.office_can_use() or jsonb_array_length(public.office_expenses(m) -> 'bills') < 5 then raise exception 'admin'; end if;
    k := k + 40;
  end loop;
  -- one company never sees the other's
  perform pg_temp.be(acc, rks); if (public.office_expenses(m) -> 'bills')::text like '%' || rent || '%' is distinct from true then raise exception 'own bill missing'; end if;
  perform pg_temp.be(acc, kl); if (public.office_expenses(m) -> 'bills')::text like '%' || rent || '%' then raise exception 'other company bill shown'; end if;
  perform pg_temp.no(format($q$select public.office_remove('bill', '%s', 'not mine')$q$, rent), '%no longer in the list%');
  perform pg_temp.be(adm, fed); perform pg_temp.no('select public.office_expenses()', '%do not have access%'); -- Fedrex has no such page
  perform pg_temp.no('select public.office_renewal_reminders()', '%permission denied%');

  -- the bell: 30, 7 and 1 day before, once each, to admins and accounts; nothing old on the first day
  perform set_config('role', 'postgres', true); delete from public.office_expense_renewals;
  insert into public.office_expense_renewals (tenant_id, name, renew_by, created_at) values (kl, 'Typed today', d + 9, now()), (kl, 'Old one', d + 30, now() - interval '9 days'), (rks, 'Seven', d + 7, now() - interval '60 days'), (rks, 'Removed', d + 7, now() - interval '60 days');
  update public.office_expense_renewals set removed_at = now() where name = 'Removed';
  select public.office_renewal_reminders() into n; if n <> 10 then raise exception 'bell: % (4 admins + accounts, twice, wanted 10)', n; end if;
  if exists (select 1 from public.notifications where type = 'renewal_due' and (title like '%Typed today%' or title like '%Removed%' or user_id in (doc, mnr))) then raise exception 'rang for the wrong one'; end if;
  if public.office_renewal_reminders() <> 0 then raise exception 'rang twice'; end if;
  if (select public._office_tds_due('2027-03-01')) <> '2027-04-30' or public._office_tds_due('2026-12-01') <> '2027-01-07' then raise exception 'TDS last day'; end if;
  raise notice 'office expenses: % checks and the bell passed', k;
end $$;
rollback;
