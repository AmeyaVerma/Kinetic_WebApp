-- 0273 (R5b, 8 Dec 2026): the functions behind the new lifecycle screens (spec sections 6.3, 6.5, 7, 9). Needs 0272.
--  A. save_ff_step(): set or change the date (and note / choice / UTR) of a step WITHOUT ticking it. Version check = no silent overwrite. Editing the date of a ticked step moves the tick's date too.
--     The Key-dates column that still exists for that step is kept equal (until R5f drops them).
--  B. set_ff_container_dates(): one container-wise date for one or many containers (set for all, bulk, paste). A cell changed by someone else since it was read is refused.
--     When every container has the date the step ticks itself ("Container dates"); when one is removed an automatic tick is removed again.
--  C. Closing (import 24 / export 22): the mandatory documents must be in the shared store. Missing ones are named; an Admin can close anyway with a typed reason, saved in the tick note (History).
--  D. Invoicing feeds steps: an issued customer invoice ticks its step with the invoice date; receipts set the Payment date and tick it only when the balance is zero.
--     ff_payment_summary() gives step 23 its total / received / balance (only with the Invoice-steps permission).
--  E. A file uploaded into a step's document slot sets that step's date to today if it has none (the date can be changed; no tick is made).

------------------------------------------------------------ helpers
create or replace function public.ff_keydate_col(p_type text, p_code text) returns text
language sql immutable as $$
  select case when p_type = 'Import' then case p_code
      when 'imp_request' then 'dsr_booking_request_sent' when 'imp_booking_confirmed' then 'dsr_booking_confirmed'
      when 'imp_si_draft' then 'dsr_si_draft' when 'imp_si_confirmed' then 'dsr_si_confirmed'
      when 'imp_bl_confirm' then 'dsr_blfinal_confirmed' when 'imp_on_board' then 'dsr_on_board'
      when 'imp_discharged' then 'dsr_actual_arrival' when 'imp_job_order' then 'dsr_cfs_nomination'
      when 'imp_odex' then 'dsr_odex' when 'imp_port_out' then 'dsr_port_out' when 'imp_empty_drop' then 'dsr_empty_dropoff' end
    when p_type = 'Export' then case p_code
      when 'exp_request' then 'dsr_booking_request_sent' when 'exp_line_confirmed' then 'dsr_booking_confirmed'
      when 'exp_empty_pickup' then 'dsr_empty_pickup' when 'exp_si' then 'dsr_si_draft' when 'exp_sailed' then 'dsr_on_board'
      when 'exp_bl_draft' then 'dsr_bl_draft' when 'exp_bl_approved' then 'dsr_bl_confirm' end
  end
$$;

-- internal: tick a step by code (no role check; used by the container, invoice and upload hooks)
create or replace function public.ff_auto_tick(p_ff uuid, p_code text, p_date date, p_by text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null then return; end if;
  select * into st from public.ff_steps_raw(p_ff) where code = p_code;
  if not found then return; end if;
  if not exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = st.id and unticked_at is null) then
    insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, note, ticked_by_name)
    values (s.tenant_id, p_ff, st.id, st.name, s.booking_type, p_date, null, p_by);
  end if;
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, updated_by_name)
  values (s.tenant_id, p_ff, p_code, p_date, p_by)
  on conflict (ff_shipment_id, step_code) do update
    set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
    where public.ff_step_dates.step_date is distinct from excluded.step_date;
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.ff_auto_tick(uuid, text, date, text) from public, anon, authenticated;

