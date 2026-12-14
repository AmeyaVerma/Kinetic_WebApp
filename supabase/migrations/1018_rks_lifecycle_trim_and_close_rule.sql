-- 1018 RKS lifecycle (Ameya, 14 Dec, with screenshots):
--   "also remove AGENT SOA FOR THE MONTH"
--   "remove 'rates set: sell buy' from lifecycle"
--   "Remove 'document checklist complete' from lifecycle"
--   "remove need of invoice and packing list for closing the booking, booking can be closed once Containers are empty returned
--    and the invoices are paid for" (his screenshot shows the arrival notice locked until Invoice and Packing list are in)
--   "except close shipment, and draft pushed to zoho books everything else should have multiple uploads option"
-- RKS ONLY. Kinetic and Fedrex keep every rule as it is (they have no lifecycle steps of their own today, and every function below
-- keeps its old behaviour outside RKS). Nothing in this file runs on live until Ameya says so.
--
-- 1. Steps switched off on RKS (active = false, the rows stay; ticks already made stay in the booking history):
--      Rates set: sell, buy, rebate (Admin approves)   imp_rates_set, exp_rates_set
--      Document checklist complete                       imp_doc_checklist
--      Agent SOA for the month                           imp_agent_soa, exp_agent_soa
--    Every RKS booking's progress (done / total, next step, stage) is worked out again, so the DSR, Bookings list and Next step
--    stop counting them.
-- 2. Invoice from rates (rks_approved_sell_lines): it waited for the "Rates set" step to be ticked. With that step switched off, it
--    waits only where a booking still has the step on its list (none on RKS after this file).
-- 3. Arrival notice: it was locked until MBL, HBL, Invoice and Packing list were in. Invoice and Packing list are no longer needed;
--    MBL and HBL still are.
-- 4. Closing (rks_close_blockers, used by both the "Close shipment" step and the Close booking button): an RKS booking closes once
--    its containers are empty returned (every container has its empty drop-off / empty return date, or that lifecycle step is ticked)
--    and its Tax Invoices and Debit Notes are paid. No longer needed on RKS: every other lifecycle step ticked, the mandatory
--    documents (MBL draft, HBL draft, MBL, HBL, DO, Freight certificate ...), an issued invoice, and (for the Close booking button)
--    the "Close shipment" step ticked. Ticking "Close shipment" stays Admin only (unchanged).
-- 5. Files on any step: a new kind of file, "Step file" (slot STEP_FILE, the step code kept in payload.step_code), so every RKS
--    step except "Close shipment" and "Draft pushed to Zoho Books" can hold any number of files. add_ff_step_file adds one, with
--    the same checks as a document upload (access tick, path, 15 MB, PDF/JPG/PNG/DOCX/XLSX). Uploads need no approval (1015).

-- 1. Switch the steps off ------------------------------------------------------------------------------------------------------
update public.lifecycle_steps st set active = false
 where public.is_rks_tenant(st.tenant_id) and st.active
   and st.code in ('imp_rates_set', 'exp_rates_set', 'imp_doc_checklist', 'imp_agent_soa', 'exp_agent_soa');

-- 2. Invoice from rates -------------------------------------------------------------------------------------------------------
create or replace function public.rks_approved_sell_lines(p_ff uuid)
 returns table(item_name text, sac_hsn text, quantity numeric, unit text, currency text, sell_rate numeric)
 language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  -- 1018: only a booking whose list still has the "Rates set" step waits for it
  if exists (select 1 from public.ff_steps_raw(p_ff) x where x.code in ('imp_rates_set', 'exp_rates_set'))
     and not exists (select 1 from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id
                      where k.ff_shipment_id = p_ff and k.unticked_at is null and st.code in ('imp_rates_set', 'exp_rates_set')) then
    raise exception 'The rates on this booking are not approved yet.' using errcode = 'restrict_violation';
  end if;
  return query select l.item_name, l.sac_hsn, l.quantity, l.unit, l.currency, l.sell_rate
                 from public.ff_rate_lines l where l.ff_shipment_id = p_ff and l.tenant_id = v_t order by l.created_at;
end $function$;

-- 3. Arrival notice: MBL and HBL only ------------------------------------------------------------------------------------------
create or replace function public.rks_arrival_missing(p_ff uuid)
 returns text[] language sql stable security definer set search_path to 'public' as $function$
  select array_remove(array[
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'MBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'MBL' end,
    case when exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = p_ff and d.slot = 'HBL' and d.deleted_at is null and coalesce(d.status, '') <> 'Superseded') then null else 'HBL' end
  ], null)
$function$;

-- 4. Closing ------------------------------------------------------------------------------------------------------------------
create or replace function public.rks_close_blockers(p_ff uuid)
 returns text[] language plpgsql stable security definer set search_path to 'public' as $function$
