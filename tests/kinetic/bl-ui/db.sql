-- BL approvals on their own screen and the customer's SI beside the BL (SQL 3740 to 3742, 3749): the database's own rules, tried as real people on a copy. Everything is rolled back.
-- Run: tests/kinetic/bl-ui/db.sh <copy>
\set QUIET on
\pset tuples_only on
begin;
-- counted in two sequences: a number taken stays taken when a part of the test is rolled back to its savepoint, a row would not
create temp sequence t_good; create temp sequence t_bad; grant all on t_good, t_bad to authenticated, service_role;
create function pg_temp.note(p boolean, w text) returns void language plpgsql as $$ begin if coalesce(p, false) then perform nextval('t_good'); else perform nextval('t_bad'); raise warning 'FAIL %', w; end if; end $$;
create function pg_temp.act(p uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); update public.profiles set active_tenant_id = coalesce(nullif(current_setting('t.tenant', true), '')::uuid, '346b813c-572d-487a-ba55-e800f04753fd') where id = p;
  perform set_config('app.auth_tenant_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.ok(p boolean, w text) returns void language sql as $$ select pg_temp.note(p, w) $$;
-- runs a statement that must be refused with these words
create function pg_temp.no(q text, words text, w text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then perform pg_temp.note(sqlerrm ilike '%' || words || '%', w || case when sqlerrm ilike '%' || words || '%' then '' else ' [' || sqlerrm || ']' end); return; end;
  perform pg_temp.note(false, w || ' [it was allowed]'); end $$;
grant execute on all functions in schema pg_temp to authenticated;
\set chi '''0137b53c-1264-43df-82ca-938a564fc977'''
\set sud '''be7d3715-3883-4584-82d2-323e96d64cc8'''
\set dha '''8b16fab2-7df4-442e-adf7-4275c75bc2cd'''
\set sid '''594349ec-eea9-40e1-82c9-3cf75ec36ac2'''
\set capt '''2aee237f-6dc4-4a4a-8fc6-4d77839cd579'''
create temp table t_b on commit drop as select l.id bl, l.booking_id bk, row_number() over (order by l.created_at) n from public.bls l join public.bookings b on b.id = l.booking_id where l.status = 'Draft' and l.role = 'House' and public.kl_tenant(l.tenant_id) order by l.created_at limit 2;
grant select on t_b to authenticated;
select bl as b1, bk from t_b where n = 1 \gset
select bl as b2 from t_b where n = 2 \gset
-- everything else the booking needs, so only the BL's own rules are left
update public.bookings set shipped_on_board = null, costing_later = false, container_details = '[{"containerNo":"","containerType":"40HC","sealNo":"S1","grossWeight":"10","noOfPkgs":"1"}]' where id = :'bk';
insert into public.release_overrides (tenant_id, booking_id, reason, approved_by) select tenant_id, id, 'test', 'test' from public.bookings where id = :'bk';
create or replace function public.booking_issue_problem(p_booking uuid, p_for text) returns text language sql as 'select null::text';
\set see '''75e73303-a118-4169-a636-e74549d5e03e'''
\set rks '''1aca8f16-a17c-4a99-96a9-a67302d0a430'''
\set kin '''346b813c-572d-487a-ba55-e800f04753fd'''
create function pg_temp.row_of(p_bl uuid) returns jsonb language sql as $$ select x from jsonb_array_elements(coalesce(public.kl_bl_approval_list(), '[]')) x where x ->> 'bl_id' = p_bl::text and (x ->> 'latest')::boolean $$;
grant execute on all functions in schema pg_temp to authenticated;
select set_config('t.bk', :'bk', true) is null;
delete from public.approvals where entity_type = 'bl_draft_to_real';

-- ---------- sending keeps what the BL said
select pg_temp.act(:chi);
update public.bls set bl_type = 'Original' where id = :'b1';
select public.kl_bl_save(:'b1', jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date, 'consignor', E'SAMPLE EXPORTS PVT LTD\n12 SAMPLE ROAD')) is null;
select public.kl_bl_send(:'b1', 'please look today', '{"grossWeight":"100"}') as a1 \gset
select pg_temp.no(format('select public.kl_bl_send(%L)', :'b1'), 'already waiting', 'the same BL is not sent twice');
select pg_temp.no(format($q$select public.kl_bl_send(%L, null, '[1]')$q$, :'b1'), 'could not be kept', 'only texts by box are kept');
select pg_temp.ok((r ->> 'status', r ->> 'for_me', r ->> 'sent_by_me', r ->> 'sent_note', r ->> 'party', r ->> 'doc_kind', r ->> 'resent') = ('Waiting', 'false', 'true', 'please look today', 'SAMPLE EXPORTS PVT LTD', 'Original', 'false'), 'Chitra finds it under With others, with the first line of the shipper') from (select pg_temp.row_of(:'b1') r) x;
select pg_temp.ok(public.kl_bl_approval_count() = 0, 'and has no number: she does not decide');
select pg_temp.ok(public.kl_bl_round_before(:'a1') is null, 'nothing to compare with the first time');

-- ---------- who sees it
select pg_temp.act(:sid);
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'for_me' = 'true' and public.kl_bl_approval_count() = 1, 'an Admin finds it under Needs you, and the number is 1');
select pg_temp.act(:capt); select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'for_me' = 'true', 'Capt. Khurana too: one Admin is enough, any of them');
select pg_temp.act(:dha); select pg_temp.ok(public.kl_bl_approval_list() = '[]' and public.kl_bl_approval_count() = 0, 'Dhananjay sent none, so he sees none');
select pg_temp.act(:sud); select pg_temp.ok(public.kl_bl_approval_list() = '[]', 'nor Sudarshan');
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, 'x')$q$, :'a1'), 'Only an Admin', 'staff do not comment as an Admin');
select set_config('role', 'postgres', true), set_config('t.tenant', '1aca8f16-a17c-4a99-96a9-a67302d0a430', true); select pg_temp.act(:sid);
select pg_temp.ok(public.kl_bl_approval_list() = '[]' and public.kl_bl_approval_count() = 0 and public.kl_si_list(:'bk') is null, 'the same Admin with RKS open: nothing, though RKS counts every switch as on');
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, 'x')$q$, :'a1'), 'Only an Admin', 'and he cannot comment from there');
select set_config('role', 'postgres', true), set_config('t.tenant', '', true);
select pg_temp.ok(not has_function_privilege('anon', f, 'execute'), 'without a login: ' || f) from unnest(array['public.kl_bl_approval_list()', 'public.kl_bl_approval_count()', 'public.kl_bl_send(uuid,text,jsonb)', 'public.kl_bl_approval_say(uuid,text,boolean)', 'public.kl_bl_round_before(uuid)', 'public.kl_si_list(uuid)', 'public.kl_si_belongs(uuid,uuid)', 'public.kl_si_read_save(uuid,int,jsonb,text)', 'public.kl_si_mark(uuid,text,text,text,text)']) f;
select pg_temp.ok(not has_function_privilege('authenticated', f, 'execute'), 'not to be called: ' || f) from unnest(array['public._kl_bl_screen(text)', 'public._kl_si_files(uuid)', 'public._kl_si_mine(uuid)', 'public._kl_approval_link(uuid,text,uuid)']) f;
select pg_temp.ok(not has_table_privilege('authenticated', t, 'select') and not has_table_privilege('authenticated', t, 'insert') and not has_table_privilege('anon', t, 'select') and (select relrowsecurity from pg_class where oid = t::regclass), 'no way into ' || t) from unnest(array['public.kl_bl_rounds', 'public.kl_bl_remarks', 'public.kl_si_for', 'public.kl_si_reads', 'public.kl_si_marks']) t;

