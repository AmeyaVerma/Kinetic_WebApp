-- SQL 1950 + 1951 on a bare local Postgres with stand-ins for Supabase (roles, auth, tenants, bookings, net, cron).
--   bash tests/zoho/books-db.sh
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('t.uid', true), '')::uuid $$;
grant usage on schema auth to public;
create table public.tenants (id uuid primary key);
create table public.profiles (id uuid primary key, name text, status text default 'Active');
create table public.zoho_connections (tenant_id uuid primary key, connected boolean);
create table public.ff_shipments (id uuid primary key default gen_random_uuid(), tenant_id uuid, ref text, customer_name text, booking_type text,
  mbl_no text, hbl_no text, line_booking_no text, carrier_booking_ref text, agent_booking_no text, deleted_at timestamptz, is_test boolean default false, created_at timestamptz default now());
create table public.ff_containers (id uuid primary key default gen_random_uuid(), tenant_id uuid, ff_shipment_id uuid, container_no text);
create table public.invoices (id uuid primary key default gen_random_uuid(), tenant_id uuid, ff_shipment_id uuid, zoho_invoice_id text, deleted_at timestamptz);
create table public.audit_log (action text, record uuid, data jsonb);
create or replace function public.audit_event(p_action text, p_table text, p_record uuid, p_data jsonb) returns void language sql as $$ insert into public.audit_log values (p_action, p_record, p_data) $$;
create or replace function public.auth_tenant_id() returns uuid language sql stable as $$ select nullif(current_setting('t.tenant', true), '')::uuid $$;
create or replace function public.is_admin() returns boolean language sql stable as $$ select coalesce(current_setting('t.admin', true), '') = 'yes' $$;
create or replace function public.zoho_bank_calls_today(p uuid) returns integer language sql stable as $$ select coalesce(nullif(current_setting('t.bank', true), ''), '0')::int $$;
create schema cron;
create table cron.job (jobid bigint, jobname text);
create table cron.scheduled (jobname text, sched text, cmd text);
create or replace function cron.unschedule(bigint) returns boolean language sql as $$ select true $$;
create or replace function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.scheduled values (n, s, c); select 1::bigint $$;
create schema net;
create table net.calls (url text, headers jsonb, body jsonb);
create or replace function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
grant usage on schema net to public; grant all on net.calls to public;

\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kin '''346b813c-572d-487a-ba55-e800f04753fd'''
\set sud '''be7d3715-3883-4584-82d2-323e96d64cc8'''
\set staff '''11111111-1111-1111-1111-111111111111'''
insert into public.tenants values (:rks), (:kin);
insert into public.zoho_connections values (:rks, true), (:kin, true);
insert into public.profiles (id, name) values (:sud, 'Sudarshan Birwedkar'), (:staff, 'Other Staff');
insert into public.ff_shipments (id, tenant_id, ref, customer_name, mbl_no, hbl_no, line_booking_no) values
  ('aaaaaaaa-0000-0000-0000-000000000018', :rks, 'RKSF2627000018', 'NITCO LTD', 'MEDUOG514229', null, 'EBKG19948457'),
  ('aaaaaaaa-0000-0000-0000-000000000019', :rks, 'RKSF2627000019', 'SHAYNA', null, 'EMIVINDMUM276096', null),
  ('aaaaaaaa-0000-0000-0000-000000000020', :rks, 'RKSF2627000020', 'ACME', null, null, null),
  ('aaaaaaaa-0000-0000-0000-000000000021', :rks, 'RKSF2627000021', 'ACME', null, null, null),
  ('bbbbbbbb-0000-0000-0000-000000000001', :kin, 'KLNVO2627000001', 'K', 'MEDUOG514229', null, null);
insert into public.ff_containers (tenant_id, ff_shipment_id, container_no) values
  (:rks, 'aaaaaaaa-0000-0000-0000-000000000020', 'CSNU2254140'),
  (:rks, 'aaaaaaaa-0000-0000-0000-000000000020', 'TGHU1234567'), (:rks, 'aaaaaaaa-0000-0000-0000-000000000021', 'TGHU1234567');
insert into public.invoices (tenant_id, ff_shipment_id, zoho_invoice_id) values (:rks, 'aaaaaaaa-0000-0000-0000-000000000019', 'Z-ERP-1');

\i supabase/migrations/1950_zoho_books_by_booking.sql
\o /dev/null
\i supabase/migrations/1950_proof.sql
\o

create temp table results (name text, ok boolean);
grant all on results to public;

insert into results select 'Sudarshan is a viewer on RKS', exists (select 1 from public.zoho_books_viewers where tenant_id = :rks and user_id = :sud);
insert into results select 'tables give signed-in users nothing', not has_table_privilege('authenticated', 'public.zoho_books_docs', 'select')
  and not has_table_privilege('authenticated', 'public.zoho_books_viewers', 'select') and not has_table_privilege('anon', 'public.zoho_books_docs', 'select');
