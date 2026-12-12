-- 0811 proof: Reuse gives a clean booking; Kinetic bookings are refused under RKS. Run from supabase/migrations as the owner (psql).
-- An RKS admin makes a test booking with a document, a draft proforma, an open to-do and a job-order mail, reuses it before and
-- after 0811, and counts what the reused booking still carries. Then the Kinetic checks. Everything is rolled back.
begin;
select set_config('request.jwt.claims', json_build_object('sub', (select m.user_id::text from public.memberships m join public.tenants t on t.id = m.tenant_id
         where t.name ilike 'RKS%' and m.role = 'admin' order by m.user_id limit 1), 'role', 'authenticated')::text, true),
       set_config('app.allow_incomplete_booking', '1', true);
create temp table p0811 (round text, live_docs int, prev_docs int, live_invoices int, open_todos int, job_order_sent boolean, live_ticks int, reuse_rows int) on commit drop;
create or replace function pg_temp.p0811_round(p_round text) returns void language plpgsql as $$
declare v_t uuid := public.auth_tenant_id(); v_ff uuid; v_res text; v_prev int := 0;
begin
  insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, origin, port_of_loading, destination, commodity, is_test)
  values (v_t, 'Import', 'Sea FCL', 'M6 PROOF 0811', 'Gemlik', 'Gemlik', 'Nhava Sheva', 'Tiles', true) returning id into v_ff;
  perform set_config('app.lifecycle_apply', '1', true);
  insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on, ticked_by_name)
  select v_t, v_ff, s.id, s.name, s.direction, current_date, 'Proof' from public.lifecycle_steps s
   where s.tenant_id = v_t and s.direction = 'Import' and s.active order by s.seq offset 1 limit 1;
  perform set_config('app.lifecycle_apply', '', true);
  insert into public.ff_doc_files (tenant_id, ff_shipment_id, slot, version, kind, file_name, storage_path, uploaded_by_name)
  values (v_t, v_ff, 'SI', 1, 'upload', 'old-use.pdf', v_t || '/' || v_ff || '/SI/old-use.pdf', 'Proof');
  perform set_config('app.erp_invoice_fn', '1', true);
  insert into public.invoices (tenant_id, invoice_no, series, fy_code, seq, type, doc_kind, status, ff_shipment_id, made_in_erp, is_test)
  values (v_t, 'PROOF-0811-' || p_round, 'M6PROOF' || p_round, public.fy_code(), 1, 'AR', 'Proforma', 'Draft', v_ff, true, true);
  perform set_config('app.erp_invoice_fn', '', true);
  insert into public.work_items (tenant_id, ff_shipment_id, ref_kind, ref_key, assignee, what, status, created_by_name)
  values (v_t, v_ff, 'booking', v_ff::text, auth.uid(), 'Proof to-do', 'Open', 'Proof');
  insert into public.ff_mails (tenant_id, ff_shipment_id, kind, to_addrs, subject, body, sender_name, sent_via, revised, sent_at)
  values (v_t, v_ff, 'job_order', 'cfs@example.com', 'Job order', 'proof', 'Proof', 'Outlook', false, now() - interval '1 hour');
  v_res := public.reuse_booking(v_ff, jsonb_build_object('mode', 'Sea FCL', 'booking_type', 'Export', 'customer_name', 'M6 PROOF NEW', 'origin', 'Nhava Sheva',
             'port_of_loading', 'Nhava Sheva', 'destination', 'Jebel Ali', 'commodity', 'Rice'), 'M6 proof reuse');
  if v_res <> 'applied' then raise exception 'PROOF SETUP: reuse was not applied directly (%)', v_res; end if;
  if to_regprocedure('public.rks_previous_use_docs(uuid)') is not null then select count(*) into v_prev from public.rks_previous_use_docs(v_ff); end if;
  insert into p0811 select p_round,
    (select count(*) from public.ff_doc_files d where d.ff_shipment_id = v_ff and d.deleted_at is null),
    v_prev,
    (select count(*) from public.invoices i where i.ff_shipment_id = v_ff and i.deleted_at is null),
    (select count(*) from public.work_items w where w.ff_shipment_id = v_ff and w.status = 'Open'),
    coalesce((public.job_order_status(v_ff) ->> 'sent')::boolean, false),
    (select count(*) from public.ff_lifecycle_ticks t where t.ff_shipment_id = v_ff and t.unticked_at is null and t.step_name <> 'Request'),
    (select count(*) from public.ff_reuse_history h where h.ff_shipment_id = v_ff);
end $$;
select pg_temp.p0811_round('before');
\i 0811_reuse_clean_booking.sql
select pg_temp.p0811_round('after');
select * from p0811 order by round desc;
do $$
declare v_t uuid := public.auth_tenant_id(); v_ff uuid; v_other uuid := gen_random_uuid(); v_bl text[];
begin
  if (select live_docs + live_invoices + open_todos from p0811 where round = 'before') = 0 then raise exception 'PROOF SETUP: before should carry old items'; end if;
  if (select live_docs from p0811 where round = 'after') <> 0 then raise exception 'PROOF FAILED: old documents still live'; end if;
  if (select prev_docs from p0811 where round = 'after') <> 1 then raise exception 'PROOF FAILED: old document not listed under Previous use'; end if;
  if (select live_invoices from p0811 where round = 'after') <> 0 then raise exception 'PROOF FAILED: old draft invoice still on the booking'; end if;
  if (select open_todos from p0811 where round = 'after') <> 0 then raise exception 'PROOF FAILED: old to-do still open'; end if;
  if (select job_order_sent from p0811 where round = 'after') then raise exception 'PROOF FAILED: the old job-order mail still counts as sent'; end if;
  if (select live_ticks from p0811 where round = 'after') <> 0 then raise exception 'PROOF FAILED: old ticks copied'; end if;
  if (select reuse_rows from p0811 where round = 'after') <> 1 then raise exception 'PROOF FAILED: reuse history row missing'; end if;
  -- Kinetic HBL on an RKS booking: Reuse is refused
  insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, hbl_no, is_test)
  values (v_t, 'Import', 'Sea FCL', 'M6 PROOF 0811 K', 'Gemlik', 'Nhava Sheva', 'KLMTD2627000001', true) returning id into v_ff;
  v_bl := public.booking_reuse_blockers(v_ff);
  if not exists (select 1 from unnest(v_bl) b where b like '%Kinetic%') then raise exception 'PROOF FAILED: a Kinetic booking can still be reused'; end if;
  -- RKS open: a booking filed under another company is refused
  insert into public.tenants (id, name) values (v_other, 'Kinetic Proof 0811');
  begin
    insert into public.ff_shipments (tenant_id, booking_type, mode, customer_name, port_of_loading, destination, is_test)
    values (v_other, 'Import', 'Sea FCL', 'M6 PROOF 0811 OTHER', 'Gemlik', 'Nhava Sheva', true);
    raise exception 'PROOF FAILED: a booking under another company was accepted while RKS is open';
  exception when restrict_violation then null;
  end;
  if not public.rks_is_kinetic_no('KLF2627000003') or not public.rks_is_kinetic_no('KLNVO2627000029') or public.rks_is_kinetic_no('RKSF2627000001') then
    raise exception 'PROOF FAILED: Kinetic number test';
  end if;
end $$;
select 'checks passed' as result;
rollback;
