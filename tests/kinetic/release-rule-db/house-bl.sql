-- Owner, 26 Dec: every House BL waits for OUR paid local invoice, import too, unless an Admin let it go earlier. Four kinds of booking, every BL type that lets cargo go, and every door.
\ir head.sql
begin;
-- SQL 4052 (ocean freight = the booking's sell) has its own test, payments/freight-from-sell-db.sql; off in here, where the rates are made up
do $s$ begin if to_regprocedure('public._freight_sell_on(uuid)') is not null then execute 'create or replace function public._freight_sell_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to ''public'' as ''select false'''; end if; end $s$;
select pg_temp.pg();
\set K '''346b813c-572d-487a-ba55-e800f04753fd'''
create or replace view pg_temp.fresh as select b.* from bookings b where b.tenant_id=:K and module='nvocc' and coalesce(cancelled,false)=false and coalesce(voided,false)=false and not exists(select 1 from invoices i where i.booking_id=b.id) and not exists(select 1 from release_overrides o where o.booking_id=b.id);
insert into pg_temp.t select 'ip'||case when n=1 then '' else '2' end, id from (select id, row_number() over(order by booking_ref) n from pg_temp.fresh where direction='Import' and freight_terms='Prepaid') x where n<3;
insert into pg_temp.t select (array['ep','ec'])[n], id from (select id, row_number() over(order by booking_ref) n from pg_temp.fresh where direction='Export' and freight_terms='Prepaid') x where n<3;
insert into pg_temp.t select 'ic', id from bookings where tenant_id=:K and direction='Import' and freight_terms='Collect' order by booking_ref limit 1;
insert into pg_temp.t select 'pty', p.id from parties p where p.tenant_id=:K and p.gstin is not null and _gstin_ok(upper(p.gstin)) limit 1;
update bookings set freight_terms='Collect' where id=pg_temp.g('ec');
set local session_replication_role=replica; update bookings b set container_details=(select x.container_details from bookings x where x.id=pg_temp.g('ep')) where b.id=pg_temp.g('ec'); set local session_replication_role=origin;
delete from booking_milestones where booking_id in (select id from pg_temp.t); delete from bls where booking_id in (select id from pg_temp.t);
-- 3604: no charge line and Costing later still ticked: neither holds a Kinetic BL. The on board date is there; the approvals are given below, so what is left is the release rule
delete from booking_charges where booking_id in (select id from pg_temp.t); update bookings set costing_later=true, shipped_on_board=now()-interval '1 day' where id in (select id from pg_temp.t);
insert into booking_vgm(tenant_id,booking_id,container_no,weight_kg,method,declared_by) select b.tenant_id,b.id,e->>'containerNo',10000,'Method 1 (weighed)','x' from bookings b join pg_temp.t t on t.id=b.id and k<>'pty', jsonb_array_elements(coalesce(b.container_details,'[]')) e where coalesce(e->>'containerNo','')<>'';
insert into bls(tenant_id,booking_id,role,bl_type,status) select :K,id,'House','Draft','Draft' from pg_temp.t where k<>'pty';
insert into pg_temp.t select 'bl_'||t.k, l.id from bls l join pg_temp.t t on t.id=l.booking_id;
select case when count(*)=11 then 'PASS ' else 'FAIL ' end||'five bookings, their BLs and a customer are there ['||string_agg(k,' ' order by k)||']' from pg_temp.t;
-- runs it as the person and takes it back at once: what was said, or (open)
create or replace function pg_temp.try(who text, q text) returns text language plpgsql as $$ declare n int; begin perform pg_temp.me(who);
  begin execute q; get diagnostics n = row_count; raise exception '%', case when n=0 then 'NOTHING CHANGED' else '(open)' end using errcode='ZZ999'; exception when others then return regexp_replace(sqlerrm,'KL[A-Z]{2,4}[0-9]+','NO','g'); end; end $$;
create or replace function pg_temp.sign(b text, ty text) returns void language plpgsql as $$ begin perform pg_temp.pg();
  insert into kl_bl_signoffs(tenant_id,bl_id,stamp,bl_type,approved_by,approved_by_name) select l.tenant_id,l.id,_kl_bl_stamp(l.booking_id,ty,l.current_fields),ty,'2aee237f-6dc4-4a4a-8fc6-4d77839cd579','Admin' from bls l where l.id=pg_temp.g('bl_'||b); end $$;
create or replace function pg_temp.unsign(b text) returns void language plpgsql as $$ begin perform pg_temp.pg(); delete from kl_bl_signoffs where bl_id=pg_temp.g('bl_'||b); end $$;
-- paid and confirmed, but no Admin's approval: staff are refused for every type, and an Admin's own issue is the approval. A Draft needs neither
create or replace function pg_temp.unsigned(b text) returns setof text language plpgsql as $$ declare ty text; r text; bad text := ''; begin perform pg_temp.unsign(b);
  foreach ty in array array['Original','Surrender','Seaway','Express','RFS'] loop
    r := pg_temp.try('chi', format('update bls set bl_type=%L, status=''Issued'' where id=%L',ty,pg_temp.g('bl_'||b))); if position('an Admin approves it before it is issued' in r)=0 then bad := bad||'chi '||ty||': '||r||' / '; end if;
    r := pg_temp.try('sid', format('update bls set bl_type=%L, status=''Issued'' where id=%L',ty,pg_temp.g('bl_'||b))); if r<>'(open)' then bad := bad||'sid '||ty||': '||r||' / '; end if;
  end loop;
  return next case when bad='' then 'PASS ' else 'FAIL ' end||b||', no approval: Chitra is refused for all 5 types, Siddharth issues'||case when bad<>'' then ' ['||bad||']' else '' end; end $$;
-- every door of one booking says the same: issue as each type (Chitra, Siddharth), the Lifecycle ticks, the card
create or replace function pg_temp.doors(b text, want text) returns setof text language plpgsql as $$ declare w text; ty text; r text; k text; bad text := ''; n int := 0; begin
  foreach w in array array['chi','sid'] loop
    foreach ty in array array['Original','Surrender','Seaway','Express','RFS'] loop
      perform pg_temp.sign(b, ty); r := pg_temp.try(w, format('update bls set bl_type=%L, status=''Issued'' where id=%L',ty,pg_temp.g('bl_'||b))); n := n+1; if position(want in r)=0 then bad := bad||w||' '||ty||': '||r||' / '; end if;
    end loop;
    foreach k in array array['lc_hbl_issued','lc_hbl_released','lc_hbl_surrendered'] loop
      r := pg_temp.try(w, format('insert into booking_milestones(tenant_id,booking_id,key,completed_at,completed_by) values(auth_tenant_id(),%L,%L,now(),''x'')',pg_temp.g(b),k)); n := n+1; if position(want in r)=0 then bad := bad||w||' '||k||': '||r||' / '; end if;
    end loop;
    perform pg_temp.me(w); r := coalesce(kl_release_state(pg_temp.g(b))->>'bl_problem','(open)'); n := n+1; if position(want in r)=0 then bad := bad||w||' card: '||r||' / '; end if;
  end loop;
  return next case when bad='' then 'PASS ' else 'FAIL ' end||b||', '||n||' doors say: '||want||case when bad<>'' then ' ['||bad||']' else '' end; end $$;
create or replace function pg_temp.pf(b text, ch text) returns text language sql as $$ select format($q$select save_invoice(jsonb_build_object('doc_type','sales','party_id',%L,'booking_id',%L,'currency','INR','lines',jsonb_build_array(jsonb_build_object('particulars',%L,'qty',1,'rate',1000,'gst_rate',18,'sac_code','996719'))))$q$,pg_temp.g('pty'),pg_temp.g(b),ch) $$;
create or replace function pg_temp.pay(b text) returns text language sql as $$ select format($q$select record_receipt(i.id,current_date,i.grand_total,'Bank transfer','UTR'||left(i.id::text,8),0,null,i.tenant_id||'/receipts/x.pdf','x.pdf',null) from invoices i where i.booking_id=%L and i.made_in_erp and not exists (select 1 from invoice_receipts r where r.invoice_id=i.id)$q$,pg_temp.g(b)) $$;
create or replace function pg_temp.has(b text, k text, bl boolean) returns text language sql as $$ select case when coalesce((select (r->>'ok')='false' and (r->>'bl')::boolean=bl from jsonb_array_elements(kl_release_state(pg_temp.g(b))->'rows') r where r->>'key'=k),false) then 'PASS ' else 'FAIL ' end||b||' shows '||k||' as missing'||case when bl then ' for the House BL' else '' end $$;

select case when not exists(select 1 from booking_charges c join pg_temp.t t on t.id=c.booking_id) and (select bool_and(costing_later) from bookings b join pg_temp.t t on t.id=b.id and t.k<>'pty') then 'PASS ' else 'FAIL ' end||'none of them has a charge line, and all say Costing later';
\echo == nothing made: refused everywhere, for every BL type, an Admin too
select pg_temp.doors(k,'local invoice is not made yet. It has to be made and paid.') from pg_temp.t where k in ('ip','ic','ep','ec');
select pg_temp.doors(k,'Ask Admin: only an Admin can pass') from pg_temp.t where k in ('ip','ic','ep','ec');
select pg_temp.me('chi'); select pg_temp.has(k,'local',true) from pg_temp.t where k in ('ip','ic','ep','ec'); select pg_temp.has(k,'agent',true) from pg_temp.t where k in ('ip','ec'); select pg_temp.has(k,'freight',true) from pg_temp.t where k in ('ic','ep');
select case when not exists(select 1 from jsonb_array_elements(kl_release_state(pg_temp.g('ec'))->'rows') r where r->>'key'='freight') then 'PASS ' else 'FAIL ' end||'export collect does not ask our freight invoice';
\echo == import prepaid: the confirmation alone is not enough, nor the invoice made but not paid
select pg_temp.t('chi','marks the agent''s confirmation',format('select kl_agent_collected(%L,null,current_date)',pg_temp.g('ip')),'');
select pg_temp.doors('ip','local invoice is not made yet');
select pg_temp.t('sud','makes the local invoice',pg_temp.pf('ip','Terminal Handling Charges'),''); select pg_temp.doors('ip','Payment is pending on');
select pg_temp.t('sud','records its payment',pg_temp.pay('ip'),''); select pg_temp.doors('ip','(open)');
\echo == export collect: the paid local invoice alone is not enough
select pg_temp.t('sud','makes the local invoice',pg_temp.pf('ec','Terminal Handling Charges'),''); select pg_temp.doors('ec','Payment is pending on');
select pg_temp.t('sud','records its payment',pg_temp.pay('ec'),''); select pg_temp.doors('ec','confirmation of collection is not marked');
select pg_temp.t('sud','marks the agent''s confirmation',format('select kl_agent_collected(%L,null,current_date)',pg_temp.g('ec')),''); select pg_temp.doors('ec','(open)');
\echo == import collect and export prepaid: freight and local, both paid
select pg_temp.t('sud','makes the freight invoice of '||k,pg_temp.pf(k,'Ocean Freight Charges'),'') from unnest(array['ic','ep']) k; select pg_temp.t('sud','is paid for '||k,pg_temp.pay(k),'') from unnest(array['ic','ep']) k;
select pg_temp.doors(k,'local invoice is not made yet') from unnest(array['ic','ep']) k;
select pg_temp.t('sud','makes the local invoice of '||k,pg_temp.pf(k,'Terminal Handling Charges'),'') from unnest(array['ic','ep']) k; select pg_temp.doors(k,'Payment is pending on') from unnest(array['ic','ep']) k;
select pg_temp.t('sud','is paid for '||k,pg_temp.pay(k),'') from unnest(array['ic','ep']) k; select pg_temp.doors(k,'(open)') from unnest(array['ic','ep']) k;
\echo == everything paid and confirmed, but not approved
select pg_temp.unsigned(k) from unnest(array['ip','ec','ic','ep']) k;
\echo == the words about charge lines are gone from the BL screen
select pg_temp.me('chi'); select case when kl_bl_checks(pg_temp.g(k))::text !~* 'charge line|costing' then 'PASS ' else 'FAIL ' end||k||' checklist' from unnest(array['ip','ec','ic','ep','ip2']) k;
\echo == an import House BL let go earlier: asked by staff, approved by an Admin, kept with reason, name and time; the DO still waits
select pg_temp.t(w,'cannot pass it',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ip2'),'please let it go now','BL'),'Only an Admin') from unnest(array['chi','dha','sud']) w;
select pg_temp.t('sid','without a reason',format('select kl_release_pass(%L,%L,%L)',pg_temp.g('ip2'),'','BL'),'10 letters');
select pg_temp.t('chi','asks for the House BL',format('select kl_request_release(%L,%L,%L)',pg_temp.g('ip2'),'pays every Friday, regular','BL'),''); select pg_temp.doors('ip2','local invoice is not made yet');
select pg_temp.t('chi','approves her own','with u as (update approvals set status=''Approved'', decided_by=''Chitra'' where entity_type=''do_release'' and status=''Pending'' returning 1) select 1/count(*) from u','Only an Admin'); 
select pg_temp.doors('ip2','local invoice is not made yet');
select pg_temp.t('sid','approves it','with u as (update approvals set status=''Approved'', decided_by=''Siddharth'', decided_at=now() where entity_type=''do_release'' and status=''Pending'' returning 1) select 1/count(*) from u','');
select pg_temp.doors('ip2','(open)');
select pg_temp.me('chi'); select case when p->>'what'='BL' and p->>'by' like 'Siddharth%' and p->>'reason'='pays every Friday, regular' and (p->>'at')::timestamptz>now()-interval '1 day' then 'PASS ' else 'FAIL ' end||'the card keeps '||coalesce(p::text,'nothing') from (select kl_release_state(pg_temp.g('ip2'))->'passes'->0 p) x;
select case when pg_temp.p('ip2','DO') like '%local invoice is not made yet%' then 'PASS ' else 'FAIL ' end||'the DO still waits ['||pg_temp.p('ip2','DO')||']';
select pg_temp.sign('ip2','Surrender');
select pg_temp.t('chi','issues the House BL of the import',format($q$update bls set bl_type='Surrender', status='Issued' where id=%L returning 'ok'$q$,pg_temp.g('bl_ip2')),'');
select pg_temp.t('chi','releases it',format('select kl_release_bl(%L)',pg_temp.g('bl_ip2')),'');
rollback;
