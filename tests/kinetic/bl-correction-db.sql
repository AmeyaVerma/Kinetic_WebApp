-- 4074: a finalised Kinetic House BL changes only by a correction (Admin's yes, USD 250); cancel, take back a release, SOB = ETD, no second BL on the same containers. LOCAL copy. Rolls back.
begin;
\i tests/payments/people.sql
create temp table t_ (k text primary key, id uuid); grant select on t_ to public;
create function pg_temp.t(p text) returns uuid language sql as $$ select id from t_ where k = p $$;
create function pg_temp.st(p text) returns text language sql security definer as $$ select status from public.bls where id = pg_temp.t(p) $$;
create function pg_temp.edit(p_bl text, p_goods text) returns void language sql as $$ select public.kl_bl_save(pg_temp.t(p_bl), jsonb_build_object('description', p_goods), jsonb_build_object('description', (select current_fields -> 'bl_edits' -> 'description' from public.bls where id = pg_temp.t(p_bl)))) $$;
-- a draft that went to the customer, as kl_portal_doc_send leaves it
create function pg_temp.sent(p_bl text) returns void language sql security definer as $$
  insert into public.kl_portal_docs (id, tenant_id, booking_id, bl_id, slot, version, file_name, storage_path, text_stamp, sent_by_name, status)
  select gen_random_uuid(), l.tenant_id, l.booking_id, l.id, 'HBL_DRAFT', coalesce((select max(version) from public.kl_portal_docs where booking_id = l.booking_id and slot = 'HBL_DRAFT'), 0) + 1, 'd.pdf', gen_random_uuid()::text, public._kl_draft_text(l.booking_id, l.current_fields), 'TEST', 'Waiting' from public.bls l where l.id = pg_temp.t(p_bl) $$;
create function pg_temp.doc(p_bl text) returns uuid language sql security definer as $$ select id from public.kl_portal_docs where bl_id = pg_temp.t(p_bl) and slot = 'HBL_DRAFT' and withdrawn_at is null order by version desc limit 1 $$;
set local session_replication_role = replica;
insert into t_ values ('b', gen_random_uuid()), ('one', gen_random_uuid()), ('two', gen_random_uuid());
insert into public.bookings (id, tenant_id, booking_ref, module, direction, freight_terms, booking_party_name, shipper, consignee, notify_party, pol, pod, vessel_name, voyage_no, etd, shipped_on_board, container_nos, container_details, gross_weight_kg, packages)
values (pg_temp.t('b'), pg_temp.co('kinetic'), 'TEST-BL-1', 'nvocc', 'Export', 'Prepaid', 'TEST Customer', 'TEST Shipper', 'TEST Consignee', 'TEST Notify', 'NHAVA SHEVA', 'SOHAR', 'TEST SHIP', '1W', current_date - 3, current_date - 2, array['TEST1111111', 'TEST2222222'],
  '[{"containerNo":"TEST1111111","sealNo":"S1","containerType":"20GP","grossWeight":"20000","noOfPkgs":"10"},{"containerNo":"TEST2222222","sealNo":"S2","containerType":"20GP","grossWeight":"20000","noOfPkgs":"10"}]', 40000, 20);
insert into public.bls (id, tenant_id, booking_id, role, bl_type, print_mode, bl_number, status, lifecycle, current_fields, version) values
  (pg_temp.t('one'), pg_temp.co('kinetic'), pg_temp.t('b'), 'House', 'Original', 'Original', 'KLNSASOH999991', 'Draft', 'Draft', '{}', 1);
insert into public.booking_vgm (tenant_id, booking_id, container_no, weight_kg, method, declared_by) select pg_temp.co('kinetic'), pg_temp.t('b'), n, 22000, 'Method 1 (weighed)', 'TEST' from unnest(array['TEST1111111', 'TEST2222222']) n;
insert into public.release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (pg_temp.co('kinetic'), pg_temp.t('b'), 'TEST', 'TEST', 'BL', array['freight', 'local']);
set local session_replication_role = origin;

-- shipped on board = ETD, typed or not
select pg_temp.eq('the date of the BL is the ETD', public._kl_bl_sob(pg_temp.t('b'), '{"bl_edits":{"shippedOnBoard":"2020-01-01"}}'), current_date - 3);
update public.bookings set etd = current_date - 4 where id = pg_temp.t('b');
select pg_temp.eq('the booking follows', (select shipped_on_board from public.bookings where id = pg_temp.t('b')), current_date - 4);
select pg_temp.be('chi');
select pg_temp.no(format('select public.kl_bl_save(%L, %L)', pg_temp.t('one'), '{"shippedOnBoard":"2026-01-01"}'), 'ETD at the port of loading');

-- a draft nobody confirmed is typed freely; once confirmed it is not
select pg_temp.edit('one', 'TEST GOODS');
select pg_temp.no(format('select public.kl_bl_correct_ask(%L, %L)', pg_temp.t('one'), 'wrong goods'), 'can still be changed');
select pg_temp.sent('one');
select pg_temp.edit('one', 'TEST GOODS B'); select pg_temp.back(); update public.kl_portal_docs set text_stamp = (select public._kl_draft_text(booking_id, current_fields) from public.bls where id = pg_temp.t('one')) where bl_id = pg_temp.t('one'); select pg_temp.be('chi');
-- confirmed before the seals are in: not final, the seals are filled without a charge and the customer confirms again
select pg_temp.back(); set local session_replication_role = replica; update public.bookings set container_details = jsonb_set(container_details, '{0,sealNo}', '""') where id = pg_temp.t('b'); set local session_replication_role = origin;
update public.kl_portal_docs set text_stamp = (select public._kl_draft_text(booking_id, current_fields) from public.bls where id = pg_temp.t('one')) where bl_id = pg_temp.t('one');
select pg_temp.be('chi'); select public.kl_bl_draft_mail_tick(pg_temp.doc('one'), true);
select pg_temp.eq('without a seal it is not final', (public.kl_bl_final_state(pg_temp.t('one')) ->> 'final')::boolean, false);
select pg_temp.back(); update public.bookings set container_details = jsonb_set(container_details, '{0,sealNo}', '"S1"') where id = pg_temp.t('b'); select pg_temp.sent('one'); select pg_temp.be('chi');
select public.kl_bl_draft_mail_tick(pg_temp.doc('one'), true);
select pg_temp.no('select pg_temp.edit(''one'', ''CHANGED'')', 'USD 250');
select public.kl_bl_save(pg_temp.t('one'), '{"deliveryAgent":"TEST AGENT"}'); -- not part of what the customer confirmed
select pg_temp.no(format('select public.kl_bl_draft_mail_tick(%L, false)', pg_temp.doc('one')), 'Only an Admin');
select pg_temp.no(format('delete from public.bls where id = %L', pg_temp.t('one')), 'confirmed BL') where exists (select 1 from public.bls where id = pg_temp.t('one'));
-- the booking is changed under it: the confirmation is not simply ticked again
select pg_temp.back(); update public.bookings set consignee = 'TEST Other' where id = pg_temp.t('b'); select pg_temp.be('chi');
select pg_temp.no(format('select public.kl_bl_draft_mail_tick(%L, true)', pg_temp.doc('one')), 'USD 250');
select pg_temp.no(format('select public.kl_bl_send_for_approval(%L)', pg_temp.t('one')), 'no longer says what the customer confirmed');
select pg_temp.back(); update public.bookings set consignee = 'TEST Consignee' where id = pg_temp.t('b');

-- an Admin issues it; then staff ask, an Admin says yes
select pg_temp.be('sid');
update public.bls set status = 'Issued', issued_at = now() where id = pg_temp.t('one');
select pg_temp.eq('issued', pg_temp.st('one'), 'Issued');
select pg_temp.be('chi');
select pg_temp.no(format('select public.kl_bl_correct_ask(%L, %L)', pg_temp.t('one'), 'wrong goods'), 'All 3 originals');
select pg_temp.no(format('select public.kl_bl_correct_ask(%L, %L, true)', pg_temp.t('one'), 'x'), 'what has to be corrected');
select pg_temp.no(format('select public.request_bl_amendment(%L, %L, null, %L)', pg_temp.t('one'), 'wrong terms', 'Collect'), 'Correct this BL');
select pg_temp.no(format('update public.bls set status = %L where id = %L', 'Draft', pg_temp.t('one')), 'does not go back');
select pg_temp.eq('staff ask', public.kl_bl_correct_ask(pg_temp.t('one'), 'wrong goods', true), 'waiting');
select pg_temp.no(format('select public.kl_bl_correct_ask(%L, %L, true)', pg_temp.t('one'), 'wrong goods'), 'already waiting');
select pg_temp.eq('nothing changes yet', pg_temp.st('one'), 'Issued');
select pg_temp.eq('no charge yet', (public.kl_bl_final_state(pg_temp.t('one')) ->> 'left')::numeric, 0::numeric);
select pg_temp.no('select * from public.kl_bl_corrections', 'permission denied');
select pg_temp.back(); select pg_temp.eq('Admins are asked in Approvals', (select count(*) from public.approvals where entity_type = 'amendment_request' and status = 'Pending' and booking_id = pg_temp.t('b')), 1::bigint);
select pg_temp.be('sid');
update public.approvals set status = 'Rejected', reject_reason = 'not now', decided_by = 'x' where entity_type = 'amendment_request' and status = 'Pending' and booking_id = pg_temp.t('b');
select pg_temp.eq('no: it stays issued', pg_temp.st('one'), 'Issued');
select pg_temp.be('chi'); select public.kl_bl_correct_ask(pg_temp.t('one'), 'wrong goods', true);
select pg_temp.be('sid');
update public.approvals set status = 'Approved' where entity_type = 'amendment_request' and status = 'Pending' and booking_id = pg_temp.t('b');
select pg_temp.eq('yes: it is a draft again', pg_temp.st('one'), 'Draft');
select pg_temp.eq('same number', (select bl_number from public.bls where id = pg_temp.t('one')), 'KLNSASOH999991');
select pg_temp.eq('USD 250', (public.kl_bl_final_state(pg_temp.t('one')) ->> 'left')::numeric, 250::numeric);
select pg_temp.back(); select pg_temp.yes('the Admin''s signature is gone', not exists (select 1 from public.kl_bl_signoffs where bl_id = pg_temp.t('one')));
select pg_temp.be('chi'); select pg_temp.edit('one', 'RIGHT GOODS');

-- the charge before the BL (one transaction has one clock, so the correction is put back in time)
select pg_temp.back(); update public.kl_bl_corrections set decided_at = decided_at - interval '1 minute';  update public.kl_portal_docs set confirmed_at = confirmed_at - interval '2 minutes' where confirmed_at is not null and booking_id = pg_temp.t('b'); select pg_temp.sent('one'); select pg_temp.be('chi'); select public.kl_bl_draft_mail_tick(pg_temp.doc('one'), true);
select pg_temp.be('sid');
select pg_temp.no(format('update public.bls set status = %L, issued_at = now() where id = %L', 'Issued', pg_temp.t('one')), 'BL amendment charge of USD 250 is on no invoice');
select pg_temp.back(); set local session_replication_role = replica;
insert into t_ values ('inv', gen_random_uuid());
insert into public.invoices (id, tenant_id, booking_id, type, doc_kind, status, made_in_erp, bill_type, grand_total, invoice_date, series) values (pg_temp.t('inv'), pg_temp.co('kinetic'), pg_temp.t('b'), 'AR', 'Proforma', 'Paid', true, 'additional_local', 24000, current_date, 'TEST');
insert into public.invoice_lines (invoice_id, tenant_id, line_no, particulars, qty, rate, currency, ex_rate) values (pg_temp.t('inv'), pg_temp.co('kinetic'), 1, 'BL Amendment Charges', 1, 100, 'USD', 85);
set local session_replication_role = origin;
select pg_temp.eq('less than 250 leaves the rest', public._kl_bl_fee_left(pg_temp.t('b')), 150::numeric);
select pg_temp.eq('the invoice itself does not count its own line', public._kl_bl_fee_left(pg_temp.t('b'), pg_temp.t('inv')), 250::numeric);
set local session_replication_role = replica; update public.invoice_lines set rate = 250 where invoice_id = pg_temp.t('inv'); set local session_replication_role = origin;
select pg_temp.eq('charged', public._kl_bl_fee_left(pg_temp.t('b')), 0::numeric);
select pg_temp.yes('a line''s MBL amendment is another thing', not public._is_bl_amend_line('MBL AMENDMENT CHARGES') and public._is_bl_amend_line('BL Amendment Charges'));
select pg_temp.be('sid'); update public.bls set status = 'Issued', issued_at = now() where id = pg_temp.t('one'); select pg_temp.eq('issued again', pg_temp.st('one'), 'Issued');

-- released by mistake, taken back; staff cannot
select public.kl_release_bl(pg_temp.t('one')); select pg_temp.eq('released', pg_temp.st('one'), 'Released');
select pg_temp.be('chi'); select pg_temp.no(format('select public.kl_bl_undo(%L, %L, %L)', pg_temp.t('one'), 'unrelease', 'by mistake'), 'Only an Admin');
select pg_temp.be('sid'); select public.kl_bl_undo(pg_temp.t('one'), 'unrelease', 'by mistake'); select pg_temp.eq('taken back', pg_temp.st('one'), 'Issued');
select pg_temp.back(); select pg_temp.yes('the step is open again', not exists (select 1 from public.booking_milestones where booking_id = pg_temp.t('b') and key = 'lc_hbl_released' and completed_at is not null));

-- a second BL on the same containers
select pg_temp.back(); set local session_replication_role = replica;
insert into public.bls (id, tenant_id, booking_id, role, bl_type, print_mode, bl_number, status, lifecycle, current_fields, version) values (pg_temp.t('two'), pg_temp.co('kinetic'), pg_temp.t('b'), 'House', 'Seaway', 'Original', 'KLNSASOH999992', 'Draft', 'Draft', '{}', 1);
set local session_replication_role = origin;
select pg_temp.yes('said with the numbers', public._kl_bl_twice(pg_temp.t('two'), pg_temp.t('b'), '{}') like 'TEST1111111, TEST2222222 are also on KLNSASOH999991.%');
select pg_temp.eq('shared by weight is fine', public._kl_bl_twice(pg_temp.t('two'), pg_temp.t('b'), '{"bl_edits":{"boxes":[{"no":"TEST3333333","gross":"1"}]}}'), null);
select pg_temp.sent('two'); select pg_temp.be('sid'); select public.kl_bl_draft_mail_tick(pg_temp.doc('two'), true);
select pg_temp.no(format('update public.bls set status = %L, issued_at = now() where id = %L', 'Issued', pg_temp.t('two')), 'also on KLNSASOH999991');

-- cancelled: an Admin, a reason, the originals; then the other one goes
select pg_temp.no(format('select public.kl_bl_undo(%L, %L, %L)', pg_temp.t('one'), 'cancel', 'made twice'), 'All 3 originals');
select public.kl_bl_undo(pg_temp.t('one'), 'cancel', 'made twice', true); select pg_temp.eq('cancelled', pg_temp.st('one'), 'Cancelled');
update public.bls set status = 'Issued', issued_at = now() where id = pg_temp.t('two'); select pg_temp.eq('the containers are free for the other BL', pg_temp.st('two'), 'Issued');
-- an Admin's own correction opens it at once; another company sees nothing
select pg_temp.eq('an Admin''s own', public.kl_bl_correct_ask(pg_temp.t('two'), 'wrong seal'), 'open');
select pg_temp.eq('charged again', (public.kl_bl_fee_state(pg_temp.t('b')) ->> 'left')::numeric, 250::numeric);
select pg_temp.back(); select pg_temp.yes('closing says it', 'the BL amendment charge is on no invoice' = any ((public._kl_close_state(pg_temp.t('b'))).blockers));
select pg_temp.be('sid', 'rks'); select pg_temp.eq('not at RKS', public.kl_bl_final_state(pg_temp.t('two')), null);
select pg_temp.back();
rollback;
