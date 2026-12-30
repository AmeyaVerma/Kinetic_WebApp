-- 4054: GST 18% in total, credit notes after an Admin's yes, ocean freight on notes at the sell, closing. RKS and Kinetic. On a LOCAL copy with 4054; everything rolls back.
begin;
\ir people.sql
insert into k_ select c || '_f', (select f.id from public.ff_shipments f where f.tenant_id = pg_temp.co(c) and f.deleted_at is null and not coalesce(f.on_hold, false) and f.closed_at is null and f.reused_at is null and not exists (select 1 from public.invoices i where i.ff_shipment_id = f.id) order by f.created_at desc limit 1) from unnest(array['rks', 'kinetic']) c;
insert into k_ select c || '_p', (select id from public.parties where tenant_id = pg_temp.co(c) and coalesce(gstin, '') <> '' and coalesce(state, '') <> '' and gst_treatment is distinct from 'business_sez' order by created_at limit 1) from unnest(array['rks', 'kinetic']) c;
delete from public.ff_containers where ff_shipment_id in (select id from k_); delete from public.ff_agent_rates where ff_shipment_id in (select id from k_);
update public.ff_shipments set number_of_containers = '3', size_of_container = '20', container_type = 'GP' where id in (select id from k_);
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate) select pg_temp.co(split_part(k.name, '_', 1)), k.id, x.size_type, 'USD', 950, 11 from k_ k cross join lateral public.rks_booking_box_types(k.id) x where k.name like '%\_f';
insert into public.kyc_overrides (tenant_id, party_id, reason, granted_by, granted_by_name, expires_at) select pg_temp.co(split_part(k.name, '_', 1)), k.id, 'Test', p.id, 'Sample', now() + interval '30 days' from people_ p, k_ k where p.who = 'sid' and k.name like '%\_p'; -- KYC is not what is tested here
update public.company_settings set lut_number = null;
create or replace function pg_temp.mk(c text, item text, q numeric, rate numeric, gst numeric, cur text default 'INR', kind text default 'sales', against uuid default null, old uuid default null) returns uuid language plpgsql as $$ begin
  return public.save_invoice(jsonb_strip_nulls(jsonb_build_object('id', old, 'doc_type', kind, 'against_invoice_id', against, 'ff_shipment_id', pg_temp.id(c || '_f'), 'party_id', pg_temp.id(c || '_p'), 'invoice_date', current_date, 'currency', 'INR', 'exchange_rate', 84, 'bill_type', case when kind = 'sales' then 'local' end, 'note_reason', case when kind <> 'sales' then 'Rate correction' end,
    'lines', jsonb_build_array(jsonb_build_object('particulars', item, 'item_id', (select i.id from public.invoice_items i where i.tenant_id = public.auth_tenant_id() and upper(i.name) in (upper(item), 'DOCUMENTATION') order by upper(i.name) = upper(item) desc, i.active desc limit 1), 'qty', q, 'rate', rate, 'currency', cur, 'ex_rate', case when cur = 'INR' then 1 else 84 end, 'discount', 0, 'gst_rate', gst))))); end $$;
