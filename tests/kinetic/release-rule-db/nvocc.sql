\ir head.sql
begin;
-- SQL 4052 (ocean freight = the booking's sell) has its own test, payments/freight-from-sell-db.sql; off in here, where the rates are made up
do $s$ begin if to_regprocedure('public._freight_sell_on(uuid)') is not null then execute 'create or replace function public._freight_sell_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to ''public'' as ''select false'''; end if; end $s$;
select pg_temp.pg();
insert into pg_temp.t select 'ip', id from bookings b where tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and direction='Import' and freight_terms='Prepaid' and not exists(select 1 from invoices i where i.booking_id=b.id) and not exists(select 1 from booking_milestones m where m.booking_id=b.id) and coalesce(cancelled,false)=false order by booking_ref limit 1;
insert into pg_temp.t select 'ic', id from bookings b where tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and direction='Import' and freight_terms='Collect' and not exists(select 1 from invoices i where i.booking_id=b.id and doc_kind='Tax Invoice') order by booking_ref limit 1;
insert into pg_temp.t select 'ep', id from bookings b where tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and direction='Export' and freight_terms='Prepaid' and not exists(select 1 from invoices i where i.booking_id=b.id) order by booking_ref limit 1;
insert into pg_temp.t select 'old', b.id from bookings b join invoices i on i.booking_id=b.id where b.tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and direction='Export' and freight_terms='Prepaid' and _kl_invoice_kinds(i.id) @> array['freight','local'] and doc_kind='Tax Invoice' limit 1;
insert into pg_temp.t select 'ec', id from bookings b where tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and direction='Export' and freight_terms='Collect' limit 1;
insert into pg_temp.t select 'pty', p.id from parties p where p.tenant_id='346b813c-572d-487a-ba55-e800f04753fd' and p.gstin is not null and _gstin_ok(upper(p.gstin)) limit 1;
delete from booking_milestones where booking_id in (select id from pg_temp.t);
select k, id is not null from pg_temp.t;
\echo == what each door says at the start
select pg_temp.me('sid');
select k||' BL: '||pg_temp.p(k,'BL') from pg_temp.t where k<>'pty'; select k||' DO: '||pg_temp.p(k,'DO') from pg_temp.t where k in ('ip','ic','ep');
\echo == the DO doors refuse alike
select pg_temp.t('chi','DO desk',format('select kl_issue_do(%L,%L,current_date+7)',pg_temp.g('ip'),'Someone'),'local invoice is not made');
select pg_temp.t('chi','DO on Documents tab',format($q$insert into document_versions(booking_id,doc_type,version,file_name,storage_path,tenant_id) values(%L,'do',1,'x','x',auth_tenant_id()) returning id$q$,pg_temp.g('ip')),'original House BL is not back');
select pg_temp.t('chi','Lifecycle DO released',format($q$insert into booking_milestones(booking_id,key,completed_at,completed_by) values(%L,'lc_do_released',now(),'x') returning id$q$,pg_temp.g('ip')),'cannot be passed');
select pg_temp.t('chi','Lifecycle HBL released',format($q$insert into booking_milestones(booking_id,key,completed_at,completed_by) values(%L,'lc_hbl_released',now(),'x') returning id$q$,pg_temp.g('ep')),'freight invoice is not made');
select pg_temp.t('chi','other Lifecycle steps still tick',format($q$insert into booking_milestones(booking_id,key,completed_at,completed_by) values(%L,'lc_eta_updated',now(),'x') returning key$q$,pg_temp.g('ip')),'');
\echo == agent confirmation
select pg_temp.t('chi','future day',format('select kl_agent_collected(%L,null,current_date+3)',pg_temp.g('ip')),'future');
select pg_temp.t('chi','import collect: agent does not collect',format('select kl_agent_collected(%L,null,current_date-1)',pg_temp.g('ic')),'does not collect');
select pg_temp.t('chi','file of another booking',format('select kl_agent_collected(%L,null,current_date-1,null,%L,%L)',pg_temp.g('ip'),pg_temp.g('ic')||'/agent-collection/a.pdf','a.pdf'),'not in this booking');
select pg_temp.t('sud','marks it',format('select kl_agent_collected(%L,null,current_date-1,%L,%L,%L)',pg_temp.g('ip'),'mail from agent',pg_temp.g('ip')||'/agent-collection/a.pdf','a.pdf'),'');
select pg_temp.t('chi','twice',format('select kl_agent_collected(%L,null,current_date-1)',pg_temp.g('ip')),'already marked');
select pg_temp.t('chi','cannot take back what Sudarshan marked',format($q$select kl_agent_collected_undo((kl_agent_collection_list(%L,null)->0->>'id')::uuid,'wrong booking')$q$,pg_temp.g('ip')),'Only');
select pg_temp.t('sud','take back without reason',format($q$select kl_agent_collected_undo((kl_agent_collection_list(%L,null)->0->>'id')::uuid,'')$q$,pg_temp.g('ip')),'why');
select pg_temp.t('sud','take back',format($q$select kl_agent_collected_undo((kl_agent_collection_list(%L,null)->0->>'id')::uuid,'wrong booking')$q$,pg_temp.g('ip')),'');
select pg_temp.t('dha','marks it again',format('select kl_agent_collected(%L,null,current_date-1,%L)',pg_temp.g('ip'),'phone'),'');
select 'list keeps both: '||jsonb_array_length(kl_agent_collection_list(pg_temp.g('ip'),null)); select pg_temp.p('ip','BL'); select pg_temp.p('ip','DO');
select pg_temp.t('chi','reads the table straight','select count(*) from kl_agent_collections','permission denied');
\echo == local invoice, payment, round-off
select pg_temp.t('sud','makes the local proforma',format($q$select save_invoice(jsonb_build_object('doc_type','sales','party_id',%L,'booking_id',%L,'currency','INR','lines',jsonb_build_array(jsonb_build_object('particulars','Terminal Handling Charges','qty',1,'rate',10000.40,'gst_rate',18,'sac_code','996719'))))$q$,pg_temp.g('pty'),pg_temp.g('ip')),'');
select pg_temp.pg(); insert into pg_temp.t select 'pf', id from invoices where booking_id=pg_temp.g('ip') and made_in_erp;
select 'total '||grand_total from invoices where id=pg_temp.g('pf');
select pg_temp.me('chi'); select pg_temp.p('ip','DO');
select pg_temp.t('sud','the older door: mark paid by request',format($q$select request_mark_paid(%L,'Kinetic bank',11800,'UTR1',current_date)$q$,pg_temp.g('pf')),'Record the payment with Paid');
select pg_temp.t('sid','the older door, an admin too',format($q$select request_mark_paid(%L,'Kinetic bank',11800,'UTR1',current_date)$q$,pg_temp.g('pf')),'Record the payment with Paid');
select pg_temp.t('chi','writes Paid straight',format($q$update invoices set status='Paid' where id=%L$q$,pg_temp.g('pf')),'only from the Invoicing');
select 'still: '||status from invoices where id=pg_temp.g('pf');
select pg_temp.pg(); select pg_temp.t('pg','x','select 1','');
select pg_temp.t('sud','pays 60 paise short',format($q$select record_receipt(%L,current_date,(select grand_total-0.6 from invoices where id=%L),'Bank transfer','UTR123456',0,null,(select tenant_id::text||'/receipts/x.pdf' from invoices where id=%L),'x.pdf',null)$q$,pg_temp.g('pf'),pg_temp.g('pf'),pg_temp.g('pf')),'');
select pg_temp.pg(); select 'round_off '||round_off||' left '||_invoice_balance(invoice_id) from invoice_receipts where invoice_id=pg_temp.g('pf');
select pg_temp.me('chi'); select pg_temp.p('ip','DO');
\echo == papers
select pg_temp.t('chi','admin only: line DO not needed',format('select kl_line_do_not_needed(%L,true,%L)',pg_temp.g('ip'),'our own box and slot'),'Only an Admin');
select pg_temp.t('sid','cannot pass a paper',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ip'),'please let it go now','DO'),'missing paper cannot be passed');
select pg_temp.t('sid','line DO not needed, short reason',format('select kl_line_do_not_needed(%L,true,%L)',pg_temp.g('ip'),'own'),'10 letters');
select pg_temp.t('sid','line DO not needed',format('select kl_line_do_not_needed(%L,true,%L)',pg_temp.g('ip'),'our own box and slot'),'');
select pg_temp.t('sid','take that back',format('select kl_line_do_not_needed(%L,false)',pg_temp.g('ip')),'');
select pg_temp.t('chi','line DO received',format('select kl_set_do_check(%L,%L,true)',pg_temp.g('ip'),'line_do_received'),'');
select pg_temp.t('sud','DO desk not his',format('select kl_set_do_check(%L,%L,true)',pg_temp.g('ip'),'hbl_surrendered'),'access');
select pg_temp.p('ip','DO');
select pg_temp.t('chi','issue without the House BL',format('select kl_issue_do(%L,%L,current_date+7)',pg_temp.g('ip'),'Someone'),'original House BL');
select pg_temp.pg(); set local session_replication_role=replica; insert into bls(tenant_id,booking_id,role,bl_type,status,bl_number) values('346b813c-572d-487a-ba55-e800f04753fd',pg_temp.g('ip'),'House','Original','Released','TESTHBL000001'); set local session_replication_role=origin;
select pg_temp.me('chi'); select 'released Original is not back: '||pg_temp.p('ip','DO');
select pg_temp.t('dha','House BL back',format('select kl_set_do_check(%L,%L,true)',pg_temp.g('ip'),'hbl_surrendered'),'');
select pg_temp.t('dha','issues the DO',format('select kl_issue_do(%L,%L,current_date+7)',pg_temp.g('ip'),'Someone'),'');
select 'step ticked itself: '||count(*) from booking_milestones where booking_id=pg_temp.g('ip') and key='lc_do_released' and completed_at is not null;
select 'override flag '||released_by_override from kl_delivery_orders where booking_id=pg_temp.g('ip');
select pg_temp.t('dha','takes back the confirmation after the DO',format($q$select kl_agent_collected_undo((select (x->>'id')::uuid from jsonb_array_elements(kl_agent_collection_list(%L,null)) x where x->>'undone_at' is null),'not true')$q$,pg_temp.g('ip')),'already gone out');
select pg_temp.t('dha','takes the House BL mark away after the DO',format('select kl_set_do_check(%L,%L,false)',pg_temp.g('ip'),'hbl_surrendered'),'already gone out');
select pg_temp.t('sid','cancels the DO',format($q$select kl_void_do((select id from kl_delivery_orders where booking_id=%L and voided_at is null),'wrong consignee')$q$,pg_temp.g('ip')),'');
select 'step unticked: '||count(*) from booking_milestones where booking_id=pg_temp.g('ip') and key='lc_do_released' and completed_at is null;
\echo == a pass: BL and DO apart, and later invoices are asked again
select pg_temp.t('chi','asks, short reason',format('select kl_request_release(%L,%L,%L)',pg_temp.g('ic'),'pls','DO'),'10 letters');
select pg_temp.t('chi','asks for the DO',format('select kl_request_release(%L,%L,%L)',pg_temp.g('ic'),'pays every Friday, regular','DO'),'');
select pg_temp.t('chi','asks twice',format('select kl_request_release(%L,%L)',pg_temp.g('ic'),'pays every Friday, regular'),'already waiting');
select summary from approvals where entity_type='do_release';
select pg_temp.t('dha','cannot decide it','with u as (update approvals set status=''Approved'' where entity_type=''do_release'' returning 1) select count(*) from u','');
select 'still '||status from approvals where entity_type='do_release';
select pg_temp.t('sid','approves','with u as (update approvals set status=''Approved'' where entity_type=''do_release'' returning 1) select count(*) from u','');
select pg_temp.p('ic','DO'); select 'BL still: '||pg_temp.p('ic','BL');
select pg_temp.t('sid','passes the BL too, short',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ic'),'ok','BL'),'10 letters');
select pg_temp.t('chi','staff cannot pass',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ic'),'please let it go','BL'),'Only an Admin');
select pg_temp.t('cap','Capt. passes the BL',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ic'),'agreed with the customer','BL'),'');
select 'BL now: '||pg_temp.p('ic','BL');
select pg_temp.t('sud','freight proforma after the pass is covered',format($q$select save_invoice(jsonb_build_object('doc_type','sales','party_id',%L,'booking_id',%L,'currency','INR','lines',jsonb_build_array(jsonb_build_object('particulars','Ocean Freight Charges','qty',1,'rate',50000,'gst_rate',5,'sac_code','996521'))))$q$,pg_temp.g('pty'),pg_temp.g('ic')),'');
select 'BL: '||pg_temp.p('ic','BL')||' | DO: '||pg_temp.p('ic','DO');
select pg_temp.pg(); insert into pg_temp.t select 'pf2',id from invoices where booking_id=pg_temp.g('ic') and made_in_erp;
select pg_temp.t('sid','deletes that proforma',format('select delete_invoice(%L,%L)',pg_temp.g('pf2'),'made by mistake'),'');
select 'deleted not asked: '||pg_temp.p('ic','BL');
\echo == exports: House BL doors
select pg_temp.pg(); insert into bls(tenant_id,booking_id,role,bl_type,status) values('346b813c-572d-487a-ba55-e800f04753fd',pg_temp.g('ep'),'House','Draft','Draft') returning 'bl ok';
insert into pg_temp.t select 'bl',id from bls where booking_id=pg_temp.g('ep') limit 1;
select pg_temp.t('chi','issue an Original unpaid',format($q$update bls set bl_type='Original', status='Issued' where id=%L$q$,pg_temp.g('bl')),'VGM is missing');
select pg_temp.pg(); insert into booking_vgm(tenant_id,booking_id,container_no,weight_kg,method,declared_by) select b.tenant_id,b.id,e->>'containerNo',10000,'Method 1 (weighed)','x' from bookings b, jsonb_array_elements(b.container_details) e where b.id=pg_temp.g('ep'); update bookings set shipped_on_board=now()-interval '1 day' where id=pg_temp.g('ep');
select pg_temp.t('chi','issue an Original with nothing billed',format($q$update bls set bl_type='Original', status='Issued' where id=%L$q$,pg_temp.g('bl')),'freight invoice is not made');
select pg_temp.t('sid','passes it',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ep'),'agreed with the customer','BL'),'');
select pg_temp.t('chi','issues the Original after the pass, not approved yet',format($q$update bls set bl_type='Original', status='Issued' where id=%L returning 'ok'$q$,pg_temp.g('bl')),'an Admin approves it before');
select pg_temp.pg(); insert into kl_bl_signoffs(tenant_id,bl_id,stamp,bl_type,approved_by,approved_by_name) select l.tenant_id,l.id,_kl_bl_stamp(l.booking_id,'Original',l.current_fields),'Original','2aee237f-6dc4-4a4a-8fc6-4d77839cd579','Admin' from bls l where l.id=pg_temp.g('bl');
select pg_temp.t('chi','issues the Original after the pass',format($q$update bls set bl_type='Original', status='Issued' where id=%L returning 'ok'$q$,pg_temp.g('bl')),'');
select pg_temp.t('chi','releases it',format($q$select kl_release_bl(%L)$q$,pg_temp.g('bl')),'');
select 'HBL released step ticked itself: '||count(*) from booking_milestones where booking_id=pg_temp.g('ep') and key='lc_hbl_released' and completed_at is not null;
select 'old imported invoice counts as paid: '||pg_temp.p('old','BL'); select 'export collect: '||pg_temp.p('ec','BL');
select pg_temp.t('sud','confirms for export collect',format('select kl_agent_collected(%L,null,current_date)',pg_temp.g('ec')),''); select pg_temp.p('ec','BL');
\echo == numbers once
select pg_temp.t('chi','House BL number of another booking',format($q$update bookings set hbl_no='TESTHBL000001' where id=%L$q$,pg_temp.g('ep')),'never used twice');
select pg_temp.t('chi','its own is fine',format($q$update bookings set hbl_no='TESTHBL000001' where id=%L returning 'ok'$q$,pg_temp.g('ip')),'');
select pg_temp.t('chi','MBL of an open booking',format($q$update bookings set mbl_no=(select mbl_no from bookings where id=%L) where id=%L returning 'ok'$q$,pg_temp.g('ip'),pg_temp.g('ep')),'open booking');
select pg_temp.t('sid','an admin may',format($q$update bookings set mbl_no=(select mbl_no from bookings where id=%L) where id=%L returning 'ok'$q$,pg_temp.g('ip'),pg_temp.g('ep')),'');
rollback;