declare v text[] := '{}'; s public.ff_shipments%rowtype; v_n int; v_back int; v_step boolean; v_unpaid text;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return v; end if;
  select count(*), count(*) filter (where case when s.booking_type = 'Export' then c.empty_return_on else c.empty_dropoff_on end is not null)
    into v_n, v_back from public.ff_containers c where c.ff_shipment_id = p_ff;
  v_step := exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id
                     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and st.code in ('imp_empty_drop', 'exp_empty_return'));
  if not v_step and (v_n = 0 or v_back < v_n) then
    v := v || case when v_n = 0 then 'the containers are not marked empty returned (no containers on the booking yet)'
                   else format('the containers are not all empty returned (%s of %s)', v_back, v_n) end;
  end if;
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'draft ' || i.doc_kind) || case when coalesce(i.status, '') = 'Draft' then ' (draft)' else '' end, ', ' order by i.created_at)
    into v_unpaid
    from public.invoices i
   where i.ff_shipment_id = p_ff and i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;
  return v;
end $function$;
revoke all on function public.rks_close_blockers(uuid) from public, anon;
grant execute on function public.rks_close_blockers(uuid) to authenticated;

create or replace function public.booking_close_blockers(p_ff uuid)
 returns text[] language plpgsql stable security definer set search_path to 'public' as $function$
declare v text[] := '{}'; v_unpaid text;
begin
  -- 1018: on RKS, empty returned + invoices paid
  if public.is_rks_tenant((select s.tenant_id from public.ff_shipments s where s.id = p_ff)) then return public.rks_close_blockers(p_ff); end if;
  if not exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) then
    v := v || 'the last lifecycle step "Close shipment" is not ticked'::text;
  end if;
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'draft ' || i.doc_kind) || case when coalesce(i.status, '') = 'Draft' then ' (draft)' else '' end, ', ' order by i.created_at)
    into v_unpaid
    from public.invoices i
   where i.ff_shipment_id = p_ff and i.deleted_at is null and i.doc_kind in ('Tax Invoice', 'Debit Note') and coalesce(i.status, '') <> 'Cancelled'
     and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;
  return v;
end $function$;

create or replace function public.tick_ff_step(p_ff uuid, p_step uuid, p_date date, p_note text)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_me text; v_prev date; v_prev_name text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date; v_date date; v_open int; v_paid boolean; v_note text; v_missing text[]; v_rks boolean;
begin
  if not public.acc_gate('rb.lifecycle.use', false) then raise exception 'You do not have access to tick a lifecycle step. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is null then raise exception 'Choose Import or Export on the booking first.' using errcode = 'restrict_violation'; end if;
  v_rks := public.is_rks_tenant(s.tenant_id);
  select * into st from public.ff_steps_for(p_ff) where id = p_step;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and unticked_at is null) then
    raise exception 'That step is already ticked or skipped.' using errcode = 'restrict_violation';
  end if;
  if p_date is null then raise exception 'Type the Date done. Nothing fills itself.' using errcode = 'check_violation'; end if;
  v_date := p_date;
  select t.done_on, t.step_name into v_prev, v_prev_name from public.ff_lifecycle_ticks t join public.ff_steps_for(p_ff) x on x.id = t.step_id
   where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and x.seq < st.seq order by x.seq desc limit 1;
  if v_prev is not null and v_date < v_prev and coalesce(trim(p_note), '') = '' then
    raise exception 'This date is earlier than "%" (%). Write the reason in the note to continue.', v_prev_name, to_char(v_prev, 'DD-Mon-YYYY') using errcode = 'check_violation';
  end if;
  v_note := nullif(trim(coalesce(p_note, '')), '');
  -- 1018: on RKS "Close shipment" needs only the containers empty returned and the invoices paid
  if st.is_closing and v_rks then
    v_missing := public.rks_close_blockers(p_ff);
    if coalesce(array_length(v_missing, 1), 0) > 0 then
      raise exception 'The shipment cannot be closed yet: %.', array_to_string(v_missing, '; ') using errcode = 'restrict_violation';
    end if;
  end if;
  if st.is_closing and not v_rks then
    select count(*) into v_open from public.ff_steps_raw(p_ff) x
     where not x.is_closing and not x.optional and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = x.id and t.unticked_at is null);
    if v_open > 0 then raise exception 'The last step can be ticked only when every other step is done or skipped (% still open).', v_open using errcode = 'restrict_violation'; end if;
    v_missing := public.ff_missing_mandatory(p_ff);
    if coalesce(array_length(v_missing, 1), 0) > 0 then
      if public.auth_role() = 'admin' and v_note is not null then v_note := 'Admin override, documents missing: ' || array_to_string(v_missing, ', ') || '. Reason: ' || v_note;
      else raise exception 'The shipment cannot be closed: these documents are missing: %. Upload them on the Documents tab. An Admin can close it with a reason.', array_to_string(v_missing, ', ') using errcode = 'restrict_violation'; end if;
    end if;
  end if;
  declare v_inv boolean;
  begin
    if public.ff_rules_tenant(s.tenant_id) and auth.uid() is not null then
      v_inv := exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.tenant_id = s.tenant_id and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
                         and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft'));
      if st.name ilike '%invoice raised%' and not v_inv then
        raise exception 'No invoice has been issued for this booking yet. Issue the invoice first, then tick this step.' using errcode = 'restrict_violation';
      end if;
      if st.is_closing and not v_rks and not v_inv and not (public.auth_role() = 'admin' and length(trim(coalesce(p_note, ''))) > 0) then
        raise exception 'This booking has no issued invoice, so it cannot be closed. An Admin can close it with a reason in the note.' using errcode = 'restrict_violation';
      end if;
    end if;
  end;
  if s.hazmat_status = 'Haz' and coalesce(trim(s.msds_path), '') = '' and st.code in ('imp_request', 'exp_line_confirmed') then
    raise exception 'Hazardous cargo needs the MSDS PDF attached (with the UN number and IMO class) before this step.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, date_reason, ticked_by, ticked_by_name)
  values (s.tenant_id, p_ff, p_step, st.name, s.booking_type, v_date, v_note, case when v_prev is not null and v_date < v_prev then trim(p_note) end, auth.uid(), coalesce(v_me, 'Staff'));
  if st.code is not null then
    insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name)
    values (s.tenant_id, p_ff, st.code, v_date, coalesce(v_me, 'Staff'))
    on conflict (ff_shipment_id, step_code) do update
      set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
      where public.ff_step_dates.step_date is distinct from excluded.step_date;
  end if;
  perform public.ff_recompute_lifecycle(p_ff);
