-- Undo 3394
drop trigger if exists zz_detention_notice_back on public.ff_containers;
drop function if exists public.detention_notice_back();
CREATE OR REPLACE FUNCTION public.undo_ff_tick(p_ff uuid, p_step uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare t public.ff_lifecycle_ticks%rowtype; v_me text; v_closing boolean;
begin
  if not public.acc_gate_any(array['rb.lifecycle.untick.use','rb.lifecycle.use'], false) then raise exception 'You do not have access to undo a tick. Ask an Admin to tick it.' using errcode = 'insufficient_privilege'; end if;
  select * into t from public.ff_lifecycle_ticks where ff_shipment_id = p_ff and step_id = p_step and tenant_id = public.auth_tenant_id() and unticked_at is null;
  if not found then raise exception 'There is nothing to undo.' using errcode = 'no_data_found'; end if;
  if t.ticked_by is distinct from auth.uid() then raise exception 'Only the person who ticked it can undo it.' using errcode = 'insufficient_privilege'; end if;
  if t.ticked_at < now() - interval '12 seconds' then raise exception 'The 10 seconds are over. Ask Documentation or Admin to untick it with a reason.' using errcode = 'restrict_violation'; end if;
  select is_closing into v_closing from public.lifecycle_steps where id = t.step_id;
  if coalesce(v_closing, false) then raise exception 'The closing step cannot be undone. It locks the booking.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.ff_shipments f where f.id = p_ff and coalesce(f.lc_closed, false)) then raise exception 'A closed booking cannot be changed.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by = auth.uid(), unticked_by_name = coalesce(v_me, 'Staff'), untick_reason = 'Undone within 10 seconds' where id = t.id;
  -- 0948 (bug 35): the date this tick wrote goes with it; a planned date typed earlier stays
  delete from public.ff_step_dates sd using public.lifecycle_steps ls
   where ls.id = t.step_id and ls.code is not null and sd.ff_shipment_id = p_ff and sd.step_code = ls.code
     and sd.version = 1 and sd.source is null and sd.step_date = t.done_on and sd.updated_at >= t.ticked_at - interval '5 seconds';
  perform public.ff_recompute_lifecycle(p_ff);
end $function$
;
CREATE OR REPLACE FUNCTION public.rks_warnings()
 RETURNS TABLE(rule text, ff_id uuid, ref text, message text, fix_tab text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not public.ff_rules_tenant(public.auth_tenant_id()) then return; end if;
  return query
  with b as (
    select f.* from public.ff_shipments_read() f
     where f.tenant_id = public.auth_tenant_id() and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and f.closed_at is null  -- 2250: a closed booking has no warnings
       and coalesce(f.workflow_status, '') not in ('Cancelled', 'Completed', 'Closed')
  ),
  c as (select ct.* from public.ff_containers ct join b on b.id = ct.ff_shipment_id),
  e as (select x.* from public.rks_booking_stages((select coalesce(array_agg(b.id), '{}'::uuid[]) from b)) x)
  select 'container_type', b.id, b.ref, 'Container type not set on ' || n || ' container' || case when n = 1 then '' else 's' end, 'containers'
    from b join (select ff_shipment_id, count(*) n from c where coalesce(trim(size_type), '') = '' group by 1) x on x.ff_shipment_id = b.id
  union all
  select 'container_count', b.id, b.ref, 'Containers says ' || b.number_of_containers || ' but ' || coalesce(x.n, 0) || ' container row' || case when coalesce(x.n, 0) = 1 then ' is' else 's are' end || ' entered', 'containers'
    from b left join (select ff_shipment_id, count(*) n from c group by 1) x on x.ff_shipment_id = b.id
   where b.number_of_containers ~ '^\s*[0-9]+\s*$' and trim(b.number_of_containers)::int > 0 and trim(b.number_of_containers)::int <> coalesce(x.n, 0)
  union all
  select 'dates_missing', b.id, b.ref, 'Vessel set but ' || case when coalesce(b.pol_etd, b.etd) is null and b.pod_eta is null then 'ETD and ETA are' when coalesce(b.pol_etd, b.etd) is null then 'ETD is' else 'ETA is' end || ' missing', 'overview'
    from b where coalesce(trim(b.vessel_name), '') <> '' and (coalesce(b.pol_etd, b.etd) is null or b.pod_eta is null)
  union all
  select 'route', b.id, b.ref, 'Route incomplete: ' || case when coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' and coalesce(trim(b.destination), '') = '' then 'no POL or POD' when coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' then 'no POL' else 'no POD' end, 'overview'
    from b where coalesce(trim(coalesce(b.port_of_loading, b.origin)), '') = '' or coalesce(trim(b.destination), '') = ''
  union all
  select 'container_check', b.id, b.ref, 'Container number ' || c.container_no || ' fails the ISO 6346 check digit', 'containers'
    from c join b on b.id = c.ff_shipment_id where coalesce(trim(c.container_no), '') <> '' and not public.iso6346_valid(c.container_no)
  union all
  select 'container_duplicate', b.id, b.ref, 'Container ' || c.container_no || ' is also on ' || (select string_agg(b2.ref, ', ') from c c2 join b b2 on b2.id = c2.ff_shipment_id where upper(trim(c2.container_no)) = upper(trim(c.container_no)) and c2.ff_shipment_id <> c.ff_shipment_id), 'containers'
    from c join b on b.id = c.ff_shipment_id
   where coalesce(trim(c.container_no), '') <> '' and exists (select 1 from c c2 where upper(trim(c2.container_no)) = upper(trim(c.container_no)) and c2.ff_shipment_id <> c.ff_shipment_id)
  union all
  select 'no_agent', b.id, b.ref, 'Import booking has no agent', 'overview'
    from b where b.booking_type = 'Import' and b.agent_ref is null and coalesce(trim(b.agent_name), '') = ''
  union all
  -- M6 42: from the stage engine (0800), so the alert, the list stage and the DSR agree.
  select 'etd_passed', b.id, b.ref, 'Export: ETD ' || to_char(e.etd, 'DD Mon') || ' has passed but Sailed is not ticked', 'overview'
    from b join e on e.ff_id = b.id where b.booking_type = 'Export' and e.etd_passed_not_sailed
  union all
  select 'eta_passed', b.id, b.ref, 'Import: ETA ' || to_char(e.eta, 'DD Mon') || ' has passed but Discharged is not ticked', 'overview'
    from b join e on e.ff_id = b.id where b.booking_type = 'Import' and e.eta_passed_not_arrived
  union all
  -- 3325
  select 'moved_no_do', b.id, b.ref, x.n || case when x.n = 1 then ' container has' else ' containers have' end || ' gone out but the DO is not marked released to the CHA', 'lifecycle'
    from b join (select ff_shipment_id, count(*) n from c where coalesce(cfs_out_on, fpod_out_on, empty_dropoff_on) is not null group by 1) x on x.ff_shipment_id = b.id
   where b.booking_type = 'Import' and public.is_rks_tenant(b.tenant_id) and (public.is_admin() or public.can('rb.lifecycle.view'))
     and not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.ff_shipment_id = b.id and t.unticked_at is null and s.code = 'imp_do_release_cha')
  union all
  select 'delivered_no_invoice', b.id, b.ref, 'Delivered but no invoice raised', 'invoicing'
    from b where exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                          where t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped and s.code in ('imp_cfs_out', 'imp_empty_drop', 'exp_empty_return'))
     and (not public.is_rks_tenant(public.auth_tenant_id()) or public.can('acc.invoice.create.use')) and not public.ff_has_invoice(b.id)
  union all
  select 'document_deleted', b.id, b.ref, 'Document for "' || s.name || '" was deleted after the step was ticked', 'documents'
    from b join public.ff_lifecycle_ticks t on t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped
    join public.lifecycle_steps s on s.id = t.step_id and s.doc_slots is not null
   where exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = any (s.doc_slots) and d.deleted_at is not null)
     and exists (select 1 from unnest(s.doc_slots) sl where not exists (select 1 from public.ff_doc_files d where d.ff_shipment_id = b.id and d.slot = sl and d.deleted_at is null))
  union all
  select 'not_today', null::uuid, null::text, s.item_title || ' was put off 3 times', 'home' from public.rks_today_state s where s.user_id = auth.uid() and s.not_today_n >= 3 and not s.done
  union all
  select 'mail_not_matched', null::uuid, null::text, 'Mail not matched: ' || coalesce(left(m.subject, 80), '(no subject)'), 'inbox' from public.rks_mail_inbox m where m.tenant_id = public.auth_tenant_id() and not m.matched and not m.dismissed and (public.is_admin() or public.can('mail.inbox.view'))
  union all
  -- M6 N6: sailed (or later) and no invoice yet, but something the invoice needs is missing (rks_ready_to_invoice, 0805)
  select 'not_ready_to_invoice', b.id, b.ref, 'Not ready to invoice: ' || array_to_string(r.missing, ', ') || ' missing',
         case when r.containers_ok then 'overview' else 'containers' end
    from b join e on e.ff_id = b.id
    cross join lateral public.rks_ready_to_invoice(b.id) r
   where e.stage_no >= 1 and not r.ready
     and (not public.is_rks_tenant(public.auth_tenant_id()) or public.can('acc.invoice.create.use')) and not public.ff_has_invoice(b.id)
  union all
  select 'fx_rate', null::uuid, null::text, 'No exchange rate entered today', 'fx'
   where extract(isodow from v_today) <> 7
     and (public.is_admin() or public.can('home.fx_rate'))
     and not exists (select 1 from public.fx_rates r where r.rate_date = v_today and r.currency = 'USD');
