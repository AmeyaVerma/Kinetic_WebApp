-- Our signature on an approved House BL (SQL 3720, 3721): the database's own rules, tried as real people on a copy. Everything is rolled back.
-- Run: psql -h /var/run/postgresql -d <copy with 3720, 3721> -v ON_ERROR_STOP=1 -f tests/kinetic/bl-auto-sign/db.sql   (prints "BL signature rules: n passed")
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
\set today '(now() at time zone ''Asia/Kolkata'')::date'
create function pg_temp.st(p_bk uuid, p_bl uuid) returns jsonb language sql as $$ select x from jsonb_array_elements(public.kl_bl_signatures(p_bk) -> 'bls') x where x ->> 'bl_id' = p_bl::text $$;
create function pg_temp.svc() returns void language sql as $$ select set_config('role', 'postgres', true), set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('app.auth_tenant_c', '', true), set_config('role', 'service_role', true) $$;
-- what the server writes once it has signed (the file itself is api.mjs)
create function pg_temp.file(p_bl uuid, p_scan boolean, p_n int default 1) returns jsonb language sql as $$ select jsonb_strip_nulls(jsonb_build_object('path', '346b813c-572d-487a-ba55-e800f04753fd/' || p_bl || '/f' || p_n || '.pdf', 'sha256', repeat('a', 64), 'plain', repeat('b', 64), 'front_sheets', 1,
  'scan_path', case when p_scan then '346b813c-572d-487a-ba55-e800f04753fd/' || p_bl || '/f' || p_n || '_scan.pdf' end, 'scan_sha256', case when p_scan then repeat('c', 64) end, 'scan_plain', case when p_scan then repeat('d', 64) end)) $$;
grant execute on all functions in schema pg_temp to authenticated, service_role; grant select on t_b to service_role;

