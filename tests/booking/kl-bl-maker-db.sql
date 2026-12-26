-- The Kinetic BL maker's rules, tried as real people on a copy of the database. Everything is rolled back.
-- Run: psql -h /var/run/postgresql -d <copy with 3500-3503> -v ON_ERROR_STOP=1 -f tests/booking/kl-bl-maker-db.sql   (prints "BL maker rules: n passed")
\set QUIET on
\pset tuples_only on
begin;
create temp table t_res (n serial, ok boolean, what text) on commit drop; grant all on t_res, t_res_n_seq to authenticated;
create function pg_temp.act(p uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); update public.profiles set active_tenant_id = coalesce(nullif(current_setting('t.tenant', true), '')::uuid, '346b813c-572d-487a-ba55-e800f04753fd') where id = p;
  perform set_config('app.auth_tenant_c', '', true), set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true), set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.ok(p boolean, w text) returns void language sql as $$ insert into t_res (ok, what) values (coalesce(p, false), w) $$;
-- runs a statement that must be refused with these words
create function pg_temp.no(q text, words text, w text) returns void language plpgsql as $$ begin
  begin execute q; exception when others then insert into t_res (ok, what) values (sqlerrm ilike '%' || words || '%', w || case when sqlerrm ilike '%' || words || '%' then '' else ' [' || sqlerrm || ']' end); return; end;
  insert into t_res (ok, what) values (false, w || ' [it was allowed]'); end $$;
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

-- typing
select pg_temp.act(:chi);
select pg_temp.ok((public.kl_bl_save(:'b1', '{"consignee":"TO ORDER","boxes":[{"no":"A","sizeType":"40HC","seal":"1","gross":"10.000","pkgs":"2"}]}') -> 'fields' -> 'bl_edits' ->> 'consignee') = 'TO ORDER', 'Chitra types on a BL and it is kept');
select pg_temp.act(:dha);
select pg_temp.ok((public.kl_bl_save(:'b1', '{"consignor":"X"}') ->> 'conflicts') = '[]', 'another person types in another box: both are kept');
select pg_temp.ok((public.kl_bl_save(:'b1', '{"consignee":"SOMEONE ELSE"}', '{}') -> 'conflicts' -> 0 ->> 'by') = 'Chitra Lad', 'the same box changed by somebody else is handed back with the name');
select pg_temp.ok((select current_fields -> 'bl_edits' ->> 'consignee' from public.bls where id = :'b1') = 'TO ORDER', 'and it is not written over');
select pg_temp.ok((public.kl_bl_save(:'b1', '{"consignee":null}', '{"consignee":"TO ORDER"}') -> 'fields' -> 'bl_edits' ? 'consignee') = false, 'Use booking takes the typed text away');
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', :'b1', '{"status":"Issued"}'), 'cannot be typed', 'only the boxes of the BL can be sent');
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', :'b1', '{"shippedOnBoard":"2026-02-31"}'), 'out of range', 'a date that does not exist is refused');
select pg_temp.act(:sud);
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', :'b1', '{"consignor":"Y"}'), 'do not have access', 'Sudarshan reads BLs but does not type on them');
select pg_temp.no(format('select public.kl_bl_send_for_approval(%L)', :'b1'), 'do not have access', 'and does not send one for approval');
select pg_temp.ok(jsonb_array_length(public.kl_bl_checks(:'bk') -> 'bls') >= 2, 'he sees what is left on each BL');
select set_config('role', 'postgres', true), set_config('t.tenant', '1aca8f16-a17c-4a99-96a9-a67302d0a430', true);
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', :'b1', '{"consignor":"Y"}'), 'does not exist', 'from RKS a Kinetic BL cannot be typed on');
select pg_temp.ok(jsonb_array_length(public.kl_bl_checks(:'bk') -> 'bls') = 0, 'nor read');
select set_config('role', 'postgres', true), set_config('t.tenant', '', true);