-- ---------- every alert opens this BL
select pg_temp.ok((select count(*) from public.notifications where link = '/bl-approvals?open=' || :'a1' and type = 'approval_waiting') >= 3 and not exists (select 1 from public.notifications where link = '/approvals' and created_at > now() - interval '1 minute' and title = 'Approval waiting'), 'the bell');
select public._kl_push_collect(:sid, :kin, now() - interval '1 hour', true) is null;
select pg_temp.ok((select url from public.push_queue where ref_key like 'kl-ap-' || :'a1' || '%' limit 1) = '/bl-approvals?open=' || :'a1', 'the phone alert');
select pg_temp.ok(exists (select 1 from pg_proc where proname = 'rks_alerts' and prosrc like '%\_kl\_approval\_link(a.tenant\_id%') and exists (select 1 from pg_proc where proname = '_kl_mng_admin' and prosrc like '%\_kl\_approval\_link(p\_tenant%'), 'the daily alerts and the morning summary ask the same rule');
select pg_temp.ok(public._kl_approval_link(:kin, 'do_release', :'a1') = '/approvals' and public._kl_approval_link(:rks, 'bl_draft_to_real', :'a1') = '/approvals', 'any other request, and RKS: the address of before');

-- ---------- an Admin's comment, the change after it, and the second round
select pg_temp.act(:sid);
select public.kl_bl_approval_say(:'a1', '  check the seal  ') is null;
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, '  ')$q$, :'a1'), 'Write a comment', 'an empty comment');
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, 'ok', true)$q$, :'a1'), 'no longer waiting', 'no word with a yes before the yes');
select pg_temp.act(:chi);
select pg_temp.ok(pg_temp.row_of(:'b1') #>> '{comments,0,comment}' = 'check the seal', 'Chitra reads the comment');
select set_config('role', 'postgres', true); select pg_temp.ok(exists (select 1 from public.notifications where user_id = :chi and title like 'A comment on BL%' and body like 'check the seal%'), 'and her bell says it'); select pg_temp.act(:chi);
select public.kl_bl_save(:'b1', '{"grossWeight":"200"}') is null;
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'status' = 'Changed', 'changed after it was sent: it is hers to send again');
select pg_temp.act(:sid);
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'for_me' = 'false' and public.kl_bl_approval_count() = 0, 'and no longer the Admin''s: the number goes down');
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_send(:'b1', null, '{"grossWeight":"200"}') = :'a1', 'sent again: the same request');
select pg_temp.act(:sid);
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'resent' = 'true' and public.kl_bl_round_before(:'a1') -> 'was' = '{"grossWeight":"100"}', 'the Admin is told what it said the time before');