end $function$;

-- 5. Step files ---------------------------------------------------------------------------------------------------------------
alter table public.ff_doc_files drop constraint if exists ff_doc_files_slot_check;
alter table public.ff_doc_files add constraint ff_doc_files_slot_check check (slot = any (array['MBL', 'HBL', 'VGM', 'CLP', 'SHIPPING_BILL', 'DO', 'CAN',
  'FREIGHT_CERT', 'OFFLOADING_LETTER', 'CI_PL', 'SI', 'MSDS', 'AWB', 'HBL_DRAFT', 'DO_REQUEST', 'JOB_ORDER', 'MBL_DRAFT', 'LEO', 'BOOKING_COPY', 'PRE_ALERT',
  'LINE_FREIGHT_INV', 'LINE_LOCAL_INV', 'CUST_FREIGHT_INV', 'CUST_LOCAL_INV', 'PAYMENT_PROOF', 'BOOKING_REQUEST_MAIL', 'INSURANCE_CERT', 'COO', 'PHYTO_CERT',
  'LC', 'CRO_FILE', 'STEP_FILE']::text[]));

create or replace function public.add_ff_step_file(p_ff uuid, p_step_code text, p_path text, p_name text, p_size bigint, p_type text)
 returns integer language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; v_ver int; v_me text; v_ext text; v_name text;
begin
  if not public.acc_gate('rb.documents.upload.use', false) then raise exception 'You do not have access to upload documents. Ask an Admin to tick it.' using errcode = 'insufficient_privilege';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_rks_tenant(s.tenant_id) then raise exception 'Files on a lifecycle step are for RKS bookings.' using errcode = 'restrict_violation'; end if;
  select * into st from public.ff_steps_for(p_ff) x where x.code = p_step_code limit 1;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if st.is_closing or st.code in ('imp_zoho_draft', 'exp_zoho_draft') then raise exception 'This step does not take files.' using errcode = 'restrict_violation'; end if;
  if p_path not like public.auth_tenant_id()::text || '/' || p_ff::text || '/STEP_FILE/%' then raise exception 'That file path is not allowed.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_size, 0) > 15728640 then raise exception 'A file can be at most 15 MB.' using errcode = 'check_violation'; end if;
  if coalesce(p_type, '') not in ('application/pdf','image/jpeg','image/png',
       'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') then
    raise exception 'Only PDF, JPG, PNG, DOCX or XLSX files can be uploaded.' using errcode = 'check_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v_ver from public.ff_doc_files where ff_shipment_id = p_ff and slot = 'STEP_FILE';
  select name into v_me from public.profiles where id = auth.uid();
  v_ext := lower(substring(coalesce(p_name, '') from '\.([A-Za-z0-9]{1,5})$'));
  v_name := regexp_replace(s.ref, '[^A-Za-z0-9]+', '-', 'g') || '_' || p_step_code || '_' || v_ver || case when v_ext is not null then '.' || v_ext else '' end;
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, content_type, size_bytes, storage_path, uploaded_by, uploaded_by_name, payload)
  values (s.tenant_id, p_ff, 'STEP_FILE', v_ver, 'upload', 'Uploaded', v_name, p_type, p_size, p_path, auth.uid(), coalesce(v_me, 'Staff'),
          jsonb_build_object('step_code', p_step_code, 'original_name', p_name));
  return v_ver;
end $function$;
revoke all on function public.add_ff_step_file(uuid, text, text, text, bigint, text) from public, anon;
grant execute on function public.add_ff_step_file(uuid, text, text, text, bigint, text) to authenticated;

-- 6. Work every RKS booking's progress out again (the switched-off steps no longer count) -------------------------------------
do $$
declare r record;
begin
  for r in select s.id from public.ff_shipments s where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null loop
    perform public.ff_recompute_lifecycle(r.id);
  end loop;
end $$;
