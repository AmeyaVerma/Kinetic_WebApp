-- Ways round the release rule that were found when it was checked a second time. Every line must say PASS.
\ir head.sql
begin;
-- SQL 4052 (ocean freight = the booking's sell) has its own test, payments/freight-from-sell-db.sql; off in here, where the rates are made up
do $s$ begin if to_regprocedure('public._freight_sell_on(uuid)') is not null then execute 'create or replace function public._freight_sell_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to ''public'' as ''select false'''; end if; end $s$;
select pg_temp.pg();
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
insert into pg_temp.t select 'ip', b.id from bookings b where b.tenant_id=:K and direction='Import' and freight_terms='Prepaid' and not exists(select 1 from invoices i where i.booking_id=b.id) order by booking_ref limit 1;
insert into pg_temp.t select 'ep', id from bookings b where tenant_id=:K and direction='Export' and freight_terms='Prepaid' and not exists(select 1 from invoices i where i.booking_id=b.id) order by booking_ref limit 1;
insert into pg_temp.t select 'ff', id from ff_shipments where tenant_id=:K and booking_type='Import' and deleted_at is null order by ref limit 1;
insert into pg_temp.t select 'pty', p.id from parties p where p.tenant_id=:K and p.gstin is not null and _gstin_ok(upper(p.gstin)) limit 1;
delete from booking_milestones where booking_id in (select id from pg_temp.t);
update bookings set booking_party_id=pg_temp.g('pty')::text where id=pg_temp.g('ip');
create or replace function pg_temp.pf(k text, b text, ch text, r numeric) returns text language sql as $$ select format($q$select save_invoice(jsonb_build_object('doc_type','sales','party_id',%L,%L,%L,'currency','INR','lines',jsonb_build_array(jsonb_build_object('particulars',%L,'qty',1,'rate',%s,'gst_rate',18,'sac_code','996719'))))$q$,pg_temp.g('pty'),k,pg_temp.g(b),ch,r) $$;
create or replace function pg_temp.says(what text, got text, want text) returns text language sql as $$ select case when position(want in coalesce(got,'(open)'))>0 then 'PASS ' else 'FAIL ' end||what||' ['||coalesce(got,'(open)')||']' $$;
\echo == what does not count as the invoice
select pg_temp.t('sud','makes a detention invoice',pg_temp.pf('booking_id','ip','Detention Charges',5000),''); select pg_temp.says('detention is not the local invoice',pg_temp.p('ip','DO'),'local invoice is not made');
select pg_temp.t('sud','makes a freight invoice of 0',pg_temp.pf('booking_id','ep','Ocean Freight Charges',0),''); select pg_temp.says('an invoice of 0 is not made',pg_temp.p('ep','BL'),'freight invoice is not made');
\echo == a pass covers the first invoice of its kind, no later one
select pg_temp.t('sid','passes the BL',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ep'),'agreed with the customer','BL'),''); select pg_temp.says('open',pg_temp.p('ep','BL'),'(open)');
select pg_temp.t('sud','first freight invoice',pg_temp.pf('booking_id','ep','Ocean Freight Charges',1000),''); select pg_temp.says('still open',pg_temp.p('ep','BL'),'(open)');
select pg_temp.t('sud','second freight invoice',pg_temp.pf('booking_id','ep','Ocean Freight Charges',2000),''); select pg_temp.says('asked again',pg_temp.p('ep','BL'),'Payment is pending');
\echo == a document fee: not the local invoice, and its payment moves the request on
select pg_temp.pg(); set local session_replication_role=replica; insert into document_requests(tenant_id,booking_id,doc_type,status) values(:K,pg_temp.g('ip'),'do','Approved'); update document_fees set amount=500,status='Set' where tenant_id=:K and doc_type='do'; set local session_replication_role=origin;
insert into pg_temp.t select 'dr',id from document_requests where booking_id=pg_temp.g('ip');
select pg_temp.t('sud','raises the fee',format('select raise_document_invoice(%L)',pg_temp.g('dr')),''); select pg_temp.pg(); insert into pg_temp.t select 'fee',id from invoices where document_request_id=pg_temp.g('dr');
select pg_temp.says('unpaid',(select document_release_blocked_reason(pg_temp.g('dr')) from pg_temp.me('chi')),'has not been paid'); select pg_temp.says('fee is not the local invoice',pg_temp.p('ip','DO'),'local invoice is not made');
select pg_temp.t('sud','records its payment',format($q$select record_receipt(%L,current_date,590,'Bank transfer','UTR9',0,null,auth_tenant_id()||'/receipts/x.pdf','x.pdf',null)$q$,pg_temp.g('fee')),'');
select pg_temp.pg(); select pg_temp.says('the request goes on',(select status from document_requests where id=pg_temp.g('dr')),'Paid');
\echo == a request cannot be changed after it is asked, or written round the release card
select pg_temp.t('chi','asks for the BL',format('select kl_request_release(%L,%L,%L)',pg_temp.g('ep'),'pays every Friday, regular','BL'),'');
select pg_temp.t('chi','adds to what was asked',$q$with u as (update approvals set payload=payload||'{"covers_do":["freight"]}' where entity_type='do_release' returning 1) select count(*) from u$q$,'cannot be changed');
select pg_temp.t('chi','writes a request straight',format($q$insert into approvals(tenant_id,entity_type,entity_id,booking_id,summary,requested_by,status) values(auth_tenant_id(),'do_release','x',%L,'x','x','Pending') returning id$q$,pg_temp.g('ep')),'cannot be changed');
\echo == the Lifecycle step while a DO is out
select pg_temp.pg(); insert into kl_do_checks(booking_id,tenant_id,line_do_received_at) values(pg_temp.g('ip'),:K,now()) on conflict(booking_id) do update set hbl_surrendered_at=null, line_do_received_at=now();
select pg_temp.t('chi','ticks Original BL back',format($q$insert into booking_milestones(tenant_id,booking_id,key,completed_at) values(auth_tenant_id(),%L,'lc_obl_received',now()) returning key$q$,pg_temp.g('ip')),'');
select pg_temp.t('sid','passes the DO',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ip'),'agreed with the customer','DO'),'');
select pg_temp.t('chi','issues it',format('select kl_issue_do(%L,%L,current_date+7)',pg_temp.g('ip'),'Someone'),'');
select pg_temp.t('chi','unticks DO released',format($q$with u as (update booking_milestones set completed_at=null where booking_id=%L and key='lc_do_released' returning 1) select count(*) from u$q$,pg_temp.g('ip')),'cancels the DO');
select pg_temp.t('chi','deletes the tick',format($q$with u as (delete from booking_milestones where booking_id=%L and key='lc_do_released' returning 1) select count(*) from u$q$,pg_temp.g('ip')),'cancels the DO');
select pg_temp.t('chi','unticks Original BL back',format($q$with u as (update booking_milestones set completed_at=null where booking_id=%L and key='lc_obl_received' returning 1) select count(*) from u$q$,pg_temp.g('ip')),'Only an Admin');
select pg_temp.t('sid','cancels the DO',format($q$select kl_void_do((select id from kl_delivery_orders where booking_id=%L and voided_at is null),'wrong consignee')$q$,pg_temp.g('ip')),'');
select pg_temp.t('chi','unticks Original BL back now',format($q$with u as (update booking_milestones set completed_at=null where booking_id=%L and key='lc_obl_received' returning 1) select count(*) from u$q$,pg_temp.g('ip')),'');
\echo == freight proforma: locked once sent
select pg_temp.t('sud','makes a freight proforma',pg_temp.pf('ff_shipment_id','ff','Terminal Handling Charges',10000),''); select pg_temp.pg(); insert into pg_temp.t select 'fpf', id from invoices where ff_shipment_id=pg_temp.g('ff') and made_in_erp;
select pg_temp.t('sud','sends it',format('select rks_invoice_approval_send(%L,null,%L)',pg_temp.g('fpf'),'billed to the consignee as agreed'),''); select pg_temp.pg(); insert into pg_temp.t select 'fap', id from rks_invoice_approvals where invoice_id=pg_temp.g('fpf');
create or replace function pg_temp.ch() returns text language sql as $$ select format($q$select save_invoice(jsonb_build_object('id',%L,'doc_type','sales','party_id',%L,'ff_shipment_id',%L,'currency','INR','lines',jsonb_build_array(jsonb_build_object('particulars','THC','qty',1,'rate',11000,'gst_rate',18))))$q$,pg_temp.g('fpf'),pg_temp.g('pty'),pg_temp.g('ff')) $$;
select pg_temp.t('sud','changes it',pg_temp.ch(),'Take back'); select pg_temp.t('sud','takes it back',format('select rks_invoice_approval_take_back(%L)',pg_temp.g('fap')),''); select pg_temp.t('sud','changes it now',pg_temp.ch(),'');
\echo == numbers typed on two lines
select pg_temp.pg(); select pg_temp.says('split',_no_list(E'AAAA1111\nBBBB2222 , CCCC3333')::text,'{AAAA1111,BBBB2222,CCCC3333}');
\echo == a customer login asks the staff functions straight (last: this makes Chitra a portal login)
select pg_temp.pg(); insert into portal_accounts(user_id,tenant_id,kind,party_id) values('0137b53c-1264-43df-82ca-938a564fc977',:K,'customer',pg_temp.g('pty'));
select pg_temp.me('chi'); select pg_temp.says('DO',pg_temp.p('ip','DO'),'Booking not found'); select pg_temp.says('House BL of another customer',pg_temp.p('ep','BL'),'Booking not found'); select pg_temp.says('release card',coalesce(kl_release_state(pg_temp.g('ip'))::text,'nothing'),'nothing');
select case when w !~* '(agent|line|KLPF)' then 'PASS ' else 'FAIL ' end||'portal words ['||w||']' from (select kl_customer_booking(pg_temp.g('ip'))->>'do_problem' w) x;
rollback;
