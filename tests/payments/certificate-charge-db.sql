-- 4064: a freight certificate made has its charge on an invoice; RKS and Kinetic, freight and NVOCC. On a LOCAL copy with 4064; everything rolls back.
begin;
\ir people.sql
insert into k_ select c || '_f', (select f.id from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.deleted_at is null and not coalesce(f.on_hold, false) and f.closed_at is null and f.reused_at is null and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by f.created_at desc limit 1) from unnest(array['rks', 'kinetic']) c;
insert into k_ select 'kinetic_b', b.id from public.bookings b where b.tenant_id = pg_temp.co('kinetic') and b.module = 'nvocc' and b.direction = 'Import' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not exists (select 1 from public.invoices i where i.booking_id = b.id) and not exists (select 1 from public.document_versions v where v.booking_id = b.id and v.doc_type = 'freight_cert') order by b.created_at desc limit 1;
insert into k_ select c || '_p', (select p.id from public.parties p where p.tenant_id = pg_temp.co(c) and coalesce(gstin, '') <> '' and coalesce(state, '') <> '' and not exists (select 1 from public.invoices i where i.party_id = p.id) order by created_at limit 1) from unnest(array['rks', 'kinetic']) c;
do $n$ begin if exists (select 1 from k_ where id is null) then raise exception 'FAIL nothing to test on: %', (select string_agg(name, ', ') from k_ where id is null); end if; end $n$;
alter table public.invoices disable trigger ab_guard_kyc_invoice; -- the KYC papers of the sample party are not the subject
delete from public.ff_doc_files where ff_shipment_id in (select id from k_) and slot = 'FREIGHT_CERT';
create or replace function pg_temp.mk(c text, bk text, lines jsonb, t text default 'local', old uuid default null) returns uuid language plpgsql as $$ begin
  return public.save_invoice(jsonb_strip_nulls(jsonb_build_object('id', old, 'doc_type', 'sales', 'booking_id', case when bk = 'b' then pg_temp.id(c || '_b') end, 'ff_shipment_id', case when bk = 'f' then pg_temp.id(c || '_f') end, 'party_id', pg_temp.id(c || '_p'), 'invoice_date', current_date, 'currency', 'INR', 'exchange_rate', 84, 'bill_type', t,
    'lines', (select jsonb_agg(jsonb_build_object('particulars', l ->> 0, 'item_id', (select i.id from public.invoice_items i where i.tenant_id = public.auth_tenant_id() and upper(i.name) = upper(l ->> 0) order by i.active desc limit 1), 'qty', 1, 'rate', l -> 1, 'currency', 'INR', 'ex_rate', 1, 'discount', 0, 'gst_rate', 18)) from jsonb_array_elements(lines) l)))); end $$;
