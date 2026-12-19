-- SQL 2070 (Ameya 20 Dec: "Hide margin"): Zoho by booking keeps its documents for the named viewers, but per-booking sales, purchases,
-- margin and the unmatched totals are Admin only. Runs on top of the 1950 test.   bash tests/zoho/books-margin-db.sh
\i tests/zoho/books-db.sql
\i supabase/migrations/2070_zoho_books_margin_admin_only.sql
create temp table r2(what text, ok boolean);
select set_config('t.tenant', :rks, false), set_config('t.uid', :sud, false), set_config('t.admin', 'no', false) \gset
select public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000018') b \gset
insert into r2 select 'viewer: booking 018 has no sales, purchases or margin', (:'b'::jsonb)->'sales' = 'null' and (:'b'::jsonb)->'purchases' = 'null' and (:'b'::jsonb)->'margin' = 'null' and (:'b'::jsonb)->>'admin' = 'false';
insert into r2 select 'viewer: booking 018 still lists its 2 documents', jsonb_array_length((:'b'::jsonb)->'docs') = 2;
select public.zoho_books_by_booking() l \gset
insert into r2 select 'viewer: list rows keep counts and balances, no margin', jsonb_array_length((:'l'::jsonb)->'rows') = 3
  and (select bool_and(x->'margin' = 'null' and x->'sales' = 'null' and x->'purchases' = 'null' and x ? 'invoices' and x ? 'sales_balance') from jsonb_array_elements((:'l'::jsonb)->'rows') x);
insert into r2 select 'viewer: unmatched totals empty', (:'l'::jsonb)->'unmatched'->'sales' = 'null' and (:'l'::jsonb)->'unmatched'->'purchases' = 'null';
select set_config('t.admin', 'yes', false) \gset
select public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000018') b \gset
insert into r2 select 'Admin: booking 018 margin 62200', ((:'b'::jsonb)->>'margin')::numeric = 62200 and (:'b'::jsonb)->>'admin' = 'true';
select public.zoho_books_by_booking() l \gset
insert into r2 select 'Admin: list margin of 018', (select (x->>'margin')::numeric = 62200 from jsonb_array_elements((:'l'::jsonb)->'rows') x where x->>'ref' = 'RKSF2627000018');
\i supabase/migrations/2070_undo.sql
select set_config('t.admin', 'no', false) \gset
insert into r2 select 'undo: viewer sees margin again', ((public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000018'))->>'margin')::numeric = 62200;
select what, case when ok then 'PASS' else 'FAIL' end from r2;
do $$ begin if exists (select 1 from r2 where not ok) then raise exception 'books-margin FAILED'; end if; end $$;
select 'books-margin-db ok';
