/* Siddharth, 23 Dec: the TDS declaration can be uploaded for every invoice, RKS and Kinetic. A freight booking keeps it on the booking (1520); a Kinetic NVOCC invoice and an invoice with no booking keep it here. */
alter table public.invoices add column if not exists tds_letter jsonb;

create or replace function public.add_invoice_tds_letter(p_invoice uuid, p_path text, p_name text, p_size bigint, p_type text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare i public.invoices%rowtype; v_t uuid := public.auth_tenant_id(); v_me text;
begin
  if not public.acc_gate('acc.receipts.use', public.can_write_accounts()) then raise exception 'Only Finance and Admin can upload the TDS declaration here.' using errcode = 'insufficient_privilege'; end if;
  select * into i from public.invoices where id = p_invoice and tenant_id = v_t and type = 'AR' and deleted_at is null for update;
  if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
  if i.ff_shipment_id is not null then raise exception 'This invoice is on a freight booking: the declaration goes on the booking.' using errcode = 'restrict_violation'; end if;
  if p_path not like v_t::text || '/receipts/tds-letters/' || i.id::text || '/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from storage.objects where bucket_id = 'ff-doc-files' and name = p_path) then raise exception 'That file has not been uploaded.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_size, 0) > 15728640 then raise exception 'A file can be at most 15 MB.' using errcode = 'check_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf', 'image/jpeg', 'image/png') then raise exception 'Only PDF, JPG or PNG files can be uploaded.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.invoices set tds_letter = jsonb_build_object('id', gen_random_uuid(), 'name', left(coalesce(p_name, 'TDS declaration'), 200), 'path', p_path, 'at', now(), 'by', coalesce(v_me, 'Staff')) where id = i.id;
end $$;
revoke all on function public.add_invoice_tds_letter(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.add_invoice_tds_letter(uuid, text, text, bigint, text) to authenticated;

do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public._tds_letter_in(uuid,uuid,uuid)'::regprocedure);
  n := replace(d, 'and d.doc_type = ''TDS_LETTER''))', 'and d.doc_type = ''TDS_LETTER''))
      or (p_booking is not null and exists (select 1 from public.invoices i where i.tenant_id = p_tenant and i.booking_id = p_booking and i.tds_letter is not null and i.deleted_at is null))');
  if n = d then raise exception 'letter_in not matched'; end if; execute n;

  d := pg_get_functiondef('public.tds_letter_status(uuid,uuid)'::regprocedure);
  n := replace(d, '  if public.can_read_invoices() then', '  if v_letter is null and p_booking is not null then
    select i.tds_letter into v_letter from public.invoices i where i.tenant_id = v_t and i.booking_id = p_booking and i.tds_letter is not null and i.deleted_at is null order by i.tds_letter ->> ''at'' desc limit 1;
  end if;
  if public.can_read_invoices() then');
  if n = d then raise exception 'status not matched'; end if; execute n;

  d := pg_get_functiondef('public._rks_pay_missing(uuid)'::regprocedure);
  n := replace(d, 'if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id) then', 'if public._tds_letter_pending(i.tenant_id, i.ff_shipment_id, i.booking_id)
     or (i.ff_shipment_id is null and i.booking_id is null and i.tds_letter is null and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null and r.tds_amount > 0)) then');
  if n = d then raise exception 'missing not matched'; end if; execute n;

  d := pg_get_functiondef('public.rks_tax_invoice_check(uuid)'::regprocedure);
  n := replace(d, '''letter_in'', public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id)', '''letter_in'', i.tds_letter is not null or public._tds_letter_in(i.tenant_id, i.ff_shipment_id, i.booking_id)');
  if n = d then raise exception 'check not matched'; end if; execute n;
end $m$;

do $t$
declare sud uuid := 'be7d3715-3883-4584-82d2-323e96d64cc8'; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v uuid; p text; j jsonb; e text; f uuid;
begin
  begin
    update public.profiles set active_tenant_id = t where id = sud;
    perform set_config('request.jwt.claims', json_build_object('sub', sud, 'role', 'authenticated')::text, true);
    v := public.save_invoice(jsonb_build_object('doc_type', 'sales', 'party_id', '3efbe0fe-704d-442a-a165-d265059eb3a4', 'invoice_date', current_date, 'currency', 'INR', 'lines', jsonb_build_array(jsonb_build_object('particulars', 'Test', 'qty', 1, 'rate', 1000, 'currency', 'INR', 'gst_rate', 18))));
    perform public.record_receipt(v, current_date, 1160, 'Bank transfer', 'UTRTEST', 20, '', t || '/receipts/' || v || '/a.pdf', 'a.pdf', null);
    if not (public._rks_pay_missing(v) = array['TDS declaration pending']) then raise exception 'T1 %', public._rks_pay_missing(v); end if;
    p := t || '/receipts/tds-letters/' || v || '/1-a.pdf';
    begin perform public.add_invoice_tds_letter(v, p, 'a.pdf', 10, 'application/pdf'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'That file has not%' then raise exception 'T2 %', e; end if;
    insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', p, sud::text);
    perform public.add_invoice_tds_letter(v, p, 'a.pdf', 10, 'application/pdf');
    if cardinality(public._rks_pay_missing(v)) <> 0 then raise exception 'T3 %', public._rks_pay_missing(v); end if;
    if not (public.rks_tax_invoice_check(v) ->> 'letter_in')::boolean then raise exception 'T4'; end if;
    -- a freight invoice keeps using the booking
    select id into f from public.invoices where tenant_id = t and ff_shipment_id is not null and type = 'AR' and deleted_at is null limit 1;
    begin perform public.add_invoice_tds_letter(f, p, 'a.pdf', 10, 'application/pdf'); e := 'allowed'; exception when others then e := sqlerrm; end; if e not like 'This invoice is on a freight booking%' then raise exception 'T5 %', e; end if;
    -- Kinetic NVOCC, as Sudarshan
    update public.profiles set active_tenant_id = k where id = sud;
    select id into v from public.invoices where tenant_id = k and booking_id is not null and type = 'AR' and deleted_at is null and tds_letter is null limit 1;
    if v is not null then
      p := k || '/receipts/tds-letters/' || v || '/1-a.pdf';
      insert into storage.objects (bucket_id, name, owner_id) values ('ff-doc-files', p, sud::text);
      perform public.add_invoice_tds_letter(v, p, 'a.pdf', 10, 'application/pdf');
      j := public.tds_letter_status(null, (select booking_id from public.invoices where id = v));
      if j -> 'letter' ->> 'path' is null then raise exception 'T6 %', j; end if;
    else raise notice 'no kinetic nvocc invoice to test'; end if;
    raise exception 'TESTS_OK';
  exception when others then
    if sqlerrm <> 'TESTS_OK' then raise; end if;
  end;
end $t$;