end $function$
;
CREATE OR REPLACE FUNCTION public._purchase_buy_note(p_doc uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with d as (select x.inv_read, x.ff_shipment_id ff from public.sales_purchase_docs x join public.ff_shipments s on s.id = x.ff_shipment_id where x.id = p_doc and coalesce(s.mbl_freight_terms, '') ~* '^collect'),
  c as (select ch ->> 'cur' cur, (ch ->> 'rate')::numeric rate, (ch ->> 'qty')::numeric qty, ch ->> 'name' ~* 'sea ?freight|ocean freight|basic freight' fr from d cross join lateral jsonb_array_elements(case jsonb_typeof(d.inv_read -> 'charges') when 'array' then d.inv_read -> 'charges' else '[]' end) ch),
  f as (select cur, rate, qty, (select sum(c2.rate) from c c2 where c2.cur = c.cur and c2.qty = c.qty) all_in from c where fr and rate > 0),
  b as (select distinct coalesce(a.currency, 'USD') cur, a.buy_rate from d join public.ff_agent_rates a on a.ff_shipment_id = d.ff where a.buy_rate > 0)
  select string_agg(format('The line charged %s %s per container; the buy is %s.', f.cur, trim(to_char(f.rate, 'FM999,999,990.##'), '.'), (select string_agg(b.cur || ' ' || trim(to_char(b.buy_rate, 'FM999,999,990.##'), '.'), ' or ') from b)), ' ')
    from f where exists (select 1 from b) and not exists (select 1 from b where b.cur = f.cur and (abs(b.buy_rate - f.rate) < 0.01 or abs(b.buy_rate - f.all_in) < 0.01))
$function$
;
CREATE OR REPLACE FUNCTION public._bl_heading(p text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(p, '') ~* '\mOTHER THAN\M|\mPLACE OF (FINAL )?(DELIVERY|RECEIPT)\M|\mPORT OF (LOADING|DISCHARGE)\M|\mCOMBINED TRANS|\mON[- ]CARRIERS?\M|\mSEE CLAUSE|\mINSERT NAME\M|^\s*X{4,}\s*$|DESCRIPTION OF (GOODS|PACKAGES)|^\s*(TARE|GROSS WEIGHT|NET WEIGHT|OFFICE)\s*$'
$function$
;
CREATE OR REPLACE FUNCTION public.bl_sync_apply(p_ff uuid, p_patch jsonb, p_source text DEFAULT 'auto'::text, p_hbl_check uuid DEFAULT NULL::uuid, p_mbl_check uuid DEFAULT NULL::uuid, p_containers_before jsonb DEFAULT NULL::jsonb, p_issues jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s public.ff_shipments%rowtype; k text; v text; cur text; v_before jsonb := '{}'::jsonb; v_after jsonb := '{}'::jsonb; v_refused jsonb := '{}'::jsonb;
  v_id uuid; v_me text; v_row jsonb;
  allowed text[] := array['hbl_no','mbl_no','hbl_date','mbl_date','vessel_name','voyage_no','port_of_loading','destination','fpod','packages','package_type',
                          'gross_weight_kg','net_weight_kg','commodity','hs_code','hbl_freight_terms','mbl_freight_terms','number_of_containers'];
begin
  select * into s from public.ff_shipments where id = p_ff and (tenant_id = public.auth_tenant_id() or public._bl_server()) and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) or not (public.can('rb.documents.check_bl.use') or public._bl_server()) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_source, 'auto') not in ('auto', 'manual', 'backfill', 'server') then raise exception 'Unknown source.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if v_me is null and public._bl_server() then v_me := 'Automatic check'; end if;
  v_row := to_jsonb(s);
  for k, v in select key, value #>> '{}' from jsonb_each(coalesce(p_patch, '{}'::jsonb)) loop
    if not (k = any (allowed)) or nullif(trim(coalesce(v, '')), '') is null then continue; end if;
    if k in ('port_of_loading', 'destination', 'fpod', 'vessel_name') and public._bl_heading(v) then v_refused := v_refused || jsonb_build_object(k, 'a printed heading, not a value'); continue; end if;
    cur := v_row ->> k;
    if nullif(trim(coalesce(cur, '')), '') is not null then continue; end if;
    if coalesce(p_source, 'auto') in ('auto', 'server') and (exists (select 1 from public.audit_log a where a.record_id = p_ff and a.table_name = 'ff_shipments' and a.action = 'UPDATE' and a.actor_id is not null and a.old_data ->> k = trim(v) and a.new_data ->> k is distinct from trim(v))
         or exists (select 1 from public.bl_learned_blocked b where b.tenant_id = s.tenant_id and b.field = case k when 'port_of_loading' then 'pol' when 'destination' then 'pod' when 'vessel_name' then 'vessel' else k end and b.value_key = public._bl_tight(v))) then
      v_refused := v_refused || jsonb_build_object(k, 'staff removed this value before'); continue; end if;
    begin
      execute format('update public.ff_shipments set %I = $1::%s where id = $2 and nullif(trim(coalesce(%I::text, %L)), %L) is null', k,
        case when k in ('hbl_date', 'mbl_date') then 'date' when k = 'net_weight_kg' then 'numeric' else 'text' end, k, '', '') using trim(v), p_ff;
      v_before := v_before || jsonb_build_object(k, cur);
      v_after := v_after || jsonb_build_object(k, trim(v));
    exception when others then
      v_refused := v_refused || jsonb_build_object(k, sqlerrm);
    end;
  end loop;
  insert into public.bl_sync_log (tenant_id, ff_shipment_id, booking_ref, source, hbl_check_id, mbl_check_id, before, after, refused, containers_before, issues, created_by_name)
  values (s.tenant_id, s.id, s.ref, coalesce(p_source, 'auto'), p_hbl_check, p_mbl_check, v_before, v_after, v_refused, p_containers_before, p_issues, v_me)
  returning id into v_id;
  return jsonb_build_object('log_id', v_id, 'written', v_after, 'refused', v_refused);
end $function$
;
CREATE OR REPLACE FUNCTION public.save_invoice(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_ten uuid := public.auth_tenant_id();
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_dt text := p ->> 'doc_type';
  v_kind text;
  inv public.invoices%rowtype;
  agn public.invoices%rowtype;
  party public.parties%rowtype;
  cs public.company_settings%rowtype;
  it public.invoice_items%rowtype;
  v_cur text; v_rate numeric; v_gstin text; v_code text; v_sname text; v_treat text; v_pos text; v_addr text;
  v_me text; v_n integer; ln jsonb; i integer := 0;
  q numeric; r numeric; ex numeric; d numeric; amt numeric; tx numeric; g numeric; lc text;
  sub numeric := 0; tax numeric := 0; igst numeric := 0; cg numeric := 0; sg numeric := 0;
  grand numeric; ro numeric := 0; tot numeric; v_party uuid; v_booking uuid; v_ff uuid;
  l_ig numeric; l_cg numeric; l_sg numeric; l_g numeric;
  ex_inr numeric; fct numeric; inr_amt numeric; tx_inr numeric; sub_inr numeric := 0; tax_inr numeric := 0; l_ig_inr numeric; l_cg_inr numeric;
  d_pct numeric; v_rks boolean; v_pre text; v_fy text := public.fy_code(); v_no text; v_had text[] := '{}'; v_sent text; v_sent_st text; -- 3313
begin
  if not public.acc_gate_any(array['acc.invoice.create.use','acc.invoice.edit.use','rb.invoicing.use','rb.rates.prefill.use'], false) then
    raise exception 'Your role cannot prepare invoices.' using errcode = 'insufficient_privilege';
  end if;
  if v_dt not in ('sales', 'debit_note', 'credit_note') then
    raise exception 'Choose a sales invoice, a debit note or a credit note.' using errcode = 'restrict_violation';
  end if;
  if v_dt in ('debit_note', 'credit_note') and not public.acc_gate('acc.invoice.credit_debit_note.use', false) then
    raise exception 'Only Finance or an Admin can raise a debit or credit note.' using errcode = 'insufficient_privilege';
  end if;
  v_kind := case v_dt when 'sales' then 'Proforma' when 'debit_note' then 'Debit Note' else 'Credit Note' end;
  select * into cs from public.company_settings where tenant_id = v_ten;
  select public.ff_rules_tenant(v_ten) into v_rks;
  select name into v_me from public.profiles where id = auth.uid();

  if v_id is not null then
    select * into inv from public.invoices where id = v_id and tenant_id = v_ten and made_in_erp;
    if not found then raise exception 'That invoice does not exist.' using errcode = 'no_data_found'; end if;
    if inv.locked_at is not null then raise exception 'This invoice is created and locked. Correct it with a credit note.' using errcode = 'restrict_violation'; end if;
    v_kind := inv.doc_kind;
    if public.is_rks_tenant(v_ten) then
      select a.fingerprint, a.status into v_sent, v_sent_st from public.rks_invoice_approvals a where a.invoice_id = v_id and a.status in ('Waiting', 'Approved') and a.finalised_at is null
         and a.fingerprint = public._rks_appr_fingerprint(v_id) order by a.sent_at desc limit 1;
    end if;
    if nullif(p ->> 'expected_saved_at', '') is not null and inv.saved_at is not null and inv.saved_at <> (p ->> 'expected_saved_at')::timestamptz then
      raise exception 'Somebody else saved this invoice after you opened it. Close it and open it again to see their changes.' using errcode = 'restrict_violation';
    end if;
  end if;

  v_booking := nullif(p ->> 'booking_id', '')::uuid; v_ff := nullif(p ->> 'ff_shipment_id', '')::uuid;
  if v_booking is not null and not exists (select 1 from public.bookings where id = v_booking and tenant_id = v_ten) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if v_ff is not null and not exists (select 1 from public.ff_shipments where id = v_ff and tenant_id = v_ten) then raise exception 'That shipment does not exist.' using errcode = 'no_data_found'; end if;

  if v_dt = 'credit_note' or v_dt = 'debit_note' and nullif(p ->> 'against_invoice_id', '') is not null then
    select * into agn from public.invoices where id = (p ->> 'against_invoice_id')::uuid and tenant_id = v_ten;
    if not found or agn.doc_kind <> 'Tax Invoice' or agn.locked_at is null then
      raise exception 'Choose a Tax Invoice to raise this against.' using errcode = 'restrict_violation';
    end if;
  end if;

  v_party := coalesce(nullif(p ->> 'party_id', '')::uuid, agn.party_id);
  select * into party from public.parties where id = v_party;
  if not found then raise exception 'Choose the customer (Bill to) from the Parties master.' using errcode = 'restrict_violation'; end if;

  v_cur := coalesce(nullif(p ->> 'currency', ''), agn.currency, 'INR');
  if not exists (select 1 from public.currencies where tenant_id = v_ten and code = v_cur and active) then
    raise exception 'Currency % is not active. An Admin can switch it on in Master Data.', v_cur using errcode = 'restrict_violation';
  end if;
  v_rate := case when v_cur = 'INR' then 1 else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) end;
  if v_rks then
    if v_cur <> 'INR' then
      select case when coalesce(nullif(l ->> 'ex_rate', '')::numeric, 0) > 1 then (l ->> 'ex_rate')::numeric else coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) end
        into v_rate from jsonb_array_elements(p -> 'lines') l where coalesce(nullif(l ->> 'currency', ''), v_cur) = v_cur limit 1;
      if v_rate is null or v_rate <= 0 then raise exception 'A % invoice needs at least one % line with its exchange rate (INR per 1 %).', v_cur, v_cur, v_cur using errcode = 'restrict_violation'; end if;
    else v_rate := 1; end if;
  elsif v_cur <> 'INR' and v_rate <= 0 then raise exception 'Type the exchange rate (INR for 1 %).', v_cur using errcode = 'restrict_violation'; end if;

  v_gstin := nullif(upper(trim(party.gstin)), '');
  if v_gstin is not null and v_gstin ~ '^[0-9]{2}[A-Z0-9]{13}$' then v_code := left(v_gstin, 2);
  elsif party.state is not null then v_code := public.gst_state_code_from_name(party.state); end if;
  v_sname := public.gst_state_name(v_code);
  v_addr := coalesce(nullif(trim(concat_ws(', ', nullif(party.address_line, ''), nullif(party.city, ''), nullif(trim(concat_ws(' ', nullif(party.state, ''), nullif(party.postal_code, ''))), ''))), ''), party.address_raw);
  if (v_code is null and coalesce(party.country, '') !~* '^(india|in|ind)?$' and v_gstin is null) or party.gst_treatment = 'overseas' then
    v_treat := 'ZERO_RATED_LUT'; v_pos := 'Outside India'; v_sname := null;
  elsif v_code is null then
    raise exception 'This customer has no GSTIN and no state, so the tax type cannot be worked out. Add one on the party first.' using errcode = 'restrict_violation';
  else
    v_treat := case when party.gst_treatment in ('business_sez', 'sez_developer', 'deemed_export') then 'IGST' when v_code = coalesce(cs.state_code, '27') then 'CGST_SGST' else 'IGST' end;
    v_pos := v_sname;
  end if;
  if v_rks and v_cur = 'USD' then v_treat := 'ZERO_RATED_LUT'; end if;

  if jsonb_typeof(p -> 'lines') <> 'array' or jsonb_array_length(p -> 'lines') = 0 then
    raise exception 'Add at least one item.' using errcode = 'restrict_violation';
  end if;

  if v_id is null then
    perform set_config('app.erp_save', '1', true);
    if exists (select 1 from public.tenants t where t.id = v_ten and t.name ilike 'rks%') then
      v_pre := case v_kind when 'Proforma' then 'PF' when 'Credit Note' then 'CN' else 'DN' end;
      if coalesce((select s.is_test from public.ff_shipments s where s.id = v_ff), false) then
        v_n := public.next_document_number('rks_test_' || lower(v_pre), v_fy);
        v_no := 'TEST-' || v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');
      else
        v_n := public.next_document_number('rks_' || lower(v_pre), v_fy);
        v_no := v_pre || v_fy || '-' || lpad(v_n::text, 4, '0');
      end if;
    else
      v_pre := case v_kind when 'Proforma' then coalesce(nullif(cs.proforma_series, ''), 'KLPF') when 'Credit Note' then coalesce(nullif(cs.credit_note_series, ''), 'KLCN') else coalesce(nullif(cs.debit_note_series, ''), 'KLDN') end;
      v_n := public.next_document_number(v_pre, 'ALL');
      v_no := v_pre || v_fy || lpad(v_n::text, 6, '0');
    end if;
    insert into public.invoices (tenant_id, invoice_no, series, seq, type, doc_kind, status, made_in_erp, erp_ref, booking_id, ff_shipment_id, party_id,
                                 invoice_date, currency, created_by, prepared_by)
    values (v_ten, v_no, v_pre, v_n, 'AR', v_kind, 'Draft', true, v_no, v_booking, v_ff, v_party,
            coalesce(nullif(p ->> 'invoice_date', '')::date, current_date), v_cur, v_me, v_me)
    returning id into v_id;
    perform set_config('app.erp_save', '', true);
  else
    select coalesce(array_agg(upper(btrim(l.particulars))), '{}') into v_had from public.invoice_lines l where l.invoice_id = v_id and l.item_id is null;
    delete from public.invoice_lines where invoice_id = v_id;
  end if;

  for ln in select * from jsonb_array_elements(p -> 'lines') loop
    i := i + 1;
    q := coalesce(nullif(ln ->> 'qty', '')::numeric, 0);
    r := coalesce(nullif(ln ->> 'rate', '')::numeric, 0);
    lc := coalesce(nullif(ln ->> 'currency', ''), v_cur);
    if v_rks then
      ex := case when lc = 'INR' then 1 else coalesce(nullif(ln ->> 'ex_rate', '')::numeric, 0) end;
      if lc <> 'INR' and ex = 1 and coalesce(nullif(p ->> 'exchange_rate', '')::numeric, 0) > 1 then ex := (p ->> 'exchange_rate')::numeric; end if;
      fct := case when v_cur = 'INR' then ex when lc = v_cur then 1 else ex / v_rate end;
    else
      ex := case when lc = v_cur then 1 else coalesce(nullif(ln ->> 'ex_rate', '')::numeric, 0) end;
      fct := ex;
    end if;
    d := coalesce(nullif(ln ->> 'discount', '')::numeric, 0);
    if q <= 0 then raise exception 'Line %: quantity must be more than zero.', i using errcode = 'restrict_violation'; end if;
    if r < 0 then raise exception 'Line %: rate cannot be negative.', i using errcode = 'restrict_violation'; end if;
    if ex <= 0 then raise exception 'Line %: type the exchange rate (INR for 1 %).', i, lc using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.currencies where tenant_id = v_ten and code = lc and active) then
      raise exception 'Line %: currency % is not active.', i, lc using errcode = 'restrict_violation';
    end if;
    it := null;
    if nullif(ln ->> 'item_id', '') is not null then
      select * into it from public.invoice_items where id = (ln ->> 'item_id')::uuid and tenant_id = v_ten;  -- 1276: own company's items only
      if not found then raise exception 'Line %: that item is not in the Invoice Items master.', i using errcode = 'no_data_found'; end if;
    end if;
    if v_kind = 'Proforma' and public.is_rks_tenant(v_ten) then -- 3314: also a charge renamed on the line to another charge of the list takes that one's SAC
      if upper(btrim(coalesce(ln ->> 'particulars', ''))) is distinct from upper(btrim(coalesce(it.name, ''))) and public._rks_item_named(v_ten, ln ->> 'particulars') is not null then
        select * into it from public.invoice_items where id = public._rks_item_named(v_ten, ln ->> 'particulars');
      end if;
      if it.id is null and not (upper(btrim(coalesce(ln ->> 'particulars', ''))) = any (v_had)) then
        raise exception 'Line %: "%" is not in the Invoice items list. Pick the charge from the list, or add it to the list first.', i, coalesce(nullif(btrim(ln ->> 'particulars'), ''), 'no name') using errcode = 'restrict_violation';
      end if;
    end if;
    amt := round(q * r * fct, 2);
    inr_amt := round(q * r * ex, 2);
    d_pct := nullif(ln ->> 'discount_pct', '')::numeric;
    if d_pct is not null then
      if d_pct < 0 or d_pct > 100 then raise exception 'Line %: discount is a percentage from 0 to 100.', i using errcode = 'restrict_violation'; end if;
      d := round(amt * round(d_pct, 2) / 100, 2);
    end if;
    if d < 0 or d > amt then raise exception 'Line %: discount must be between zero and the amount.', i using errcode = 'restrict_violation'; end if;
    tx := amt - d;
    if nullif(ln ->> 'gst_rate', '') is not null and ((ln ->> 'gst_rate')::numeric < 0 or (ln ->> 'gst_rate')::numeric > 100) then
      raise exception 'Line %: GST %% must be from 0 to 100.', i using errcode = 'restrict_violation';
    end if;
    -- 1271: the GST rate typed on this invoice line wins; the Invoice Items master is only the starting value
    g := case when v_treat = 'ZERO_RATED_LUT' then 0 else coalesce(round(nullif(ln ->> 'gst_rate', '')::numeric, 2), case when party.gst_treatment in ('business_sez', 'sez_developer') then 0 end, it.gst_rate, 18) end;
    l_ig := 0; l_cg := 0; l_sg := 0; l_g := g;
    if v_treat = 'IGST' then l_ig := round(tx * g / 100, 2);
    elsif v_treat = 'CGST_SGST' then l_cg := round(tx * g / 200, 2); l_sg := l_cg; end if;
    tx_inr := round(inr_amt * (1 - coalesce(round(d_pct, 2), case when amt > 0 then d / amt * 100 else 0 end) / 100), 2);
    l_ig_inr := case when v_treat = 'IGST' then round(tx_inr * g / 100, 2) else 0 end;
    l_cg_inr := case when v_treat = 'CGST_SGST' then round(tx_inr * g / 200, 2) else 0 end;
    sub_inr := sub_inr + tx_inr; tax_inr := tax_inr + l_ig_inr + 2 * l_cg_inr;
    insert into public.invoice_lines (invoice_id, line_no, particulars, sac_code, qty, uom, rate, currency, ex_rate, taxable_amount, non_taxable_amount,
                                      igst_rate, igst_amount, cgst_rate, cgst_amount, sgst_rate, sgst_amount, tenant_id,
                                      item_id, narration, discount, discount_pct, gst_rate, amount, line_total, rate_source, rate_valid_to, inr_amount)
    values (v_id, i, coalesce(nullif(trim(ln ->> 'particulars'), ''), it.name, 'Item'), coalesce(it.sac_hsn, nullif(ln ->> 'sac_code', '')), q,
            coalesce(nullif(ln ->> 'uom', ''), it.default_uom, 'NOS'), r, lc, ex, tx, 0,
            case when v_treat = 'IGST' then g else 0 end, l_ig, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_cg, case when v_treat = 'CGST_SGST' then g / 2 else 0 end, l_sg,
            v_ten, it.id, nullif(ln ->> 'narration', ''), d, case when d_pct is null then null else round(d_pct, 2) end, l_g, amt, tx + l_ig + l_cg + l_sg,
            coalesce(nullif(ln ->> 'rate_source', ''), 'typed'), nullif(ln ->> 'rate_valid_to', '')::date, inr_amt);
    sub := sub + tx; igst := igst + l_ig; cg := cg + l_cg; sg := sg + l_sg;
  end loop;

  tax := igst + cg + sg;
  grand := sub + tax;
  if v_cur = 'INR' then ro := round(grand) - grand; end if;
  tot := grand + ro;

  perform set_config('app.erp_invoice_fn', '1', true);
  update public.invoices set
    discount_approved_by = null,
    party_id = v_party, party_name = coalesce(nullif(party.legal_name, ''), party.display_name), party_address = v_addr, party_gstin = v_gstin,
    party_state = v_sname, party_state_code = v_code,
    place_of_supply = v_pos, place_of_supply_code = v_code, tax_treatment = v_treat,
    lut_number = case when v_treat = 'ZERO_RATED_LUT' then cs.lut_number else null end,
    invoice_date = coalesce(nullif(p ->> 'invoice_date', '')::date, invoice_date), due_date = coalesce(nullif(p ->> 'due_date', '')::date, nullif(p ->> 'invoice_date', '')::date, invoice_date),
    currency = v_cur, fx_rate = v_rate, booking_id = v_booking, ff_shipment_id = v_ff, against_invoice_id = agn.id,
    subtotal = sub, tax_total = tax, round_off = ro, grand_total = tot, total_inr = case when v_rks and v_cur <> 'INR' then round(sub_inr + tax_inr, 2) else round(tot * v_rate, 2) end,
    amount_in_words = public.amount_in_words(tot, v_cur), notes = nullif(p ->> 'notes', ''), remarks = nullif(p ->> 'remarks', ''),
    saved_at = clock_timestamp(),
    bill_type = case when (v_ff is null and v_booking is null) or v_kind not in ('Proforma', 'Tax Invoice') then null when p ->> 'bill_type' in ('freight', 'local', 'additional_local') then p ->> 'bill_type' else bill_type end,
    rate_source_note = nullif(p ->> 'rate_source_note', ''), terms = coalesce(nullif(p ->> 'terms', ''), terms)
  where id = v_id;
  perform set_config('app.erp_invoice_fn', '', true);
  if v_sent is not null and v_sent is distinct from public._rks_appr_fingerprint(v_id) then
    raise exception 'This proforma is %. Press Take back first, then change it and send it again.', case v_sent_st when 'Approved' then 'approved' else 'with the approvers' end using errcode = 'restrict_violation';
  end if;
  return v_id;
end $function$
;
drop index if exists public.notifications_link_idx;