-- on board date and approval
select pg_temp.act(:chi);
update public.bls set bl_type = 'Original' where id = :'b1';
select pg_temp.no(format('update public.bls set status = ''Issued'', issued_at = now() where id = %L', :'b1'), 'Only a Draft BL goes out without it', 'no on board date: refused');
select pg_temp.no(format('select public.kl_bl_send_for_approval(%L)', :'b1'), 'shipped on board', 'and not sent for approval either');
select public.kl_bl_save(:'b1', jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date + 1)) is null;
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b1'), 'still to come', 'a date still to come: refused');
select public.kl_bl_save(:'b1', jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date), jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date + 1)) is null;
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b1'), 'Admin approves it before', 'staff cannot issue without an Admin''s approval');
select pg_temp.ok(public.kl_bl_send_for_approval(:'b1') is not null, 'Chitra sends it for approval');
select pg_temp.no(format('select public.kl_bl_send_for_approval(%L)', :'b1'), 'already waiting', 'once is enough');
select pg_temp.ok((select x -> 'sign' ->> 'state' from jsonb_array_elements(public.kl_bl_checks(:'bk') -> 'bls') x where x ->> 'bl_id' = :'b1') = 'waiting', 'the BL says it is waiting');
do $$ begin update public.approvals set status = 'Approved' where entity_type = 'bl_draft_to_real' and status = 'Pending'; exception when others then null; end $$;
select pg_temp.ok((select x -> 'sign' ->> 'state' from jsonb_array_elements(public.kl_bl_checks(:'bk') -> 'bls') x where x ->> 'bl_id' = :'b1') = 'waiting', 'she cannot approve it herself');
select public.kl_bl_save(:'b1', '{"netWeight":"5"}') is null;
select pg_temp.act(:capt);
select pg_temp.no(format('update public.approvals set status = ''Approved'' where entity_type = ''bl_draft_to_real'' and entity_id = %L', :'b1'), 'changed after it was sent', 'changed after sending: the approval is refused');
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_send_for_approval(:'b1') is not null, 'sent again');
select pg_temp.act(:capt);
update public.approvals set status = 'Approved' where entity_type = 'bl_draft_to_real' and entity_id = :'b1' and status = 'Pending';
select pg_temp.act(:chi);
select pg_temp.ok((select x -> 'sign' ->> 'state' from jsonb_array_elements(public.kl_bl_checks(:'bk') -> 'bls') x where x ->> 'bl_id' = :'b1') = 'approved', 'an Admin approved it');
select public.kl_bl_save(:'b1', '{"netWeight":"6"}', '{"netWeight":"5"}') is null;
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b1'), 'Send it again', 'changed after the approval: refused');
select public.kl_bl_save(:'b1', '{"netWeight":"5"}', '{"netWeight":"6"}') is null;
select set_config('role', 'postgres', true);
create temp table t_was on commit drop as select cargo_description c, pod_agent_id a from public.bookings where id = :'bk';
select public.kl_bl_checks(:'bk') ->> 'booking_stamp' st1 \gset
update public.bookings set cargo_description = 'OTHER GOODS' where id = :'bk';
select pg_temp.act(:chi);
select pg_temp.ok(public.kl_bl_checks(:'bk') ->> 'booking_stamp' <> :'st1', 'the booking changed: an open screen can tell');
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b1'), 'Send it again', 'the goods changed on the booking after the approval: refused');
select set_config('role', 'postgres', true);
update public.bookings set cargo_description = (select c from t_was), pod_agent_id = (select id from public.agents g where g.tenant_id = bookings.tenant_id and g.id is distinct from bookings.pod_agent_id limit 1) where id = :'bk';
select pg_temp.act(:chi);
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b1'), 'Send it again', 'another delivery agent after the approval: refused');
select set_config('role', 'postgres', true);
update public.bookings set pod_agent_id = (select a from t_was) where id = :'bk';
select pg_temp.act(:chi);
update public.bls set status = 'Issued', issued_at = now() where id = :'b1';
select pg_temp.ok((select status from public.bls where id = :'b1') = 'Issued', 'put back as it was approved: Chitra issues it');