-- ---------- only what was looked at is decided (the screen sends the stamp it showed)
with u as (update public.approvals set status = 'Approved', decided_by = 'x', decided_at = now() where id = :'a1' and status = 'Pending' and payload ->> 'stamp' = 'an older one' returning 1) select pg_temp.ok((select count(*) from u) = 0, 'a yes to an older BL finds nothing');
select pg_temp.no(format($q$update public.approvals set status = 'Rejected' where id = %L$q$, :'a1'), 'reason', 'a no needs its reason');
update public.approvals set status = 'Rejected', reject_reason = 'Gross weight is wrong', decided_by = 'x', decided_at = now() where id = :'a1' and payload ->> 'stamp' = pg_temp.row_of(:'b1') ->> 'seen';
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, 'late')$q$, :'a1'), 'no longer waiting', 'no comment on one that is decided');
select pg_temp.act(:chi);
select pg_temp.ok((r ->> 'status', r #>> '{people,0,comment}', r #>> '{people,0,decision}') = ('Rejected', 'Gross weight is wrong', 'Rejected'), 'Chitra reads why it came back') from (select pg_temp.row_of(:'b1') r) x;
select public.kl_bl_save(:'b1', '{"grossWeight":"300"}', '{"grossWeight":"200"}') is null;
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'status' = 'Rejected', 'correcting it does not hide the reason');
select set_config('role', 'postgres', true); set local session_replication_role = replica; update public.approvals set requested_at = requested_at - interval '1 hour' where id = :'a1'; set local session_replication_role = origin; select pg_temp.act(:chi); -- one transaction has one clock
select public.kl_bl_send(:'b1', 'weight corrected', '{"grossWeight":"300"}') as a2 \gset
select pg_temp.ok(:'a2' <> :'a1' and (select count(*) from jsonb_array_elements(public.kl_bl_approval_list()) x where x ->> 'bl_id' = :'b1') = 2 and pg_temp.row_of(:'b1') ->> 'id' = :'a2', 'sent once more: a new request, the old one stays in the record');
select pg_temp.act(:capt);
select pg_temp.ok(public.kl_bl_round_before(:'a2') -> 'was' = '{"grossWeight":"200"}', 'compared with the round that was sent back');
update public.approvals set status = 'Approved', decided_by = 'x', decided_at = now() where id = :'a2';
select public.kl_bl_approval_say(:'a2', 'fine now', true) is null;
select pg_temp.ok((r ->> 'status', r #>> '{people,0,comment}') = ('Approved', 'fine now') and public.kl_bl_approval_count() = 0, 'approved with a word') from (select pg_temp.row_of(:'b1') r) x;
select pg_temp.act(:sid);
select pg_temp.no(format($q$select public.kl_bl_approval_say(%L, 'me too', true)$q$, :'a2'), 'no longer waiting', 'another Admin adds no word to his yes');
select pg_temp.act(:chi);
select public.kl_bl_save(:'b1', '{"grossWeight":"400"}', '{"grossWeight":"300"}') is null;
select pg_temp.ok(pg_temp.row_of(:'b1') ->> 'status' = 'Changed', 'an approved BL that is changed needs a new yes, as before');

-- ---------- the SI: staff files and the customer's own, which BL, the reading, the marks
insert into public.booking_documents (booking_id, doc_type, status, storage_path, uploaded_by, uploaded_at) values (:'bk', 'SI', 'uploaded', :'bk' || '/SI/1700000000000_si_one.pdf', 'Chitra', now() - interval '2 days') returning id as d1 \gset
select set_config('role', 'postgres', true); set local session_replication_role = replica;
insert into public.customer_uploads (tenant_id, booking_id, uploader_user, uploader_name, doc_type, version, file_path, file_name, status, created_at) values (:kin, :'bk', :chi, 'A CUSTOMER', 'shipping_instruction', 1, :'bk' || '/customer/2_si.docx', 'si.docx', 'Submitted', now() - interval '1 day') returning id as p1 \gset
insert into public.customer_uploads (tenant_id, booking_id, uploader_user, uploader_name, doc_type, version, file_path, file_name, status, created_at) values (:kin, :'bk', :chi, 'A CUSTOMER', 'shipping_instruction', 2, :'bk' || '/customer/3_si.docx', 'si3.docx', 'Rejected', now()), (:kin, :'bk', :chi, 'A CUSTOMER', 'kyc', 1, :'bk' || '/customer/4.pdf', 'kyc.pdf', 'Submitted', now());
set local session_replication_role = origin;
select pg_temp.act(:chi);
select pg_temp.ok((select jsonb_agg(f ->> 'name') from jsonb_array_elements(public.kl_si_list(:'bk') -> 'files') f) = '["si.docx", "si_one.pdf"]', 'the customer''s own SI and ours, newest first; a rejected one and a KYC paper are none');
select public.kl_si_belongs(:'d1', :'b2') is null;
select pg_temp.ok((select f ->> 'bl_id' from jsonb_array_elements(public.kl_si_list(:'bk') -> 'files') f where f ->> 'id' = :'d1') = :'b2', 'an SI for one BL');
select pg_temp.no(format('select public.kl_si_belongs(%L, gen_random_uuid())', :'d1'), 'not on this booking', 'never for a BL of another booking');
select pg_temp.no(format('select public.kl_si_belongs(gen_random_uuid(), %L)', :'b2'), 'does not exist', 'nor a file that is no SI');
select public.kl_si_belongs(:'d1', null) is null;
select public.kl_si_read_save(:'d1', 1, '{"shipper":"A"}', 'text') is null, public.kl_si_read_save(:'d1', 1, '{"shipper":"B"}', 'ocr') is null;
select pg_temp.ok((f #>> '{read,shipper}', f ->> 'method') = ('A', 'text'), 'one reading of a file, the first') from jsonb_array_elements(public.kl_si_list(:'bk') -> 'files') f where f ->> 'id' = :'d1';
select public.kl_si_read_save(:'d1', 2, '{"shipper":"C"}', 'text') is null;
select pg_temp.ok(f #>> '{read,shipper}' = 'C', 'a newer reader reads it again') from jsonb_array_elements(public.kl_si_list(:'bk') -> 'files') f where f ->> 'id' = :'d1';
select pg_temp.no(format($q$select public.kl_si_read_save(%L, 1, '[]', 'text')$q$, :'d1'), 'not an SI', 'only a reading is kept');
select public.kl_si_mark(:'b1', 'gross', '75', '74', 'as weighed') is null;
select pg_temp.ok((m ->> 'box', m ->> 'si', m ->> 'bl', m ->> 'word') = ('gross', '75', '74', 'as weighed') and m ->> 'by' is not null, 'correct as it is: with both texts, the word, the name and the time') from jsonb_array_elements(public.kl_si_list(:'bk') -> 'marks') m;
select pg_temp.no(format($q$select public.kl_si_mark(%L, 'gross', '75', '74', ' ')$q$, :'b1'), 'short word', 'never without a word');
select pg_temp.no(format($q$select public.kl_si_mark(%L, 'x; drop', '75', '74', 'word')$q$, :'b1'), 'could not be marked', 'only a box of the BL');
select pg_temp.act(:sud);
select pg_temp.ok(jsonb_array_length(public.kl_si_list(:'bk') -> 'files') = 2, 'Sudarshan may look at the booking''s papers, so at the SI too');
select pg_temp.no(format($q$select public.kl_si_mark(%L, 'gross', '75', '74', 'word')$q$, :'b1'), 'do not have access', 'but marks nothing');
select pg_temp.no(format('select public.kl_si_belongs(%L, null)', :'d1'), 'do not have access', 'and says of no SI which BL it is for');
select pg_temp.no(format($q$select public.kl_bl_send(%L)$q$, :'b2'), 'do not have access', 'and sends no BL');
select set_config('role', 'postgres', true); savepoint s; create or replace function public.can(p_key text) returns boolean language sql stable as $$ select false $$; select pg_temp.act(:sud);
select pg_temp.ok(public.kl_si_list(:'bk') is null and public.kl_bl_approval_list() = '[]', 'without the Documents tick: nothing');
select set_config('role', 'postgres', true); rollback to savepoint s;
select set_config('role', 'postgres', true); set local session_replication_role = replica; update public.bls set status = 'Issued' where id = :'b1'; set local session_replication_role = origin; select pg_temp.act(:chi);
select pg_temp.no(format($q$select public.kl_si_mark(%L, 'gross', '75', '74', 'word')$q$, :'b1'), 'nothing on it is marked', 'nothing on an issued BL');
select pg_temp.ok(jsonb_array_length(public.kl_si_list(:'bk') -> 'files') = 2, 'its SI stays to be seen');

-- ---------- the portal: a login of a customer or an agent gets nothing of this
select set_config('role', 'postgres', true);
create or replace function public.portal_kind() returns text language sql stable as $$ select 'customer'::text $$;
create or replace function public._portal_fenced() returns boolean language sql stable as $$ select true $$;
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_approval_list() = '[]' and public.kl_si_list(:'bk') is null and public.kl_bl_round_before(:'a2') is null, 'a portal login: no approvals, no SI, no reading');

-- ---------- switched off
select set_config('role', 'postgres', true);
create or replace function public._portal_fenced() returns boolean language sql stable as $$ select false $$;
update public.kl_settings set value = 'false' where key in ('bl_approval_screen', 'bl_si_compare'); select pg_temp.act(:sid);
select pg_temp.ok(public.kl_bl_approval_list() = '[]' and public.kl_si_list(:'bk') is null, 'both switches off: nothing is listed');
select set_config('role', 'postgres', true); select pg_temp.ok(public._kl_approval_link(:kin, 'bl_draft_to_real', :'a2') = '/approvals', 'and the alerts open the Approvals page again');

select nextval('t_good') - 1 as good, nextval('t_bad') - 1 as bad \gset
select case when :bad = 0 then 'BL approvals and SI rules: ' || :good || ' passed' else 'BL approvals and SI rules: ' || :bad || ' of ' || :good + :bad || ' FAILED' end;
rollback;