create or replace function public.ff_auto_untick(p_ff uuid, p_code text, p_by text, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare st public.lifecycle_steps%rowtype;
begin
  select * into st from public.ff_steps_raw(p_ff) where code = p_code;
  if not found then return; end if;
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by_name = p_by, untick_reason = p_reason
   where ff_shipment_id = p_ff and step_id = st.id and unticked_at is null and ticked_by_name = p_by;
  perform public.ff_recompute_lifecycle(p_ff);
end $$;
revoke all on function public.ff_auto_untick(uuid, text, text, text) from public, anon, authenticated;

------------------------------------------------------------ A. save_ff_step
create or replace function public.save_ff_step(p_ff uuid, p_code text, p_date date, p_note text, p_expected integer, p_extra jsonb default '{}'::jsonb) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; st public.lifecycle_steps%rowtype; cur public.ff_step_dates%rowtype; v_me text; v_ver int; v_col text;
        v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can change a lifecycle step.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  select * into st from public.ff_steps_for(p_ff) where code = p_code;
  if not found then raise exception 'That step is not on this booking''s list.' using errcode = 'restrict_violation'; end if;
  if p_date is not null and p_date > v_today and p_code not in ('imp_pol_eta', 'exp_etd_vessel') then raise exception 'The date cannot be in the future.' using errcode = 'check_violation'; end if;
  select * into cur from public.ff_step_dates where ff_shipment_id = p_ff and step_code = p_code;
  if coalesce(cur.version, 0) is distinct from coalesce(p_expected, 0) then
    raise exception 'Someone saved this step since you opened it. Reload the booking and apply your change again.' using errcode = 'serialization_failure';
  end if;
  if p_date is null and exists (select 1 from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = st.id and unticked_at is null and not skipped) then
    raise exception 'This step is ticked. Untick it before clearing its date.' using errcode = 'restrict_violation';
  end if;
  if p_extra ? 'choice' and p_code = 'exp_bl_released' and coalesce(p_extra->>'choice', '') not in ('', 'Original', 'Telex', 'SWB') then raise exception 'BL released must be Original, Telex or SWB.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, note, choice, party, utr, updated_by_name)
  values (s.tenant_id, p_ff, p_code, p_date, nullif(trim(coalesce(p_note, '')), ''), nullif(p_extra->>'choice', ''), nullif(p_extra->>'party', ''), nullif(p_extra->>'utr', ''), coalesce(v_me, 'Staff'))
  on conflict (ff_shipment_id, step_code) do update
    set step_date = excluded.step_date, note = excluded.note,
        choice = case when p_extra ? 'choice' then excluded.choice else public.ff_step_dates.choice end,
        party = case when p_extra ? 'party' then excluded.party else public.ff_step_dates.party end,
        utr = case when p_extra ? 'utr' then excluded.utr else public.ff_step_dates.utr end,
        version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name
  returning version into v_ver;
  -- a ticked step keeps the same date as its step
  if p_date is not null then
    update public.ff_lifecycle_ticks set done_on = p_date where ff_shipment_id = p_ff and step_id = st.id and unticked_at is null and not skipped and done_on is distinct from p_date;
  end if;
  -- the Key-dates column that still exists stays equal until R5f drops it
  v_col := public.ff_keydate_col(s.booking_type, p_code);
  if v_col is not null then execute format('update public.ff_shipments set %I = $1 where id = $2 and %I is distinct from $1', v_col, v_col) using p_date, p_ff; end if;
  perform public.ff_recompute_lifecycle(p_ff);
  return v_ver;
end $$;
revoke all on function public.save_ff_step(uuid, text, date, text, integer, jsonb) from public, anon;
grant execute on function public.save_ff_step(uuid, text, date, text, integer, jsonb) to authenticated;

------------------------------------------------------------ B. Container dates
create or replace function public.ff_container_steps_sync(p_ff uuid, p_field text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare st public.lifecycle_steps%rowtype; n int; k int; v_min date;
begin
  select * into st from public.ff_steps_raw(p_ff) where container_field = p_field;
  if not found then return; end if;
  execute format('select count(*), count(%I), min(%I) from public.ff_containers where ff_shipment_id = $1', p_field, p_field) into n, k, v_min using p_ff;
  if n > 0 and k = n then perform public.ff_auto_tick(p_ff, st.code, v_min, 'Container dates');
  elsif n > 0 then perform public.ff_auto_untick(p_ff, st.code, 'Container dates', 'A container date was removed');
  end if;
end $$;
revoke all on function public.ff_container_steps_sync(uuid, text) from public, anon, authenticated;

create or replace function public.set_ff_container_dates(p_ff uuid, p_field text, p_rows jsonb) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; r jsonb; v_cur text; v_new date; n int := 0; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can change container dates.' using errcode = 'insufficient_privilege'; end if;
  if p_field not in ('picked_up_on', 'discharged_on', 'port_in_on', 'port_out_on', 'cfs_in_on', 'cfs_out_on', 'empty_dropoff_on', 'empty_pickup_on', 'stuffed_on', 'gate_in_on', 'sailed_on', 'empty_return_on') then
    raise exception 'Unknown container date.' using errcode = 'restrict_violation';
  end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if coalesce(s.lc_closed, false) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_new := nullif(r->>'d', '')::date;
    if v_new is not null and v_new > v_today then raise exception 'A container date cannot be in the future.' using errcode = 'check_violation'; end if;
    execute format('select %I::text from public.ff_containers where id = $1 and ff_shipment_id = $2', p_field) into v_cur using (r->>'id')::uuid, p_ff;
    if not found then raise exception 'A container on this list no longer exists. Reload the booking.' using errcode = 'no_data_found'; end if;
    if r ? 'old' and v_cur is distinct from nullif(r->>'old', '') then
      raise exception 'Someone changed a container date since you opened it. Reload the booking and apply your change again.' using errcode = 'serialization_failure';
    end if;
    if v_cur is distinct from v_new::text then
      execute format('update public.ff_containers set %I = $1 where id = $2', p_field) using v_new, (r->>'id')::uuid;
      n := n + 1;
    end if;
  end loop;
  perform public.ff_container_steps_sync(p_ff, p_field);
  return n;
end $$;
revoke all on function public.set_ff_container_dates(uuid, text, jsonb) from public, anon;
grant execute on function public.set_ff_container_dates(uuid, text, jsonb) to authenticated;

------------------------------------------------------------ C. Mandatory documents before closing
create or replace function public.ff_missing_mandatory(p_ff uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; out text[] := '{}';
  have text[];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then return out; end if;
  select coalesce(array_agg(distinct f.slot), '{}') into have from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded';
  if s.booking_type = 'Import' then
    if not ('MBL' = any(have)) then out := array_append(out, 'MBL'); end if;
    if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    if not ('DO' = any(have)) then out := array_append(out, 'DO'); end if;
    if not ('OFFLOADING_LETTER' = any(have)) then out := array_append(out, 'Offloading letter'); end if;
  elsif s.booking_type = 'Export' then
    if not ('LEO' = any(have)) then out := array_append(out, 'LEO'); end if;
    if not ('SHIPPING_BILL' = any(have)) then out := array_append(out, 'SB copy'); end if;
    if not ('MBL' = any(have) or 'HBL' = any(have)) then out := array_append(out, 'MBL or HBL'); end if;
    if not ('BOOKING_COPY' = any(have)) then out := array_append(out, 'Booking copy'); end if;
  end if;
  return out;
end $$;
revoke all on function public.ff_missing_mandatory(uuid) from public, anon;
grant execute on function public.ff_missing_mandatory(uuid) to authenticated;

-- patch tick_ff_step (0272 version) in place: the closing step checks the mandatory documents
do $$
declare d text; o text;
begin
  d := pg_get_functiondef('public.tick_ff_step(uuid,uuid,date,text)'::regprocedure); o := d;
  d := replace(d, 'v_open int; v_paid boolean;', 'v_open int; v_paid boolean; v_note text; v_missing text[];');
  d := replace(d, E'  declare v_inv boolean;\n  begin',
    E'  v_note := nullif(trim(coalesce(p_note, '''')), '''');\n  if st.is_closing then\n    v_missing := public.ff_missing_mandatory(p_ff);\n    if coalesce(array_length(v_missing, 1), 0) > 0 then\n      if public.auth_role() = ''admin'' and v_note is not null then v_note := ''Admin override, documents missing: '' || array_to_string(v_missing, '', '') || ''. Reason: '' || v_note;\n      else raise exception ''The shipment cannot be closed: these documents are missing: %. Upload them on the Documents tab. An Admin can close it with a reason.'', array_to_string(v_missing, '', '') using errcode = ''restrict_violation''; end if;\n    end if;\n  end if;\n  declare v_inv boolean;\n  begin');
  d := replace(d, E'v_date, nullif(trim(coalesce(p_note, '''')), ''''), case when', 'v_date, v_note, case when');
  if d = o or position('v_missing := public.ff_missing_mandatory' in d) = 0 or position('v_date, v_note, case when' in d) = 0 or position('v_note text' in d) = 0 then raise exception 'tick_ff_step patch did not apply'; end if;
  execute d;
end $$;

------------------------------------------------------------ D. Invoicing feeds the steps
create or replace function public.ff_payment_summary(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_tot numeric; v_rec numeric; v_n int;
begin
  if not public.has_sensitive('lifecycle_invoice_steps') then return null; end if;
  if not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id()) then return null; end if;
  select count(*), coalesce(sum(i.total_inr), 0) into v_n, v_tot from public.invoices i
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
  select coalesce(sum(case when r.currency = 'INR' or r.currency is null then r.amount else r.amount * coalesce(i.fx_rate, 1) end), 0) into v_rec
    from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false and r.voided_at is null;
  return jsonb_build_object('invoices', v_n, 'total', v_tot, 'received', v_rec, 'balance', v_tot - v_rec,
    'state', case when v_n = 0 then 'no invoice' when v_tot - v_rec <= 0.005 then 'paid' when v_rec > 0 then 'part paid' else 'unpaid' end);
end $$;
revoke all on function public.ff_payment_summary(uuid) from public, anon;
grant execute on function public.ff_payment_summary(uuid) to authenticated;

create or replace function public.ff_invoice_step_sync(p_ff uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_fr date; v_lo date; v_rcpt date; v_tot numeric; v_rec numeric; v_n int; pre text;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null or not public.is_rks_tenant(s.tenant_id) then return; end if;
  pre := case when s.booking_type = 'Import' then 'imp_' else 'exp_' end;
  select min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ilike '%freight%')),
         min(i.invoice_date) filter (where exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars not ilike '%freight%')),
         count(*), coalesce(sum(i.total_inr), 0)
    into v_fr, v_lo, v_n, v_tot from public.invoices i
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.locked_at is not null and i.deleted_at is null and i.cancelled_at is null and i.is_test = false;
  if v_fr is not null then perform public.ff_auto_tick(p_ff, case when pre = 'imp_' then 'imp_cust_freight_inv' else 'exp_freight_invoice' end, v_fr, 'Invoicing'); end if;
  if v_lo is not null then perform public.ff_auto_tick(p_ff, case when pre = 'imp_' then 'imp_cust_local_inv' else 'exp_local_invoice' end, v_lo, 'Invoicing'); end if;
  select max(r.received_on), coalesce(sum(case when r.currency = 'INR' or r.currency is null then r.amount else r.amount * coalesce(i.fx_rate, 1) end), 0)
    into v_rcpt, v_rec from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
   where i.ff_shipment_id = p_ff and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and i.is_test = false and r.voided_at is null;
  if v_rcpt is not null then
    if v_n > 0 and v_tot - v_rec <= 0.005 then perform public.ff_auto_tick(p_ff, pre || 'payment', v_rcpt, 'Invoicing');
    else
      -- part paid: the date is held, the step is not done
      insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
      values (s.tenant_id, p_ff, pre || 'payment', v_rcpt, 'Invoicing', 'Invoicing')
      on conflict (ff_shipment_id, step_code) do update set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now()
        where public.ff_step_dates.step_date is distinct from excluded.step_date;
    end if;
  end if;
end $$;
revoke all on function public.ff_invoice_step_sync(uuid) from public, anon, authenticated;

create or replace function public.ff_invoice_step_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_ff uuid;
begin
  begin
    if tg_table_name = 'invoices' then v_ff := new.ff_shipment_id;
    else select i.ff_shipment_id into v_ff from public.invoices i where i.id = new.invoice_id; end if;
    if v_ff is not null then perform public.ff_invoice_step_sync(v_ff); end if;
  exception when others then null;   -- invoicing must never fail because of the lifecycle
  end;
  return null;
end $$;
drop trigger if exists zz_invoice_step_sync on public.invoices;
create trigger zz_invoice_step_sync after insert or update on public.invoices for each row when (new.ff_shipment_id is not null) execute function public.ff_invoice_step_trg();
drop trigger if exists zz_receipt_step_sync on public.invoice_receipts;
create trigger zz_receipt_step_sync after insert or update on public.invoice_receipts for each row execute function public.ff_invoice_step_trg();

------------------------------------------------------------ E. Upload sets the step date (never invents a tick)
create or replace function public.ff_doc_step_date_trg() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; r record; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  begin
    select * into s from public.ff_shipments where id = new.ff_shipment_id and deleted_at is null;
    if not found or s.booking_type is null or not public.is_rks_tenant(s.tenant_id) then return null; end if;
    for r in select st.code from public.ff_steps_raw(new.ff_shipment_id) st where new.slot = any(st.doc_slots) loop
      insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, source, updated_by_name)
      values (s.tenant_id, s.id, r.code, v_today, 'Upload', coalesce(new.uploaded_by_name, 'Staff'))
      on conflict (ff_shipment_id, step_code) do update set step_date = excluded.step_date, version = public.ff_step_dates.version + 1, updated_at = now()
        where public.ff_step_dates.step_date is null;
    end loop;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists zz_doc_step_date on public.ff_doc_files;