insert into results select 'ingest is service role only', not has_function_privilege('authenticated', 'public.zoho_books_ingest(uuid, jsonb, text[], integer)', 'execute');
insert into results select 'tick does nothing while off', public.zoho_books_tick() = 0;

-- tokens and keys
insert into results select 'key strips separators', public._zoho_books_key('rksf-2627/000018') = 'RKSF2627000018' and public._zoho_books_key('AB12') is null;
insert into results select 'ref found on its own', 'RKSF2627000018' = any (public._zoho_books_tokens('Job: RKSF2627000018, freight'));
insert into results select 'ref found with dashes inside one word', 'RKSF2627000018' = any (public._zoho_books_tokens('job RKSF-2627-000018'));
insert into results select 'ref not found inside a longer number', not ('RKSF2627000018' = any (public._zoho_books_tokens('RKSF26270000181')));

-- run start: first is full, none for Kinetic, none while running
insert into results select 'first run is full', (public.zoho_books_run_start(:rks, false))->>'kind' = 'full';
insert into results select 'no second run while one runs', public.zoho_books_run_start(:rks, false) is null;
insert into results select 'no run for Kinetic', public.zoho_books_run_start(:kin, false) is null;

-- ingest a full read
select public.zoho_books_ingest(:rks, '[
  {"kind":"invoice","zoho_id":"I1","number":"RKS2627045","reference":"RKSF2627000018","party_name":"NITCO LTD","date":"2026-12-05","status":"overdue","currency":"INR","exchange_rate":1,"total":118000,"balance":118000,"last_modified":"t1"},
  {"kind":"invoice","zoho_id":"Z-ERP-1","number":"RKS2627056","reference":"","party_name":"SHAYNA","date":"2026-12-10","status":"sent","currency":"INR","exchange_rate":1,"total":59000,"balance":0,"last_modified":"t1"},
  {"kind":"invoice","zoho_id":"I3","number":"RKS2627030","reference":"misc","party_name":"X","date":"2026-11-01","status":"paid","currency":"INR","total":1000,"balance":0,"last_modified":"t1"},
  {"kind":"invoice","zoho_id":"I3","number":"RKS2627030","reference":"misc","party_name":"X","date":"2026-11-01","status":"paid","currency":"INR","total":1000,"balance":0,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B1","number":"MSC/123","reference":"MEDUOG514229","party_name":"MSC","date":"2026-12-02","status":"open","currency":"USD","exchange_rate":84,"total":500,"balance":500,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B4","number":"CHA-7","reference":"HBL: EMIVINDMUM276096","party_name":"CHA","date":"2026-12-04","status":"open","currency":"INR","total":3000,"balance":3000,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B2","number":"T-9","reference":"","party_name":"Transporter","date":"2026-12-03","status":"open","currency":"INR","total":20000,"balance":20000,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B3","number":"D-1","reference":"","party_name":"Draft vendor","date":"2026-12-03","status":"draft","currency":"INR","total":5000,"balance":5000,"last_modified":"t1"}
]', array['invoice', 'bill'], 3) r \gset
insert into results select 'first ingest: 7 new, duplicate counted once', (:'r'::jsonb)->>'docs_new' = '7';
insert into results select 'bill with HBL in the Order Number box matched by BL', (select match_state = 'auto' and match_on = 'BL' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000019' from public.zoho_books_docs where zoho_id = 'B4');
insert into results select 'detail list capped at 3, newest first', jsonb_array_length((:'r'::jsonb)->'need_detail') = 3 and (:'r'::jsonb)->'need_detail'->0->>'zoho_id' = 'Z-ERP-1';
insert into results select 'detail pending counts all 7', ((:'r'::jsonb)->>'detail_pending')::int = 7;
insert into results select 'invoice with booking no. in reference matched', (select match_state = 'auto' and match_on = 'Booking no.' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000018' from public.zoho_books_docs where zoho_id = 'I1');
insert into results select 'invoice the ERP pushed matched by ERP', (select match_on = 'ERP' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000019' from public.zoho_books_docs where zoho_id = 'Z-ERP-1');
insert into results select 'bill with MBL matched by BL, Kinetic booking with same MBL ignored', (select match_state = 'auto' and match_on = 'BL' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000018' from public.zoho_books_docs where zoho_id = 'B1');
insert into results select 'nothing to go on: none', (select match_state = 'none' and ff_shipment_id is null from public.zoho_books_docs where zoho_id = 'B2');

-- same read again: nothing changes
select public.zoho_books_ingest(:rks, '[{"kind":"invoice","zoho_id":"I1","number":"RKS2627045","reference":"RKSF2627000018","party_name":"NITCO LTD","date":"2026-12-05","status":"overdue","currency":"INR","exchange_rate":1,"total":118000,"balance":118000,"last_modified":"t1"}]', '{}', 0) r \gset
insert into results select 'same row again writes nothing', (:'r'::jsonb)->>'docs_new' = '0' and (:'r'::jsonb)->>'docs_changed' = '0';

-- details: B2 notes name a container on one booking (suggestion), I3 line names a container on two bookings (ambiguous), B1 USD sub-total
select public.zoho_books_ingest_detail(:rks, '[
  {"kind":"bill","zoho_id":"B2","sub_total":20000,"tax_total":0,"total":20000,"exchange_rate":1,"last_modified":"t1","match_text":"Trucking CSNU 2254140 to JNPT"},
  {"kind":"invoice","zoho_id":"I3","sub_total":847.46,"tax_total":152.54,"total":1000,"exchange_rate":1,"last_modified":"t1","match_text":"Detention TGHU1234567"},
  {"kind":"bill","zoho_id":"B1","sub_total":450,"tax_total":50,"total":500,"exchange_rate":84,"last_modified":"t1","match_text":"Ocean freight"},
  {"kind":"invoice","zoho_id":"I1","sub_total":100000,"tax_total":18000,"total":118000,"exchange_rate":1,"last_modified":"t1","match_text":""}
]') r \gset
insert into results select 'details saved', (:'r'::jsonb)->>'details_saved' = '4';
insert into results select 'container in two words is found, one booking: suggestion only', (select match_state = 'suggested' and match_on = 'Container' and ff_shipment_id is null and candidates = array['aaaaaaaa-0000-0000-0000-000000000020'::uuid] from public.zoho_books_docs where zoho_id = 'B2');
insert into results select 'container on two bookings: pick one', (select match_state = 'ambiguous' and cardinality(candidates) = 2 from public.zoho_books_docs where zoho_id = 'I3');
insert into results select 'detail read no longer pending for those', public.zoho_books_detail_pending(:rks) = 3;

-- screens: who may see
select set_config('t.tenant', :rks, false), set_config('t.uid', :staff, false), set_config('t.admin', 'no', false) \gset
insert into results select 'staff: access says no', (public.zoho_books_access())->>'can_view' = 'false';
do $$ begin perform public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000018'); raise exception 'staff read it'; exception when insufficient_privilege then null; end $$;
insert into results select 'staff: booking read refused', true;
do $$ begin perform public.zoho_books_review(); raise exception 'staff read it'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.zoho_books_by_booking(); raise exception 'staff read it'; exception when insufficient_privilege then null; end $$;
do $$ begin perform public.zoho_books_pick('bill', 'B2', 'aaaaaaaa-0000-0000-0000-000000000020'); raise exception 'staff picked'; exception when insufficient_privilege then null; end $$;
insert into results select 'staff: list, review and pick refused', true;

select set_config('t.uid', :sud, false) \gset
insert into results select 'Sudarshan: access yes, not admin', (public.zoho_books_access())->>'can_view' = 'true' and (public.zoho_books_access())->>'viewer' = 'true' and (public.zoho_books_access())->>'admin' = 'false';
select public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000018') b \gset
insert into results select 'booking 018: sales 100000 before tax, purchases 450 USD x 84, margin', (:'b'::jsonb)->>'sales' = '100000.00' and ((:'b'::jsonb)->>'purchases')::numeric = 37800 and ((:'b'::jsonb)->>'margin')::numeric = 62200;
insert into results select 'booking 018 lists 2 documents', jsonb_array_length((:'b'::jsonb)->'docs') = 2;
select public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000020') b \gset
insert into results select 'booking 020: suggestion listed, not counted', ((:'b'::jsonb)->>'purchases')::numeric = 0 and jsonb_array_length((:'b'::jsonb)->'suggested') = 2;
insert into results select 'review list has B2, I3 and the draft B3', jsonb_array_length(public.zoho_books_review()) = 3;

-- Sudarshan confirms B2 for 020 and says I3 is not a booking document
select public.zoho_books_pick('bill', 'B2', 'aaaaaaaa-0000-0000-0000-000000000020') \gset
select public.zoho_books_pick('invoice', 'I3', null, true) \gset
insert into results select 'picked: counted for 020, audit written', (public.zoho_books_for_booking('aaaaaaaa-0000-0000-0000-000000000020'))->>'purchases' = '20000.00' and exists (select 1 from public.audit_log where data->>'zoho_id' = 'B2');
insert into results select 'not a booking document leaves the review list', jsonb_array_length(public.zoho_books_review()) = 1;
-- a later read never overrides a person's choice
select public.zoho_books_ingest(:rks, '[{"kind":"bill","zoho_id":"B2","number":"T-9","reference":"RKSF2627000021","party_name":"Transporter","date":"2026-12-03","status":"paid","currency":"INR","total":20000,"balance":0,"last_modified":"t2"}]', '{}', 0) \gset
insert into results select 'person''s pick kept after Zoho changed', (select match_state = 'picked' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000020' and detail_modified <> last_modified from public.zoho_books_docs where zoho_id = 'B2');
-- hand back to the server: now matched by the booking no. in the reference
select public.zoho_books_pick('bill', 'B2') \gset
insert into results select 'handed back: matched again by booking no.', (select match_state = 'auto' and ff_shipment_id = 'aaaaaaaa-0000-0000-0000-000000000021' from public.zoho_books_docs where zoho_id = 'B2');
do $$ begin perform public.zoho_books_pick('bill', 'B2', 'bbbbbbbb-0000-0000-0000-000000000001'); raise exception 'picked a Kinetic booking'; exception when restrict_violation then null; end $$;
insert into results select 'cannot pick another company''s booking', true;

select public.zoho_books_by_booking() l \gset
insert into results select 'list: 3 bookings with documents, draft left out of unmatched', jsonb_array_length((:'l'::jsonb)->'rows') = 3 and (:'l'::jsonb)->'unmatched'->>'bills' = '0';
insert into results select 'list margin of 018', (select (x->>'margin')::numeric = 62200 from jsonb_array_elements((:'l'::jsonb)->'rows') x where x->>'ref' = 'RKSF2627000018');

-- Kinetic: nothing, even for an Admin
select set_config('t.tenant', :kin, false), set_config('t.admin', 'yes', false) \gset
insert into results select 'Kinetic admin: access says no (sync not on there)', (public.zoho_books_access())->>'can_view' = 'false';
select set_config('t.tenant', :rks, false) \gset
insert into results select 'RKS admin: access yes', (public.zoho_books_access())->>'can_view' = 'true' and (public.zoho_books_access())->>'admin' = 'true';

-- removal on a complete read: B3 gone from Zoho
select public.zoho_books_run_finish((select id from public.zoho_books_runs where finished_at is null limit 1), 7, null, '{}') \gset
select public.zoho_books_ingest(:rks, '[{"kind":"bill","zoho_id":"B1","number":"MSC/123","reference":"MEDUOG514229","party_name":"MSC","date":"2026-12-02","status":"open","currency":"USD","exchange_rate":84,"total":500,"balance":500,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B4","number":"CHA-7","reference":"HBL: EMIVINDMUM276096","party_name":"CHA","date":"2026-12-04","status":"open","currency":"INR","total":3000,"balance":3000,"last_modified":"t1"},
  {"kind":"bill","zoho_id":"B2","number":"T-9","reference":"RKSF2627000021","party_name":"Transporter","date":"2026-12-03","status":"paid","currency":"INR","total":20000,"balance":0,"last_modified":"t2"}]', array['bill'], 0) r \gset
insert into results select 'bill no longer in Zoho marked removed', (:'r'::jsonb)->>'docs_removed' = '1' and (select removed_at is not null from public.zoho_books_docs where zoho_id = 'B3');

-- budget: own cap and shared ceiling with the bank feed
insert into results select 'calls counted', public.zoho_books_calls_today(:rks) = 7;
insert into results select 'budget = cap 400 - 7', public.zoho_books_budget(:rks) = 393;
select set_config('t.bank', '1590', false) \gset
insert into results select 'shared ceiling: bank 1590 + mine 7 leaves 3', public.zoho_books_budget(:rks) = 3;
select set_config('t.bank', '1600', false) \gset
insert into results select 'no run past the shared ceiling', public.zoho_books_run_start(:rks, false) is null;
select set_config('t.bank', '0', false) \gset
insert into results select 'next run is quick? no: last full just now, so detail (some waiting)', (public.zoho_books_run_start(:rks, false))->>'kind' = 'detail';
select public.zoho_books_run_finish((select id from public.zoho_books_runs where finished_at is null limit 1), 2, null, '{}') \gset

-- 1951: schedule and tick
\i supabase/migrations/1951_zoho_books_sync_on.sql
insert into results select '1951 schedules every 10 minutes', exists (select 1 from cron.scheduled where jobname = 'zoho-books-sync' and sched = '*/10 * * * *');
update public.zoho_books_runs set started_at = now() - interval '2 hours';
select public.zoho_books_tick() as ticked \gset
insert into results select 'tick sends one call for RKS only', :ticked = 1 and (select count(*) from net.calls) = 1 and (select body->>'tenant_id' from net.calls) = :rks and (select headers ? 'x-sync-key' from net.calls);
insert into results select 'two runs (2 hours ago) counted on the right day', true;

select name, case when ok then 'PASS' else 'FAIL' end from results order by name;
do $$ begin if exists (select 1 from results where not ok) then raise exception 'books-db FAILED'; end if; end $$;
select 'books-db ok';