-- Chitra makes an Original, an Admin approves it
select pg_temp.act(:chi);
update public.bls set bl_type = 'Original' where id = :'b1';
select public.kl_bl_save(:'b1', jsonb_build_object('shippedOnBoard', :today)) is null;
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'none', 'not approved: no signature');
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b1'), 'Only an Admin', 'Chitra cannot ask for our signature');
select pg_temp.act(:sid);
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b1'), 'not approved', 'nor an Admin before it is approved');
select pg_temp.act(:chi);
select public.kl_bl_send_for_approval(:'b1') is null;
select pg_temp.act(:capt);
update public.approvals set status = 'Approved' where entity_type = 'bl_draft_to_real' and entity_id = :'b1' and status = 'Pending';
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'missing' and (pg_temp.st(:'bk', :'b1') ->> 'can_put')::boolean, 'approved: our signature is said to be missing until it is on');
select public.kl_bl_sign_start(:'b1') ->> 'signoff' as s1 \gset
select pg_temp.ok((public.kl_bl_sign_check(:'b1', :'s1') ->> 'type') = 'Original', 'Capt. Khurana may put it on, on his own approval');
select pg_temp.no(format('select public.kl_bl_sign_check(%L, %L)', :'b2', :'s1'), '', 'not on another BL');
select pg_temp.no(format('select public.kl_bl_sign_check(%L, gen_random_uuid())', :'b1'), 'not approved by you', 'not with a made-up approval');
select pg_temp.act(:sid);
select pg_temp.no(format('select public.kl_bl_sign_check(%L, %L)', :'b1', :'s1'), 'not approved by you', 'not another Admin on his approval');
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_sign_check(%L, %L)', :'b1', :'s1'), 'Only an Admin', 'not Chitra on his approval');
select pg_temp.ok(not (pg_temp.st(:'bk', :'b1') ->> 'can_put')::boolean, 'and she has no button');
select pg_temp.no('select * from public.kl_bl_signoffs', 'permission denied', 'nobody reads the approvals'' own table');
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, auth.uid(), ''{}'')', :'b1', :'s1'), 'permission denied', 'the server''s step is not for a session');
select pg_temp.no(format('select * from public._kl_bl_sign_facts(%L)', :'b1'), 'permission denied', 'nor the facts behind it');
select pg_temp.act(:capt);
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, auth.uid(), ''{}'')', :'b1', :'s1'), 'permission denied', 'not for an Admin''s either');
select pg_temp.no('select * from public.kl_bl_signoffs', 'permission denied', 'an Admin does not read that table either');
-- the server
select pg_temp.svc();
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :chi, pg_temp.file(:'b1', true)), 'Only an Admin', 'the server refuses it for Chitra');
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :sid, pg_temp.file(:'b1', true)), 'was not put on', 'and for another Admin on this approval');
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :capt, pg_temp.file(:'b1', false)), 'not complete', 'an Original needs its scan copy too');
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :capt, pg_temp.file(:'b2', true)), 'not complete', 'the file lies in this BL''s own folder');
-- changed while it was being signed
savepoint mid;
select set_config('role', 'postgres', true); update public.bookings set cargo_description = 'OTHER GOODS' where id = :'bk';
select pg_temp.svc();
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :capt, pg_temp.file(:'b1', true)), 'was not put on', 'changed while it was being signed: not kept');
rollback to savepoint mid;
-- no line in the audit trail, no signed file
savepoint aud;
select set_config('role', 'postgres', true); create function pg_temp.bad() returns trigger language plpgsql as $$ begin if new.action = 'BL_SIGNED' then raise exception 'audit is down'; end if; return new; end $$; create trigger t_bad before insert on public.audit_log for each row execute function pg_temp.bad();
select pg_temp.svc();
select pg_temp.no(format('select public._kl_bl_sign_keep(%L, %L, %L, %L)', :'b1', :'s1', :capt, pg_temp.file(:'b1', true)), 'audit is down', 'no line in the audit trail: refused');
select set_config('role', 'postgres', true);
select pg_temp.ok((select signed_at is null and signed_path is null from public.kl_bl_signoffs where id = :'s1'), 'and nothing counts as signed');
rollback to savepoint aud;
select pg_temp.svc();
select pg_temp.ok(public._kl_bl_sign_keep(:'b1', :'s1', :capt, pg_temp.file(:'b1', true)) = 'kept', 'signed');
select pg_temp.ok(public._kl_bl_sign_keep(:'b1', :'s1', :capt, pg_temp.file(:'b1', true, 2)) = 'on', 'a second time changes nothing');
select set_config('role', 'postgres', true);
select pg_temp.ok((select count(*) = 1 and bool_and(actor_id = :capt and new_data ->> 'how' = 'by approval' and new_data ->> 'bl_type' = 'Original' and new_data ->> 'signed_by' is not null and new_data ->> 'bl_number' is not null) from public.audit_log where action = 'BL_SIGNED' and new_data ->> 'bl_id' = :'b1'), 'one line: who, BL number, type, by approval');
select pg_temp.ok((select signed_sha256 = repeat('a', 64) and plain_sha256 = repeat('b', 64) and scan_signed_sha256 = repeat('c', 64) and signed_path like '%/f1.pdf' from public.kl_bl_signoffs where id = :'s1'), 'the fingerprints are kept with the approval');
-- before the issue
select pg_temp.act(:chi);
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'on', 'she sees that it is signed');
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'once the BL is issued', 'but does not get it before the issue');
select pg_temp.act(:sid);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'once the BL is issued', 'nor does an Admin');
select pg_temp.ok(public.kl_bl_sign_start(:'b1') ->> 'state' = 'on', 'a second Admin has nothing to do');
-- changed after the approval, and put back
select pg_temp.act(:chi);
select public.kl_bl_save(:'b1', '{"netWeight":"6"}') is null;
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'none', 'changed after the approval: the old signed file does not count');
select pg_temp.act(:capt);
select pg_temp.no(format('select public.kl_bl_sign_check(%L, %L)', :'b1', :'s1'), 'not approved by you', 'and the old approval signs nothing more');
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b1'), 'not approved', 'a new approval is needed');
update public.bls set status = 'Issued', issued_at = now() where id = :'b1'; -- issuing it is the new approval
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'missing', 'issued by an Admin: approved anew, and not signed yet');
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'no signed copy', 'the file of the first approval is not given for it');
-- another Admin presses the button: his approval of the same BL
select pg_temp.act(:see);
select public.kl_bl_sign_start(:'b1') ->> 'signoff' as s2 \gset
select pg_temp.svc();
select pg_temp.ok(public._kl_bl_sign_keep(:'b1', :'s2', :see, pg_temp.file(:'b1', true, 3)) = 'kept', 'Seema puts it on with the button');
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_signed_take(:'b1') ->> 'path' like '%/f3.pdf', 'issued: Chitra gets the signed copy');
select pg_temp.ok(public.kl_bl_signed_take(:'b1', true) ->> 'path' like '%/f3_scan.pdf', 'and the scan copy');
select pg_temp.act(:dha);
select set_config('role', 'postgres', true);
select pg_temp.ok((select count(*) = 2 and bool_and(actor_id = :chi) from public.audit_log where action = 'DOCUMENT_DOWNLOADED' and new_data ->> 'bl_id' = :'b1'), 'each time is logged');
-- a later change on the booking does not touch a BL that is out
savepoint moved;
update public.bookings set cargo_description = 'CHANGED LATER' where id = :'bk';
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_signed_take(:'b1') ->> 'path' like '%/f3.pdf', 'the booking moves on: the issued BL is still the issued BL');
rollback to savepoint moved;
savepoint amended;
select set_config('role', 'postgres', true);
insert into public.bl_amendments (tenant_id, bl_id, booking_id, status, reason, changes) select tenant_id, id, booking_id, 'Pending', 'freight terms', '{"freight_terms":{"to":"Collect"}}' from public.bls where id = :'b1';
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_signed_take(:'b1') is not null, 'an amendment that is only asked for changes nothing yet');
select set_config('role', 'postgres', true); update public.bl_amendments set status = 'Reissued' where bl_id = :'b1';
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'no signed copy', 'amended: the old signed file is not the current copy');
select pg_temp.act(:capt);
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b1'), 'was amended', 'and the amended copy is signed with the PIN');
rollback to savepoint amended;
savepoint unpaid;
select set_config('role', 'postgres', true); delete from public.release_overrides where booking_id = :'bk';
create or replace function public._kl_release_text(p_booking uuid, p_door text) returns text language sql as 'select ''Payment is pending on KL-1.''::text';
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'Payment is pending', 'not paid: the file waits');
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'hold' like 'Payment is pending%', 'and the BL says why');
rollback to savepoint unpaid;
savepoint gone;
select set_config('role', 'postgres', true); update public.bls set status = 'Cancelled' where id = :'b1';
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'no signed copy', 'a cancelled BL gives nothing');
rollback to savepoint gone;
-- cancelled, changed, and issued again by an Admin: a new approval, and the signed file of the first is not given for it
savepoint again;
select pg_temp.act(:sid);
update public.bls set status = 'Cancelled' where id = :'b1';
select set_config('role', 'postgres', true); update public.bookings set cargo_description = 'OTHER GOODS' where id = :'bk';
select pg_temp.act(:sid);
update public.bls set status = 'Issued' where id = :'b1';
select pg_temp.ok(pg_temp.st(:'bk', :'b1') ->> 'state' = 'missing', 'cancelled, changed and issued again: approved anew, and not signed yet');
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'no signed copy', 'the signed file of before is not given for it');
rollback to savepoint again;
savepoint same_again;
select pg_temp.act(:sid);
update public.bls set status = 'Cancelled' where id = :'b1';
update public.bls set status = 'Issued' where id = :'b1';
select pg_temp.ok(public.kl_bl_signed_take(:'b1') ->> 'path' like '%/f3.pdf', 'issued again unchanged: the same signed file');
rollback to savepoint same_again;
-- what is printed from outside the booking is part of what was approved
select set_config('role', 'none', true), set_config('request.jwt.claims', '', true);
create function pg_temp.moves(p_bk uuid, q text, w text) returns void language plpgsql as $$ declare a text := public._kl_bl_stamp(p_bk, 'Original', '{}'); c text; begin
  begin execute q; c := public._kl_bl_stamp(p_bk, 'Original', '{}'); raise exception 'back'; exception when others then if sqlerrm <> 'back' then c := a; w := w || ' [' || sqlerrm || ']'; end if; end;
  perform pg_temp.note(c <> a, w); end $$;