create or replace function pg_temp.st(c text, bk text, i uuid default null) returns jsonb language sql as $$ select public.cert_charge_state(case when bk = 'f' then pg_temp.id(c || '_f') end, case when bk = 'b' then pg_temp.id(c || '_b') end, pg_temp.id(c || '_p'), i) $$;
create or replace function pg_temp.blocked(c text, bk text) returns boolean language sql security definer as $$ select case when bk = 'f' then public.rks_close_blockers(pg_temp.id(c || '_f'))::text else public._kl_close_state(pg_temp.id(c || '_b'))::text end ~ 'freight certificate charge is on no invoice' $$;
do $t$ declare c text; bk text; v uuid; w uuid; begin
  perform pg_temp.yes('the name of the line', public._is_cert_line('FREIGHT CERTIFICATE') and public._is_cert_line('Freight Certificate Charges') and not public._is_cert_line('OCEAN FREIGHT') and not public._is_cert_line('CERTIFICATE OF ORIGIN'));
  for c, bk in values ('rks', 'f'), ('kinetic', 'f'), ('kinetic', 'b') loop
    perform pg_temp.be('sud', c); perform pg_temp.eq(c || bk || ' no certificate', pg_temp.st(c, bk) - 'freight', '{"on": null, "last": null, "made": false}'::jsonb);
    perform pg_temp.back(); perform pg_temp.yes('closing is not held for it', not pg_temp.blocked(c, bk));
    set local session_replication_role = replica;
    if bk = 'f' then insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, kind, version, file_name, storage_path) values (pg_temp.co(c), pg_temp.id(c || '_f'), 'FREIGHT_CERT', 'upload', 1, 'TEST.pdf', 'TEST/' || c);
    else insert into public.document_versions (booking_id, doc_type, version, snapshot) values (pg_temp.id(c || '_b'), 'freight_cert', 1, '{"number":"TEST"}'); end if;
    set local session_replication_role = origin;
    perform pg_temp.yes('now it is', pg_temp.blocked(c, bk));
    if bk = 'b' then perform pg_temp.yes('not among the missing papers', public._kl_docs_missing(pg_temp.id('kinetic_b'))::text !~* 'freight cert'); end if;
    perform pg_temp.be('sud', c); perform pg_temp.yes('made, charged nowhere', (pg_temp.st(c, bk) ->> 'made')::boolean and pg_temp.st(c, bk) ->> 'on' is null);
    v := pg_temp.mk(c, bk, '[["DOCUMENTATION", 8450]]'); perform pg_temp.yes('the draft is saved', v is not null);
    perform pg_temp.no(format('select public.rks_invoice_approval_send(%L, ''Proforma'', ''TEST the agreed rate differs'')', v), 'Add the freight certificate charge');
    perform pg_temp.mk(c, bk, '[["DOCUMENTATION", 8450], ["FREIGHT CERTIFICATE", 0]]', 'local', v);
    perform pg_temp.no(format('select public.rks_invoice_approval_send(%L, ''Proforma'', ''TEST the agreed rate differs'')', v), 'has no amount'); perform pg_temp.back(); perform pg_temp.yes('no amount is no charge', pg_temp.blocked(c, bk)); perform pg_temp.be('sud', c);
    perform pg_temp.mk(c, bk, '[["DOCUMENTATION", 8450], ["FREIGHT CERTIFICATE", 1750]]', 'local', v);
    perform pg_temp.yes('any amount goes', public.rks_invoice_approval_send(v, 'Proforma', 'TEST the agreed rate differs') is not null);
    perform pg_temp.yes('charged on it, seen from another invoice', pg_temp.st(c, bk) ->> 'on' is not null and pg_temp.st(c, bk, v) ->> 'on' is null);
    perform pg_temp.eq('what this customer paid last', pg_temp.st(c, bk) #>> '{last,rate}', '1750.00'::text);
    perform pg_temp.back(); perform pg_temp.yes('closing no longer held', not pg_temp.blocked(c, bk)); perform pg_temp.be('sud', c);
    w := pg_temp.mk(c, bk, '[["DOCUMENTATION", 8450]]', 'additional_local'); perform pg_temp.yes('a second local invoice needs none', public.rks_invoice_approval_send(w, 'Proforma', 'TEST the agreed rate differs') is not null);
    perform pg_temp.back(); set local session_replication_role = replica; update public.invoices set status = 'Cancelled', cancelled_at = now() where id = v; set local session_replication_role = origin;
    perform pg_temp.yes('cancelled: owed again', pg_temp.blocked(c, bk));
    perform pg_temp.be('dha', c); perform pg_temp.yes('Dhananjay sees no amount', coalesce(pg_temp.st(c, bk) -> 'last', 'null') = 'null');
  end loop;
  perform pg_temp.be('sid', 'rks'); perform pg_temp.yes('another company''s booking gives nothing', public.cert_charge_state(pg_temp.id('kinetic_f')) is null and public.cert_charge_state(null, pg_temp.id('kinetic_b')) is null);
end $t$;
-- 4094: the freight invoice brings the charge at RKS, without a certificate
do $t$ declare c text; fr uuid; v uuid; w uuid; begin
  for c in values ('rks'), ('kinetic') loop
    perform pg_temp.back(); set local session_replication_role = replica;
    delete from public.ff_doc_files where ff_shipment_id = pg_temp.id(c || '_f') and slot = 'FREIGHT_CERT'; update public.invoices set status = 'Cancelled', cancelled_at = now() where ff_shipment_id = pg_temp.id(c || '_f'); set local session_replication_role = origin;
    perform pg_temp.be('sud', c); fr := pg_temp.mk(c, 'f', '[["DOCUMENTATION", 100]]'); v := pg_temp.mk(c, 'f', '[["DOCUMENTATION", 8450]]');
    perform pg_temp.back(); set local session_replication_role = replica; update public.invoices set bill_type = 'freight' where id = fr; set local session_replication_role = origin;
    perform pg_temp.be('sud', c); perform pg_temp.yes(c || ': a freight draft brings nothing', coalesce(pg_temp.st(c, 'f', v) -> 'freight', 'null') = 'null');
    perform pg_temp.back(); set local session_replication_role = replica; update public.invoices set doc_kind = 'Tax Invoice' where id = fr; set local session_replication_role = origin;
    perform pg_temp.be('sud', c);
    if c = 'kinetic' then
      perform pg_temp.yes('Kinetic follows the certificate only', coalesce(pg_temp.st(c, 'f', v) -> 'freight', 'null') = 'null' and public.rks_invoice_approval_send(v, 'Proforma', 'TEST the agreed rate differs') is not null);
    else
      perform pg_temp.yes('the freight invoice brings it', (pg_temp.st(c, 'f', v) #>> '{freight,must}')::boolean and not (pg_temp.st(c, 'f', v) ->> 'made')::boolean);
      perform pg_temp.no(format('select public.rks_invoice_approval_send(%L, ''Proforma'', ''TEST the agreed rate differs'')', v), 'has the freight invoice of this booking');
      w := pg_temp.mk(c, 'f', '[["DOCUMENTATION", 8450]]', 'additional_local'); perform pg_temp.yes('an additional one is not held', public.rks_invoice_approval_send(w, 'Proforma', 'TEST the agreed rate differs') is not null);
      perform pg_temp.mk(c, 'f', '[["DOCUMENTATION", 8450], ["FREIGHT CERTIFICATE", 1750]]', 'local', v);
      perform pg_temp.yes('with it, it goes', public.rks_invoice_approval_send(v, 'Proforma', 'TEST the agreed rate differs') is not null);
      perform pg_temp.back(); perform pg_temp.yes('closing is not held for it', not pg_temp.blocked(c, 'f'));
      set local session_replication_role = replica; update public.invoice_lines set rate = 0 where invoice_id = v and particulars ~* 'certificate'; set local session_replication_role = origin;
      perform pg_temp.be('sud', c); w := pg_temp.mk(c, 'f', '[["DOCUMENTATION", 8450]]'); perform pg_temp.yes('a second local one is not held', not (pg_temp.st(c, 'f', w) #>> '{freight,must}')::boolean and public.rks_invoice_approval_send(w, 'Proforma', 'TEST the agreed rate differs') is not null);
      perform pg_temp.back(); set local session_replication_role = replica; update public.invoices set party_id = pg_temp.id('kinetic_p') where id = fr; update public.invoices set status = 'Cancelled', cancelled_at = now() where ff_shipment_id = pg_temp.id('rks_f') and id <> fr; set local session_replication_role = origin;
      perform pg_temp.be('sud', c); perform pg_temp.yes('another customer''s freight invoice only offers it', pg_temp.st(c, 'f') #>> '{freight,must}' = 'false');
    end if;
  end loop;
end $t$;
rollback;