-- locked
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', :'b1', '{"consignor":"Z"}'), 'no longer changes', 'an issued BL cannot be typed on');
select pg_temp.no(format('update public.bls set current_fields = ''{}'' where id = %L', :'b1'), 'no longer changes', 'not by another door either');
select pg_temp.no(format('update public.bls set bl_type = ''Surrender'' where id = %L', :'b1'), 'no longer changes', 'nor its type');
select pg_temp.no(format('update public.bls set status = ''Draft'' where id = %L', :'b1'), 'does not go back', 'nor back to a draft');
select pg_temp.no(format('delete from public.bls where id = %L', :'b1'), 'it is kept', 'nor deleted');
select pg_temp.no(format('insert into public.bl_containers (bl_id, booking_id, role, container_no) values (%L, %L, ''House'', ''X'')', :'b1', :'bk'), 'no longer change', 'nor its containers');
select pg_temp.no(format('update public.bls set bl_number = ''KLXXXYYY000001'' where id = %L', :'b1'), 'never changes', 'nor its number');
select pg_temp.no(format('update public.bls set bl_number = ''KLXXXYYY000001'' where id = %L', :'b2'), 'never changes', 'a draft keeps its number too');
select pg_temp.no(format('update public.bls set issued_at = now() - interval ''9 days'' where id = %L', :'b1'), 'no longer changes', 'nor its date of issue');
update public.bls set print_mode = 'Scan' where id = :'b1';
select pg_temp.ok((select print_mode from public.bls where id = :'b1') = 'Scan', 'the scan copy can still be printed');

savepoint c;
update public.bls set status = 'Cancelled' where id = :'b1';
select pg_temp.no(format('update public.bls set status = ''Draft'' where id = %L', :'b1'), 'does not go back', 'cancelled after issue: not a way back to a draft');
select pg_temp.no(format('update public.bls set current_fields = ''{}'' where id = %L', :'b1'), 'no longer changes', 'nor to change its text');
select pg_temp.no(format('delete from public.bls where id = %L', :'b1'), 'it is kept', 'nor to delete it');
update public.bls set status = 'Issued' where id = :'b1';

-- MTO
select set_config('role', 'postgres', true);
update public.company_settings set mto_valid_till = (now() at time zone 'Asia/Kolkata')::date - 1 where public.kl_tenant(tenant_id);
select pg_temp.act(:sid);
update public.bls set bl_type = 'Seaway' where id = :'b2';
select public.kl_bl_save(:'b2', jsonb_build_object('shippedOnBoard', (now() at time zone 'Asia/Kolkata')::date)) is null;
select pg_temp.no(format('update public.bls set status = ''Issued'' where id = %L', :'b2'), 'MTO certificate expired', 'after the MTO date no BL is issued, not even by an Admin');
select pg_temp.act(:chi);
select pg_temp.no(format('select public.kl_bl_pass_mto(%L, ''new one is on its way'')', :'b2'), 'Only an Admin', 'staff cannot pass it');
select pg_temp.act(:sid);
select pg_temp.no(format('select public.kl_bl_pass_mto(%L, '' '')', :'b2'), 'reason', 'an Admin needs a reason');
select public.kl_bl_pass_mto(:'b2', 'renewal paid, paper awaited') is null;
update public.bls set status = 'Issued', issued_at = now() where id = :'b2';
select pg_temp.ok((select status from public.bls where id = :'b2') = 'Issued', 'passed with a reason: the Admin issues it, and that is the approval');
select set_config('role', 'postgres', true);
select pg_temp.ok(exists (select 1 from public.kl_bl_signoffs where bl_id = :'b2' and approved_by = :sid), 'the approval is on record');

