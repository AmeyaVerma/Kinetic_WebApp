-- 3404 DATA (F79, F104, F105, F106, F107). Exact records, RKS only (tenant 1aca8f16-a17c-4a99-96a9-a67302d0a430). Run after 3400, 3402 and 3403. Nothing is deleted:
-- a file only changes its row, and keeps on itself the row it came from. A record that no longer stands as written here is left alone and named in a notice.
--
-- F105, a bank's payment advice filed as the TDS declaration: TDS_LETTER -> PAYMENT_PROOF. Proof: the bank's own file name, <number>_ADVICE_PAYMENT_SUCCESS.pdf, and one
--   file of 15,918 bytes on five bookings.
--   3c598137 on 000009 · bdeb3465 on 000011 · ccb95331 on 000012 · 045f9cc7 on 000013 · ae4e4c95 on 000015 · 282580ed on 000016
-- F106, a draft filed as the final BL. Proof: the text the BL reader kept from the file itself prints DRAFT; checked again below, and a file whose text does not is left.
--   HBL -> HBL_DRAFT: a0ef9cee on 000011 · 705daaa6 on 000012 · 362f46ae on 000013 · ab0d3c5a on 000047.  MBL -> MBL_DRAFT: c6598096 on 000047
--   (000007, 000008, 000015 and 000016 are drafts by name only: a person decides.)
-- F107, the wrong row:
--   000030 SI -> MBL_DRAFT 961bd31b and SI -> HBL_DRAFT 5526434a. Proof: the same name and the same size stand in those two rows already; checked again below.
--   BOOKING_REQUEST_MAIL -> BOOKING_COPY, the line's Global_Booking_Confirmation_EBKG...: d35c20ca on 000019 · b262a28b on 000021 · a3459df9 on 000026 · aecf287a on 000027 · b7c8f4ad on 000044. Proof: the line's own file name, not typed by a person
--   (OFFLOAD.pdf in the DO row of 000009 has a name typed by a person, so it is not proof; 000046; release order 580119 on both 000006 and 000007: a person decides.)
-- F79, the newest stored check of each current MBL is scored again without the questions an MBL cannot answer; unread "MBL check ... delivery agent is not RKS" bells are
--   marked read, or say only what really differs; BL check mails still Queued (never sent, no sender) become Expired, so they do not go out one day. Old values are kept in public._data_before_3404.
-- F104, "Payment received" comes off where an invoice is unpaid: 000008, 000010, 000011, 000012, 000040, 000042 (all ticked by Invoicing on 19 Dec). A booking paid since is left.
create table if not exists public._data_before_3404 (kind text not null, id uuid not null, was jsonb not null, primary key (kind, id));
alter table public._data_before_3404 enable row level security;
revoke all on public._data_before_3404 from public, anon, authenticated;