savepoint printed;
update public.bookings set container_nos = array[(select container_no from public.containers where tenant_id = bookings.tenant_id limit 1)], vessel_legs = jsonb_build_array(jsonb_build_object('portId', (select id from public.sea_ports order by id limit 1))) where id = :'bk';
select pg_temp.moves(:'bk', format('update public.containers set container_type = ''XX'' where container_no = (select container_nos[1] from public.bookings where id = %L)', :'bk'), 'a container''s type in the fleet: approved again');
select pg_temp.moves(:'bk', format('update public.bookings set seal_no = ''NEW1'' where id = %L', :'bk'), 'the seal of the booking: approved again');
select pg_temp.moves(:'bk', 'update public.sea_ports set name = ''OTHER'' where id = (select id from public.sea_ports order by id limit 1)', 'the port of transhipment: approved again');
select pg_temp.moves(:'bk', format('update public.company_settings set mto_registration = ''OTHER'' where tenant_id = (select tenant_id from public.bookings where id = %L)', :'bk'), 'the company''s own lines: approved again');
select pg_temp.ok(public._kl_bl_stamp(:'bk', 'Original', '{}') = public._kl_bl_stamp(:'bk', 'Original', '{}'), 'nothing changed: the same stamp');
rollback to savepoint printed;
-- other companies and other people
select set_config('role', 'postgres', true), set_config('t.tenant', :rks, true);
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), '', 'from RKS a Kinetic BL is not there');
select pg_temp.act(:sid);
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b1'), 'does not exist', 'nor for an Admin of RKS');
select pg_temp.no(format('select public.kl_bl_sign_check(%L, %L)', :'b1', :'s2'), '', 'nor to sign');
select pg_temp.ok(public.kl_bl_signatures(:'bk') = '{"on":false,"bls":[]}', 'and at RKS this is off');
select set_config('role', 'postgres', true), set_config('t.tenant', '', true);
-- the bucket
insert into storage.objects (bucket_id, name) values ('bl-signed', '346b813c-572d-487a-ba55-e800f04753fd/x/f.pdf'); grant usage on schema storage to authenticated; grant select, insert, update, delete on storage.objects to authenticated;
select pg_temp.act(:capt);
select pg_temp.ok((select count(*) from storage.objects where bucket_id = 'bl-signed') = 0, 'an Admin''s session does not see the bucket');
select pg_temp.no($q$insert into storage.objects (bucket_id, name) values ('bl-signed', 'x/y.pdf')$q$, 'row-level security', 'nor puts a file in it');
-- switched off
select set_config('role', 'postgres', true); update public.kl_settings set value = 'false' where key = 'bl_auto_sign';
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_signed_take(%L)', :'b1'), 'no signed copy', 'switched off: nothing is given');
select pg_temp.act(:sid);
select pg_temp.ok(public.kl_bl_sign_start(:'b1') ->> 'state' = 'off', 'and nothing is signed');
select set_config('role', 'postgres', true); update public.bls set bl_type = 'Seaway' where id = :'b2';
select pg_temp.act(:sid);
select public.kl_bl_save(:'b2', jsonb_build_object('shippedOnBoard', :today)) is null;
update public.bls set status = 'Issued', issued_at = now() where id = :'b2';
select set_config('role', 'postgres', true); update public.kl_settings set value = 'true' where key = 'bl_auto_sign';
select pg_temp.act(:sid);
select pg_temp.ok(pg_temp.st(:'bk', :'b2') ->> 'state' = 'old', 'a BL issued before this went by itself stays as it is');
select pg_temp.no(format('select public.kl_bl_sign_start(%L)', :'b2'), 'Use More, Signing', 'with the PIN');
select set_config('role', 'postgres', true);
select pg_temp.ok(not exists (select 1 from information_schema.role_table_grants where table_name = 'kl_bl_signoffs' and grantee in ('anon', 'authenticated', 'PUBLIC')) and not exists (select 1 from pg_policies where tablename = 'kl_bl_signoffs'), 'the approvals'' table has no way in for a session');

-- a sequence starts at 1 before it is used, so one is taken from each first
select nextval('t_good') - 1 as good, nextval('t_bad') - 1 as bad \gset
select case when :bad = 0 then 'BL signature rules: ' || :good || ' passed' else 'BL signature rules: ' || :bad || ' of ' || :good + :bad || ' FAILED' end;
rollback;