-- reminders
delete from public.kl_mto_reminders;
update public.company_settings set mto_valid_till = (now() at time zone 'Asia/Kolkata')::date + 90, mto_insurance_till = null where public.kl_tenant(tenant_id);
select pg_temp.ok(public.kl_mto_remind() = 2, '90 days before, and one for the date that is not saved');
select pg_temp.ok(public.kl_mto_remind() = 0, 'not twice');
update public.company_settings set mto_valid_till = (now() at time zone 'Asia/Kolkata')::date + 30 where public.kl_tenant(tenant_id); delete from public.kl_mto_reminders where key like '%:30';
select pg_temp.ok(public.kl_mto_remind() = 1, '30 days before');
select pg_temp.ok(not exists (select 1 from public.notifications n where n.type = 'mto_validity' and not exists (select 1 from public.memberships m where m.user_id = n.user_id and m.tenant_id = n.tenant_id and m.role = 'admin')), 'only Admins are told');
select pg_temp.ok(not exists (select 1 from public.notifications n where n.type = 'mto_validity' and not public.kl_tenant(n.tenant_id)), 'and only for Kinetic');

-- the backside: one page only (3636). Nobody puts another file in its place, not an Admin and not a table owner; a new BL cannot name one either
select set_config('role', 'postgres', true);
do $$ begin update public.company_settings set kl_bl_backside_path = 'x', kl_bl_backside_sha256 = null where public.kl_tenant(tenant_id); insert into t_res (ok, what) values (false, 'a backside without its fingerprint [it was allowed]'); exception when check_violation or restrict_violation then insert into t_res (ok, what) values (true, 'a backside without its fingerprint is refused'); end $$;
do $$ begin update public.company_settings set kl_bl_backside_path = 'x', kl_bl_backside_sha256 = repeat('a', 64) where public.kl_tenant(tenant_id); insert into t_res (ok, what) values (false, 'another backside [it was allowed]'); exception when restrict_violation then insert into t_res (ok, what) values (true, 'another backside is refused in the database itself'); end $$;
do $$ begin insert into public.document_versions (tenant_id, booking_id, doc_type, version, snapshot) select tenant_id, id, 'BL', 999, '{"backside": {"path": "x", "sha256": "y"}}' from public.bookings where public.kl_tenant(tenant_id) limit 1; insert into t_res (ok, what) values (false, 'a BL with another backside [it was allowed]'); exception when restrict_violation then insert into t_res (ok, what) values (true, 'a BL that names another backside is refused'); end $$;
select pg_temp.act(:sid);
do $$ begin update public.company_settings set kl_bl_backside_path = 'x', kl_bl_backside_sha256 = repeat('a', 64) where public.kl_tenant(tenant_id); insert into t_res (ok, what) values (false, 'an Admin replaced the backside [it was allowed]'); exception when restrict_violation then insert into t_res (ok, what) values (true, 'an Admin cannot replace the backside'); end $$;
select pg_temp.act(:chi);
update public.company_settings set kl_bl_backside_path = 'x', kl_bl_backside_sha256 = repeat('a', 64) where public.kl_tenant(tenant_id);
select pg_temp.ok((select kl_bl_backside_path is null from public.company_settings where public.kl_tenant(tenant_id)), 'staff cannot replace the backside');
select set_config('role', 'postgres', true);

-- other companies are not touched by the new rules
select pg_temp.ok(public._kl_mto_problem('1aca8f16-a17c-4a99-96a9-a67302d0a430') is null, 'RKS has no MTO stop');

select 'FAIL ' || what from t_res where not ok;
select case when bool_and(ok) then 'BL maker rules: ' || count(*) || ' passed' else 'BL maker rules: ' || count(*) filter (where not ok) || ' of ' || count(*) || ' FAILED' end from t_res;
rollback;