create or replace function pg_temp.settle(v uuid) returns void language sql security definer as $$ update public.invoices set doc_kind = 'Tax Invoice', status = 'Issued', locked_at = now(), tax_invoice_at = now(), invoice_no = 'T-' || left(v::text, 6) where id = v $$;
create or replace function pg_temp.kind(v uuid) returns boolean language sql security definer as $$ select locked_at is not null from public.invoices where id = v $$;
do $t$ declare c text; v uuid; n uuid; a uuid; b text[]; begin
  foreach c in array array['rks', 'kinetic'] loop
    -- GST
    perform pg_temp.be('sud', c);
    perform pg_temp.no(format('select pg_temp.mk(%L, ''DOCUMENTATION'', 1, 1000, 12)', c), 'GST is 18% in total'); perform pg_temp.no(format('select pg_temp.mk(%L, ''DOCUMENTATION'', 1, 1000, 5)', c), 'GST is 18% in total');
    perform pg_temp.no(format('select pg_temp.mk(%L, ''DOCUMENTATION'', 1, 1000, 0)', c), 'GST is 18% in total'); perform pg_temp.no(format('select pg_temp.mk(%L, ''DOCUMENTATION'', 1, 1000, 36)', c), 'GST is 18% in total');
    perform pg_temp.yes(c || ' reimbursed duty carries none', pg_temp.mk(c, 'REIMBURSEMENT OF CUSTOM DUTY', 1, 1000, 0) is not null);
    v := pg_temp.mk(c, 'DOCUMENTATION', 2, 5000, 18);
    perform pg_temp.back(); perform set_config('request.jwt.claims', '', true); set local session_replication_role = replica; perform pg_temp.settle(v); set local session_replication_role = origin;
    -- a note's ocean freight is the sell
    perform pg_temp.be('sud', c);
    perform pg_temp.no(format('select pg_temp.mk(%L, ''OCEAN FREIGHT CHARGES'', 1, 100, 18, ''USD'', ''credit_note'', %L)', c, v), 'sell');
    perform pg_temp.no(format('select pg_temp.mk(%L, ''OCEAN FREIGHT CHARGES'', 4, 950, 18, ''USD'', ''debit_note'', %L)', c, v), 'sell');
    perform pg_temp.yes(c || ' one container at the sell on a debit note', pg_temp.mk(c, 'OCEAN FREIGHT CHARGES', 1, 950, 18, 'USD', 'debit_note', v) is not null);
    -- a credit note waits for an Admin
    n := pg_temp.mk(c, 'DOCUMENTATION', 1, 1000, 18, 'INR', 'credit_note', v); perform public.set_note_reason(n, 'Rate correction', null);
    perform pg_temp.eq(c || ' not asked yet', public.credit_note_state(n), '{}'::jsonb);
    perform pg_temp.no(format('select public.create_tax_invoice(%L)', n), 'needs an Admin');
    perform public.request_note_approval(n, 'Rate correction'); perform pg_temp.eq(c || ' waits', public.credit_note_state(n) ->> 'status', 'Pending');
    perform pg_temp.no(format('select public.create_tax_invoice(%L)', n), 'needs an Admin');
    perform pg_temp.back(); select id into a from public.approvals where entity_type = 'invoice_note' and entity_id = n::text order by created_at desc limit 1;
    begin perform pg_temp.be('sud', c); update public.approvals set status = 'Approved', decided_by = 'x', decided_at = now() where id = a; if not found then raise exception 'not theirs to decide'; end if; exception when others then raise notice 'PASS staff cannot approve: %', sqlerrm; end;
    perform pg_temp.yes(c || ' still waits', public.credit_note_state(n) ->> 'status' = 'Pending');
    perform pg_temp.be('seema', c); update public.approvals set status = 'Approved', decided_by = 'Seema', decided_at = now() where id = a;
    perform pg_temp.be('sud', c); perform pg_temp.eq(c || ' approved', public.credit_note_state(n) ->> 'status', 'Approved');
    -- changed after the yes: asks again
    perform pg_temp.mk(c, 'DOCUMENTATION', 1, 2000, 18, 'INR', 'credit_note', v, n);
    perform pg_temp.eq(c || ' changed', public.credit_note_state(n) ->> 'status', 'Changed'); perform pg_temp.no(format('select public.create_tax_invoice(%L)', n), 'needs an Admin');
    perform pg_temp.mk(c, 'DOCUMENTATION', 1, 1000, 18, 'INR', 'credit_note', v, n);
    perform public.create_tax_invoice(n); perform pg_temp.yes(c || ' issued as approved', pg_temp.kind(n));
    -- an Admin's own
    perform pg_temp.be('sid', c); n := pg_temp.mk(c, 'DOCUMENTATION', 1, 500, 18, 'INR', 'credit_note', v); perform public.set_note_reason(n, 'Rate correction', null); perform public.create_tax_invoice(n); perform pg_temp.yes(c || ' an Admin issues at once', pg_temp.kind(n));
    -- closing
    perform pg_temp.back(); b := public.rks_close_blockers(pg_temp.id(c || '_f')); raise notice '% blockers: %', c, array_to_string(b, ' | ');
    perform pg_temp.yes(c || ' the purchase invoice is asked for', array_to_string(b, '|') ilike '%purchase invoice is not on the booking%'); perform pg_temp.yes(c || ' the freight invoice is asked for', array_to_string(b, '|') ilike '%freight invoice was never made%');
    perform pg_temp.back(); insert into public.sales_purchase_docs select (jsonb_populate_record(null::public.sales_purchase_docs, jsonb_build_object('id', gen_random_uuid(), 'tenant_id', pg_temp.co(c), 'ff_shipment_id', pg_temp.id(c || '_f'), 'uploaded_by', (select id from people_ where who = 'sud'), 'uploaded_by_name', 'Sample', 'kind', 'freight', 'path', 'x/' || c || '.pdf', 'file_name', 't.pdf', 'uploaded_at', now(), 'created_at', now()))).*;
    b := public.rks_close_blockers(pg_temp.id(c || '_f')); perform pg_temp.yes(c || ' the purchase invoice is there', array_to_string(b, '|') not ilike '%purchase invoice is not%');
  end loop;
  perform pg_temp.back();
  perform pg_temp.eq('sizes of the GST rule', array[public._gst_ok('HMF', 0, 'IGST', false), public._gst_ok('THC', 0, 'IGST', true), public._gst_ok('THC', 0, 'IGST', false), public._gst_ok('OCEAN FREIGHT', 5, 'IGST', false), public._gst_ok('THC', 0, 'ZERO_RATED_LUT', false)], array[true, true, false, true, true]);
end $t$;
rollback;
