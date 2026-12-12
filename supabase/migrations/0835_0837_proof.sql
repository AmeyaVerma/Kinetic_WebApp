-- Rolled-back proof for 0835, 0836, 0837. Everything is undone at the end (the DO block always raises).
-- It creates its own TEST booking inside the transaction; no live row is changed.
-- Run by pasting the three migration files' text into the marked place, or via the runner that EXECUTEs them.
do $proof$
declare
  v_staff uuid := '0137b53c-1264-43df-82ca-938a564fc977';   -- RKS staff test login
  v_admin uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2';   -- RKS admin test login
  v_ten uuid; v_ff uuid; v_money uuid; v_plain uuid; r jsonb := '{}'; v_ok boolean; v_n int; v_n2 int; v_txt text;
begin
  select tenant_id into v_ten from public.profiles where id = v_staff;
  -- TEST booking, created as a server job (no signed-in user)
  insert into public.ff_shipments (tenant_id, ref, mode, booking_type, customer_name, incoterm, days_of_credit, is_test)
  values (v_ten, 'TEST-M5-PROOF', 'Sea FCL', 'Export', 'TEST M5 CUSTOMER', 'FOB', 15, true) returning id into v_ff;
  select id into v_money from public.lifecycle_steps where tenant_id = v_ten and code = 'exp_rates_set' limit 1;
  select s.id into v_plain from public.lifecycle_steps s where s.tenant_id = v_ten and s.direction = 'Export' and s.code not in
    ('exp_rates_set','exp_zoho_draft','exp_agent_soa') and not coalesce(s.is_closing, false) order by s.seq limit 1;

  r := r || jsonb_build_object('approvals_before', (select count(*) from public.approvals where is_rks_tenant(tenant_id) and status = 'Pending'));

  -- ===== the migrations =====
  -- (runner pastes 0835, 0836, 0837 here)
  -- =========================

  -- sign in as RKS staff
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_staff, 'role', 'authenticated')::text, true);
  set local role authenticated;

  -- 0835: staff cannot tick a money step
  begin
    insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on)
    values (v_ten, v_ff, v_money, 'Rates set', 'Export', current_date);
    r := r || '{"0835_staff_money_tick":"ALLOWED (wrong)"}';
  exception when others then r := r || jsonb_build_object('0835_staff_money_tick', 'refused: ' || sqlerrm); end;

  -- 0836: staff read blanks credit days; staff save keeps the old value
  select days_of_credit::text into v_txt from public.ff_shipments_read() where id = v_ff;
  r := r || jsonb_build_object('0836_staff_reads_credit', coalesce(v_txt, 'null'));
  begin
    update public.ff_shipments set days_of_credit = 45, special_handling = 'TEST' where id = v_ff;
    r := r || jsonb_build_object('0836_staff_save', 'saved');
  exception when others then r := r || jsonb_build_object('0836_staff_save', 'error: ' || sqlerrm); end;

  -- 0837: staff change incoterm directly, add a master with no Pending, waiver refused
  begin
    update public.ff_shipments set incoterm = 'CIF' where id = v_ff;
    r := r || '{"0837_staff_incoterm":"saved directly"}';
  exception when others then r := r || jsonb_build_object('0837_staff_incoterm', 'error: ' || sqlerrm); end;
  begin
    r := r || jsonb_build_object('0837_staff_master_add_pending', (public.rks_master_add('package_types', '{"code":"TESTPK"}'::jsonb) ->> 'pending'));
  exception when others then r := r || jsonb_build_object('0837_staff_master_add', 'error: ' || sqlerrm); end;
  begin
    perform public.request_detention_waiver_release('TEST-M5-PROOF', 'TEST');
    r := r || '{"0837_staff_waiver":"ALLOWED (wrong)"}';
  exception when others then r := r || jsonb_build_object('0837_staff_waiver', 'refused: ' || sqlerrm); end;

  -- sign in as RKS admin
  reset role;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  set local role authenticated;
  select days_of_credit::text into v_txt from public.ff_shipments_read() where id = v_ff;
  r := r || jsonb_build_object('0836_admin_reads_credit', v_txt);
  begin
    insert into public.ff_lifecycle_ticks (tenant_id, ff_shipment_id, step_id, step_name, direction, done_on)
    values (v_ten, v_ff, v_money, 'Rates set', 'Export', current_date);
    r := r || '{"0835_admin_money_tick":"allowed"}';
  exception when others then r := r || jsonb_build_object('0835_admin_money_tick', 'error: ' || sqlerrm); end;
  reset role;

  select incoterm, days_of_credit::text into v_txt, v_txt from public.ff_shipments where id = v_ff;
  r := r || jsonb_build_object('final_row', (select jsonb_build_object('incoterm', incoterm, 'days_of_credit', days_of_credit, 'special_handling', special_handling) from public.ff_shipments where id = v_ff));
  r := r || jsonb_build_object('approvals_after', (select count(*) from public.approvals where is_rks_tenant(tenant_id) and status = 'Pending'));
  raise exception 'PROOF (rolled back): %', r;
end $proof$;
-- Expected: 0835_staff_money_tick refused; 0836_staff_reads_credit null; 0836_staff_save saved; final days_of_credit 15 (not 45),
-- special_handling TEST, incoterm CIF; master add pending false; waiver refused; admin reads 15; admin money tick allowed; approvals unchanged.