do $x$
declare c constant uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; e text[]; f public.ff_doc_files%rowtype; v_ref text; v_ok boolean; r record; v jsonb; v_cons text; v_rks boolean; d int; n int;
begin
  insert into public._data_before_3404 select 'bell', x.id, jsonb_build_object('title', x.title, 'body', x.body, 'at', now()) from public.notifications x
   where x.tenant_id = c and x.type = 'bl_check' and x.read_at is null on conflict do nothing;
  foreach e slice 1 in array array[
    ['3c598137-c94e-4365-8469-38fabcde5f5e', 'RKSF2627000009', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'], ['bdeb3465-8bd6-4c98-a228-8bcc8947f412', 'RKSF2627000011', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'],
    ['ccb95331-9a85-4ea1-a757-33bd74cfaac4', 'RKSF2627000012', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'], ['045f9cc7-9225-4738-9a03-0775db688ad7', 'RKSF2627000013', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'],
    ['ae4e4c95-4690-4d9d-bf58-3107c8fc5526', 'RKSF2627000015', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'], ['282580ed-e4be-4de2-8e63-5812429ed37e', 'RKSF2627000016', 'TDS_LETTER', 'PAYMENT_PROOF', 'name'],
    ['a0ef9cee-16b3-49bb-abe4-1fbf40afdf75', 'RKSF2627000011', 'HBL', 'HBL_DRAFT', 'text'], ['705daaa6-5000-432c-93b5-6d493e330bac', 'RKSF2627000012', 'HBL', 'HBL_DRAFT', 'text'],
    ['362f46ae-d834-4476-a675-d7123a98da15', 'RKSF2627000013', 'HBL', 'HBL_DRAFT', 'text'], ['ab0d3c5a-3a64-4cd1-9624-2398c0f13023', 'RKSF2627000047', 'HBL', 'HBL_DRAFT', 'text'],
    ['c6598096-90e4-4356-bd5f-3931cb54439d', 'RKSF2627000047', 'MBL', 'MBL_DRAFT', 'text'],
    ['961bd31b-b2ed-4786-9ef4-191e1ef9198e', 'RKSF2627000030', 'SI', 'MBL_DRAFT', 'same'], ['5526434a-ed9f-4930-b74d-e458d3d1fc6e', 'RKSF2627000030', 'SI', 'HBL_DRAFT', 'same'],
    ['d35c20ca-d5b4-43a1-a557-f9cd33bedb5f', 'RKSF2627000019', 'BOOKING_REQUEST_MAIL', 'BOOKING_COPY', 'name'], ['b262a28b-d789-4c54-a331-f53ee87c280b', 'RKSF2627000021', 'BOOKING_REQUEST_MAIL', 'BOOKING_COPY', 'name'],
    ['a3459df9-e49c-46a8-8e52-6c7a5cdfa619', 'RKSF2627000026', 'BOOKING_REQUEST_MAIL', 'BOOKING_COPY', 'name'], ['aecf287a-0c67-4361-86f0-e74a32ac1d09', 'RKSF2627000027', 'BOOKING_REQUEST_MAIL', 'BOOKING_COPY', 'name'],
    ['b7c8f4ad-7584-4ca9-b533-975aa864c152', 'RKSF2627000044', 'BOOKING_REQUEST_MAIL', 'BOOKING_COPY', 'name']
  ] loop
    select * into f from public.ff_doc_files where id = e[1]::uuid and tenant_id = c;
    select ref into v_ref from public.ff_shipments where id = f.ff_shipment_id;
    v_ok := f.id is not null and v_ref = e[2] and f.slot = e[3] and f.deleted_at is null and case e[5]
      when 'name' then f.storage_path ~ '(ADVICE_PAYMENT_SUCCESS|Global_Booking_Confirmation_EBKG\d+)\.pdf$'
      when 'same' then exists (select 1 from public.ff_doc_files o where o.ff_shipment_id = f.ff_shipment_id and o.slot = e[4] and o.deleted_at is null and o.id <> f.id and o.size_bytes = f.size_bytes
                                  and regexp_replace(o.storage_path, '^.*/\d+-', '') = regexp_replace(f.storage_path, '^.*/\d+-', ''))
      else coalesce((select k.read ->> '_text' ~* '\mDRAFT\M(?!\s+SURVEY)' from public.bl_checks k where k.doc_file_id = f.id order by k.created_at desc limit 1), false) end;
    if not v_ok then raise notice '3404: % (% on %) is not as written, left alone', e[1], e[3], e[2]; continue; end if;
    insert into public._data_before_3404 values ('file', f.id, to_jsonb(f)) on conflict do nothing;
    perform public._doc_move(f.id, e[4], 'Filed under the wrong document (3404)', 'Correction');
  end loop;

  -- F79: the newest check of each current MBL
  for r in select distinct on (k.doc_file_id) k.*, s.booking_type from public.bl_checks k join public.ff_doc_files x on x.id = k.doc_file_id join public.ff_shipments s on s.id = k.ff_shipment_id
            where k.tenant_id = c and k.slot = 'MBL' and x.slot = 'MBL' and x.deleted_at is null and s.deleted_at is null order by k.doc_file_id, k.created_at desc loop
    if not exists (select 1 from jsonb_array_elements(r.results) y where y ->> 'field' in ('delivery_agent', 'origin_agent')) then continue; end if;
    select coalesce(jsonb_agg(y), '[]'::jsonb) into v from jsonb_array_elements(r.results) y where y ->> 'field' not in ('shipper', 'consignee', 'notify_party', 'delivery_agent', 'origin_agent');
    v_cons := r.read ->> 'consignee'; v_rks := null;
    if r.booking_type = 'Import' then
      v_rks := case when public._bl_norm(v_cons) is null then null else public._bl_tight(v_cons) like '%RKSGLOBAL%' end;
      v := v || jsonb_build_object('field', 'consignee', 'label', 'Consignee (must be RKS Global Logistics)', 'bl', v_cons, 'booking', 'RKS Global Logistics',
                                   'status', case when v_rks is null then 'unreadable' when v_rks then 'match' else 'differs' end);
    end if;
    select count(*) filter (where y ->> 'status' = 'differs'), count(*) filter (where y ->> 'status' = 'unreadable') into d, n from jsonb_array_elements(v) y;
    insert into public._data_before_3404 values ('check', r.id, jsonb_build_object('results', r.results, 'mismatches', r.mismatches, 'unreadable', r.unreadable, 'delivery_agent_ok', r.delivery_agent_ok, 'status', r.status)) on conflict do nothing;
    update public.bl_checks set results = v, mismatches = d, unreadable = n, delivery_agent_ok = v_rks, status = case when d > 0 then 'mismatch' when n > 0 then 'unreadable' else 'ok' end where id = r.id;
  end loop;
  -- a false title may stand over a real difference (another vessel or port): those who get this bell keep one unread bell that says only that; the rest are read
  for r in select distinct s.id from public.notifications x join public.ff_shipments s on x.link = '/freight/' || s.id || '?tab=documents'
            where x.tenant_id = c and x.type = 'bl_check' and x.read_at is null and x.title like 'MBL check:%delivery agent is not RKS' loop
    perform public._bl_bell_refresh(c, r.id);
  end loop;
  delete from public._data_before_3404 b using public.notifications x where b.kind = 'bell' and x.id = b.id and x.read_at is null and x.title = b.was ->> 'title' and x.body = b.was ->> 'body';
  insert into public._data_before_3404 select 'mail', x.id, jsonb_build_object('status', x.status) from public.notification_outbox x where x.tenant_id = c and x.event_type = 'bl_check' and x.status = 'Queued' on conflict do nothing;
  update public.notification_outbox set status = 'Expired' where id in (select b.id from public._data_before_3404 b where b.kind = 'mail') and status = 'Queued';

  -- F104
  for r in select s.id, s.ref from public.ff_shipments s where s.tenant_id = c and s.deleted_at is null and s.ref = any (array['RKSF2627000008', 'RKSF2627000010', 'RKSF2627000011', 'RKSF2627000012', 'RKSF2627000040', 'RKSF2627000042']) order by s.ref loop
    if public._rks_open_sales(r.id) is null then raise notice '3404: % has no unpaid invoice any more, left alone', r.ref; continue; end if;
    insert into public._data_before_3404 select 'tick', t.id, '{}'::jsonb from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = r.id and st.code in ('imp_payment', 'exp_payment') and t.unticked_at is null on conflict do nothing;
    perform public._rks_money_steps_sync(r.id);
  end loop;
end $x$;