create trigger zz_doc_step_date after insert on public.ff_doc_files for each row execute function public.ff_doc_step_date_trg();

do $proof$
declare out text[] := '{}'; kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}'; chitra text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}';
  e text; n int; b uuid; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; ver int; c1 uuid; c2 uuid; c3 uuid; r record; sid uuid;
begin
  update public.profiles set active_tenant_id = t where id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2','0137b53c-1264-43df-82ca-938a564fc977');
  select id into b from public.ff_shipments where booking_type = 'Import' and is_test = false and deleted_at is null and lc_v3 and tenant_id = t and dsr_odex is not null order by ref limit 1;
  set local session_replication_role = replica;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type) values (t, b, 'TEST0000001', '20''') returning id into c1;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type) values (t, b, 'TEST0000002', '20''') returning id into c2;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type) values (t, b, 'TEST0000003', '20''') returning id into c3;
  set local session_replication_role = origin;
  -- A. save_ff_step as kam: version conflict
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  select version into ver from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_odex';
  out := out || format('odex step version before: %s', ver);
  out := out || format('KAM save odex -> version %s', public.save_ff_step(b, 'imp_odex', current_date - 1, 'proof', ver));
  begin perform public.save_ff_step(b, 'imp_odex', current_date - 2, null, ver); out := out || 'STALE SAVE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || ('STALE save refused: ' || e); end;
  select format('column dsr_odex now %s, step date %s, lc_done %s', s.dsr_odex, d.step_date, s.lc_done) into e from public.ff_shipments s join public.ff_step_dates d on d.ff_shipment_id = s.id and d.step_code = 'imp_odex' where s.id = b; out := out || e;
  begin perform public.save_ff_step(b, 'imp_odex', current_date + 3, null, ver + 1); out := out || 'FUTURE DATE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || ('future date refused: ' || e); end;
  -- Chitra (documentation) can save a step; the Key-date column follows
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  begin out := out || format('CHITRA save imp_booking_confirmed ok, version %s', public.save_ff_step(b, 'imp_booking_confirmed', current_date - 3, null, coalesce((select version from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_booking_confirmed'), 0)));
  exception when others then get stacked diagnostics e = message_text; out := out || ('CHITRA save failed: ' || e); end;
  begin perform public.save_ff_step(b, 'imp_payment', current_date, null, 0); out := out || 'CHITRA SAVED INVOICE STEP WRONGLY'; exception when others then get stacked diagnostics e = message_text; out := out || ('CHITRA invoice step refused: ' || e); end;
  -- B. container dates
  reset role; set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  perform public.set_ff_container_dates(b, 'port_out_on', jsonb_build_array(jsonb_build_object('id', c1, 'd', current_date - 2, 'old', null), jsonb_build_object('id', c2, 'd', current_date - 1, 'old', null)));
  select format('2 of 3 dated: step ticked=%s', exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = b and st.code = 'imp_port_out' and t.unticked_at is null)) into e; out := out || e;
  begin perform public.set_ff_container_dates(b, 'port_out_on', jsonb_build_array(jsonb_build_object('id', c1, 'd', current_date, 'old', null))); out := out || 'STALE CONTAINER SAVE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || ('stale container save refused: ' || e); end;
  perform public.set_ff_container_dates(b, 'port_out_on', jsonb_build_array(jsonb_build_object('id', c3, 'd', current_date - 1, 'old', null)));
  select format('3 of 3 dated: step ticked=%s by %s; eff earliest=%s', exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = b and st.code = 'imp_port_out' and t.unticked_at is null), (select ticked_by_name from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = b and st.code = 'imp_port_out' and t.unticked_at is null limit 1), (select eff from public.ff_step_eff(b) where step_code = 'imp_port_out')) into e; out := out || e;
  perform public.set_ff_container_dates(b, 'port_out_on', jsonb_build_array(jsonb_build_object('id', c2, 'd', null, 'old', (current_date - 1)::text)));
  select format('one removed: step ticked=%s', exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps st on st.id = t.step_id where t.ff_shipment_id = b and st.code = 'imp_port_out' and t.unticked_at is null)) into e; out := out || e;
  -- C. closing and documents
  out := out || ('missing mandatory docs (expect 4): ' || array_to_string(public.ff_missing_mandatory(b), ', '));
  for r in select id from public.ff_steps_for(b) where not is_closing and not optional loop
    begin perform public.skip_ff_step(b, r.id, 'proof'); exception when others then null; end;
  end loop;
  select count(*) into n from public.ff_lifecycle_ticks where ff_shipment_id = b and unticked_at is null; out := out || format('steps handled before close: %s', n);
  select id into sid from public.lifecycle_steps where code = 'imp_close' and mode = 'Sea FCL' and tenant_id = t;
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  begin perform public.tick_ff_step(b, sid, current_date, 'x'); out := out || 'CHITRA CLOSED WRONGLY'; exception when others then get stacked diagnostics e = message_text; out := out || ('CHITRA close refused: ' || e); end;
  reset role; set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  begin perform public.tick_ff_step(b, sid, current_date, null); out := out || 'ADMIN CLOSED WITHOUT REASON WRONGLY'; exception when others then get stacked diagnostics e = message_text; out := out || ('ADMIN close w/o reason refused: ' || e); end;
  reset role;
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, status, file_name, storage_path, uploaded_by_name) values (t, b, 'MBL', 1, 'upload', 'Uploaded', 'x.pdf', 'x', 'proof');
  out := out || ('after MBL upload, missing: ' || array_to_string(public.ff_missing_mandatory(b), ', '));
  select format('MBL upload set step dates: bl_confirm=%s', (select step_date from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_bl_confirm')) into e; out := out || e;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  begin perform public.tick_ff_step(b, sid, current_date, 'Offloading letter not needed, DO via customer'); out := out || 'ADMIN OVERRIDE ok'; exception when others then get stacked diagnostics e = message_text; out := out || ('ADMIN override failed: ' || e); end;
  select 'close tick note: ' || coalesce(t.note, 'none') into e from public.ff_lifecycle_ticks t where t.ff_shipment_id = b and t.step_id = sid and t.unticked_at is null; out := out || e;
  -- D. payment summary: Chitra gets nothing, kam gets the structure
  out := out || ('KAM payment summary: ' || coalesce(public.ff_payment_summary(b)::text, 'null'));
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  out := out || ('CHITRA payment summary (expect null): ' || coalesce(public.ff_payment_summary(b)::text, 'null'));
  raise exception 'PROOF_RESULT:%', array_to_string(out, E'\n');
end $proof$;
