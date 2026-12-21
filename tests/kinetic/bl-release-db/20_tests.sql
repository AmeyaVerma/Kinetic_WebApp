\set ON_ERROR_STOP 1
select set_config('t.tenant','11111111-1111-1111-1111-111111111111',false), set_config('t.admin','true',false), set_config('t.uid','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',false);
create or replace function pg_temp.ok(c boolean, msg text) returns void language plpgsql as $$ begin if not coalesce(c,false) then raise exception 'FAIL: %', msg; end if; raise notice 'ok: %', msg; end $$;
create or replace function pg_temp.err(sql text) returns text language plpgsql as $$ begin execute sql; return null; exception when others then return sqlerrm; end $$;
-- bookings
insert into bookings (id, tenant_id, booking_ref, module, direction, cross_trade, booking_party_name, pol, pod, pod_agent_id) values
 ('e1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','KLE1','nvocc','Export',false,'ACME EXPORTS','INNSA','AEJEA','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('e2000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','KLE2','nvocc','Export',false,'B','INNSA','AEJEA',null),
 ('e3000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','KLE3','nvocc','Export',false,'C','INNSA','AEJEA','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),
 ('c1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','KLC1','nvocc','Export',true,'X','AEJEA','OMSOH',null),
 ('a1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','KLI1','nvocc','Import',false,null,'OMSOH','INNSA',null),
 ('f1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','KLF1','freight','Export',false,'F','INNSA','AEJEA',null),
 ('d1000000-0000-0000-0000-000000000001','22222222-2222-2222-2222-222222222222','RKS1','nvocc','Export',false,'R','INNSA','AEJEA',null);
select pg_temp.ok(kl_bl_release_problem('e1000000-0000-0000-0000-000000000001') like 'No tax invoice yet%', 'export, no invoice: held');
select pg_temp.ok(kl_bl_release_problem('a1000000-0000-0000-0000-000000000001') like 'No tax invoice yet%', 'import, no invoice: held (imports too)');
select pg_temp.ok(kl_bl_release_problem('c1000000-0000-0000-0000-000000000001') like 'No tax invoice yet%', 'cross trade, no invoice: held');
select pg_temp.ok(kl_bl_release_problem('f1000000-0000-0000-0000-000000000001') is null, 'Kinetic freight job: main rule');
-- issue gate
insert into bls (id, tenant_id, booking_id, role, bl_type, bl_number, status) values ('b1000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','e1000000-0000-0000-0000-000000000001','House','Draft','KLNSAJEA000001','Draft');
select pg_temp.ok(pg_temp.err($$update bls set status='Issued' where id='b1000000-0000-0000-0000-000000000001'$$) is null, 'a Draft BL is never held');
update bls set status='Draft' where id='b1000000-0000-0000-0000-000000000001';
update bls set bl_type='Original' where id='b1000000-0000-0000-0000-000000000001';
select pg_temp.ok(pg_temp.err($$update bls set status='Issued' where id='b1000000-0000-0000-0000-000000000001'$$) like 'No tax invoice yet%', 'Original cannot be issued with no invoice');
select pg_temp.ok(pg_temp.err($$insert into bls (tenant_id, booking_id, role, bl_type, status) values ('11111111-1111-1111-1111-111111111111','e1000000-0000-0000-0000-000000000001','House','Surrender','Issued')$$) like 'No tax invoice yet%', 'insert straight as issued Surrender is held');
insert into invoices (id, tenant_id, booking_id, type, doc_kind, status, erp_ref, grand_total, currency) values ('11000000-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','e1000000-0000-0000-0000-000000000001','AR','Tax Invoice','Issued','KLI/25-26/0001',1000,'INR');
select pg_temp.ok(kl_bl_release_problem('e1000000-0000-0000-0000-000000000001') like '1 tax invoice is not paid yet (KLI/25-26/0001)%', 'unpaid invoice named');
-- a paid proforma alone does not open it
insert into invoices (tenant_id, booking_id, type, doc_kind, status, paid_at) values ('11111111-1111-1111-1111-111111111111','e2000000-0000-0000-0000-000000000002','AR','Proforma','Paid',now());
select pg_temp.ok(kl_bl_release_problem('e2000000-0000-0000-0000-000000000002') like 'No tax invoice yet%', 'proforma only: still held');
-- a paid test invoice does not open it
insert into invoices (tenant_id, booking_id, type, doc_kind, status, paid_at, is_test) values ('11111111-1111-1111-1111-111111111111','e2000000-0000-0000-0000-000000000002','AR','Tax Invoice','Paid',now(),true);
select pg_temp.ok(kl_bl_release_problem('e2000000-0000-0000-0000-000000000002') like 'No tax invoice yet%', 'test invoice only: still held');
update invoices set status='Paid', paid_at=now() where id='11000000-0000-0000-0000-000000000001';
select pg_temp.ok(kl_bl_release_problem('e1000000-0000-0000-0000-000000000001') is null, 'paid: free');
select pg_temp.ok(bl_sign_problem('e1000000-0000-0000-0000-000000000001','KLNSAJEA000001') = 'Issue the BL before signing it or stamping it surrendered.', 'sign needs an issued BL');
update bls set status='Issued', issued_at=now() where id='b1000000-0000-0000-0000-000000000001';
select pg_temp.ok(bl_sign_problem('e1000000-0000-0000-0000-000000000001','KLNSAJEA000001') is null, 'sign: issued and paid');
-- a new unpaid invoice later holds release, signing and a type change
insert into invoices (id, tenant_id, booking_id, type, doc_kind, status, erp_ref) values ('12000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','e1000000-0000-0000-0000-000000000001','AR','Tax Invoice','Issued','KLI/25-26/0002');
select pg_temp.ok(bl_sign_problem('e1000000-0000-0000-0000-000000000001','KLNSAJEA000001') like '1 tax invoice is not paid%', 'sign held by a later unpaid invoice');
select pg_temp.ok(pg_temp.err($$update bls set bl_type='Surrender' where id='b1000000-0000-0000-0000-000000000001'$$) like '1 tax invoice is not paid%', 'type switch held');
select pg_temp.ok(pg_temp.err($$update bls set status='Released' where id='b1000000-0000-0000-0000-000000000001'$$) like '1 tax invoice is not paid%', 'release held');
-- surrender tracker on an Original: originals first
select pg_temp.ok(pg_temp.err($$select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','sent',true)$$) like '1 tax invoice is not paid%', 'send held while unpaid');
update invoices set paid_at=now() where id='12000000-0000-0000-0000-000000000002';
select pg_temp.ok(pg_temp.err($$select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','sent',true)$$) like 'Collect the originals back first%', 'Original: collect originals before send');
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b1000000-0000-0000-0000-000000000001') = 'Original out', 'board: Original out');
select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','obl_returned',true);
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b1000000-0000-0000-0000-000000000001') = 'Send to agent', 'board: Send to agent');
select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','sent',true,'Emailed GULF AGENT');
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b1000000-0000-0000-0000-000000000001') = 'Waiting for agent', 'board: Waiting for agent');
select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','confirmed',true);
select pg_temp.ok((select state || '|' || how || '|' || pod_agent || '|' || sent_by || '|' || sent_note from kl_surrender_board() where bl_id='b1000000-0000-0000-0000-000000000001') = 'Done|Originals collected back|GULF AGENT LLC|Test Admin|Emailed GULF AGENT', 'board: Done with who and note');
select kl_set_surrender_step('b1000000-0000-0000-0000-000000000001','sent',false);
select pg_temp.ok((select sent_at is null and confirmed_at is null and obl_returned_at is not null from kl_bl_surrenders where bl_id='b1000000-0000-0000-0000-000000000001'), 'taking back send clears confirm, keeps originals');
select pg_temp.ok((select count(*) from audit_log where table_name='kl_bl_surrenders') >= 5, 'steps audited');
-- override opens a no-invoice export; asking works with no invoice
select pg_temp.ok(kl_request_release('e2000000-0000-0000-0000-000000000002','regular customer') is not null, 'ask Admin works with no invoice');
insert into release_overrides (tenant_id, booking_id, reason, approved_by) values ('11111111-1111-1111-1111-111111111111','e2000000-0000-0000-0000-000000000002','regular customer','Admin');
select pg_temp.ok(kl_bl_release_problem('e2000000-0000-0000-0000-000000000002') is null, 'Admin override opens it');
insert into bls (id, tenant_id, booking_id, role, bl_type, bl_number, status, issued_at) values ('b2000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','e2000000-0000-0000-0000-000000000002','House','Surrender','KLNSAJEA000002','Issued',now());
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b2000000-0000-0000-0000-000000000002') = 'Send to agent', 'telex BL lands on board');
select pg_temp.ok(pg_temp.err($$select kl_set_surrender_step('b2000000-0000-0000-0000-000000000002','obl_returned',true)$$) like 'Only a BL issued as Original%', 'no originals on a telex BL');
-- import into India, no agent: held until paid, then DO pending
select pg_temp.ok(pg_temp.err($$insert into bls (tenant_id, booking_id, role, bl_type, status) values ('11111111-1111-1111-1111-111111111111','a1000000-0000-0000-0000-000000000001','House','Surrender','Issued')$$) like 'No tax invoice yet%', 'import telex BL held with no invoice');
insert into invoices (tenant_id, booking_id, type, doc_kind, status, paid_at) values ('11111111-1111-1111-1111-111111111111','a1000000-0000-0000-0000-000000000001','AR','Tax Invoice','Paid',now());
insert into bls (id, tenant_id, booking_id, role, bl_type, bl_number, status, issued_at) values ('b3000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','a1000000-0000-0000-0000-000000000001','House','Surrender','KLSOHNSA000003','Issued',now());
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b3000000-0000-0000-0000-000000000003') = 'DO pending', 'import self-delivery: DO pending');
insert into kl_delivery_orders (booking_id, do_no) values ('a1000000-0000-0000-0000-000000000001','KLI1-D01');
select pg_temp.ok((select state from kl_surrender_board() where bl_id='b3000000-0000-0000-0000-000000000003') = 'Done', 'import: Done once DO issued');
-- import DO (his call 21 Dec 9:11 PM): waits for every invoice, Admin release opens it
insert into bookings (id, tenant_id, booking_ref, module, direction, pol, pod) values ('a2000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','KLI2','nvocc','Import','OMSOH','INNSA');
insert into kl_do_checks (booking_id, tenant_id, line_do_received_at, hbl_surrendered_at) values ('a2000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111',now(),now());
select pg_temp.ok(kl_do_problem('a2000000-0000-0000-0000-000000000002') like 'No tax invoice yet%', 'DO: no invoice, held');
insert into invoices (id, tenant_id, booking_id, type, doc_kind, status, erp_ref) values ('13000000-0000-0000-0000-000000000003','11111111-1111-1111-1111-111111111111','a2000000-0000-0000-0000-000000000002','AR','Tax Invoice','Issued','KLI/25-26/0003');
select pg_temp.ok(kl_do_problem('a2000000-0000-0000-0000-000000000002') like '1 tax invoice is not paid yet (KLI/25-26/0003). The DO goes out once paid%', 'DO: unpaid tax invoice, held, DO wording');
update invoices set status='Paid', paid_at=now() where id='13000000-0000-0000-0000-000000000003';
insert into invoices (id, tenant_id, booking_id, type, doc_kind, status) values ('14000000-0000-0000-0000-000000000004','11111111-1111-1111-1111-111111111111','a2000000-0000-0000-0000-000000000002','AR','Proforma','Saved');
select pg_temp.ok(kl_do_problem('a2000000-0000-0000-0000-000000000002') like '1 draft invoice is not paid yet%', 'DO: unpaid draft invoice, held');
insert into release_overrides (tenant_id, booking_id, reason, approved_by) values ('11111111-1111-1111-1111-111111111111','a2000000-0000-0000-0000-000000000002','known consignee','Admin');
select pg_temp.ok(kl_do_problem('a2000000-0000-0000-0000-000000000002') is null, 'DO: Admin release opens it');
delete from release_overrides where booking_id='a2000000-0000-0000-0000-000000000002';
update invoices set status='Paid', paid_at=now() where id='14000000-0000-0000-0000-000000000004';
select pg_temp.ok(kl_do_problem('a2000000-0000-0000-0000-000000000002') is null, 'DO: every invoice paid, free');
-- access
select set_config('t.admin','false',false);
select pg_temp.ok(pg_temp.err($$select kl_set_surrender_step('b2000000-0000-0000-0000-000000000002','sent',true)$$) like 'You do not have access%', 'no access without documents or DO desk tick');
select set_config('t.can','kb.documents.use',false);
select pg_temp.ok(pg_temp.err($$select kl_set_surrender_step('b2000000-0000-0000-0000-000000000002','sent',true)$$) is null, 'documents tick may send');
-- RKS untouched
select set_config('t.tenant','22222222-2222-2222-2222-222222222222',false), set_config('t.admin','true',false);
select pg_temp.ok(kl_bl_release_problem('d1000000-0000-0000-0000-000000000001') is null, 'RKS: main rule (no invoice = free)');
select pg_temp.ok(bl_sign_problem('d1000000-0000-0000-0000-000000000001','X') is null, 'RKS sign: main rule, no issue needed');
select pg_temp.ok(pg_temp.err($$insert into bls (tenant_id, booking_id, role, bl_type, status) values ('22222222-2222-2222-2222-222222222222','d1000000-0000-0000-0000-000000000001','House','Original','Issued')$$) is null, 'RKS BL issue not touched by 2460');
select pg_temp.ok((select count(*) from kl_surrender_board()) is not null, 'board refuses?') where false;
select pg_temp.ok(pg_temp.err($$select * from kl_surrender_board()$$) like 'Not allowed%', 'RKS cannot read the Kinetic board');
\echo ALL TESTS PASSED
