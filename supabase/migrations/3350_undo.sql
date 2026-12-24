-- Undo of 3350. Puts the changed functions back and removes the new RKS sheet functions. The rebate invoices table and the new columns stay
-- (nothing is deleted); drop them by hand only when they are empty.
drop trigger if exists ab_guard_rks_rebate_line on public.invoice_lines;
drop function if exists public.guard_rks_rebate_line();
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.rks_today_items()', $n$date_trunc('month', case when public.is_rks_tenant(v_t) then public.booking_request_date(f.id) else (f.created_at at time zone 'Asia/Kolkata')::date end)::date = v_pm$n$, $o$date_trunc('month', f.created_at at time zone 'Asia/Kolkata')::date = v_pm$o$],
    array['public._soa_settle_rows(uuid)', $n$date_trunc('month', case when public.is_rks_tenant(p_ten) then coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = s.id and d.step_code in ('imp_request', 'exp_request')), (s.created_at at time zone 'Asia/Kolkata')::date)
                                            else public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at) end) = mo.mo)$n$, $o$date_trunc('month', public.soa_booking_day(s.booking_type, s.pol_etd, s.pod_eta, s.created_at)) = mo.mo)$o$],
    array['public.agent_soa_month(uuid,date)', $n$    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from (select y.booking_id, y.ref, y.lane, y.prepaid, y.containers,   -- 3350
                   case when public.is_rks_tenant(v_t) then coalesce((select min(d.step_date) from public.ff_step_dates d where d.ff_shipment_id = y.booking_id and d.step_code in ('imp_request', 'exp_request')), y.made) else y.made end as made
              from public._fin_bookings(array[v_t]) y) x
      join public.ff_shipments s on s.id = x.booking_id$n$, $o$    select x.booking_id, x.ref, x.lane, x.made, x.prepaid, x.containers
      from public._fin_bookings(array[v_t]) x
      join public.ff_shipments s on s.id = x.booking_id$o$],
    array['public.soa_admin(text)', $n$  if public.is_rks_tenant(public.auth_tenant_id()) and not public.is_company_admin(public.auth_tenant_id()) then   -- 3350
    raise exception 'The Statement of Account is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  if public.ff_rules_tenant(public.auth_tenant_id()) then$n$, $o$  if public.ff_rules_tenant(public.auth_tenant_id()) then$o$],
    array['public.soa_mark_sent(uuid,text)', $n$sent_note = nullif(trim(coalesce(p_note, '')), '') where id = p_month;
  perform set_config('app.soa_fn', '', true);$n$, $o$sent_note = nullif(trim(coalesce(p_note, '')), '') where id = p_month;$o$],
    array['public.soa_mark_sent(uuid,text)', $n$  perform set_config('app.soa_fn', '1', true);   -- 3350
  update public.soa_months set sent_at = now()$n$, $o$  update public.soa_months set sent_at = now()$o$],
    array['public.soa_reopen(uuid,text)', $n$set status = 'Reopened', completed_by = null, completed_at = null,
         sent_at = case when public.is_rks_tenant(m.tenant_id) then null else sent_at end, sent_by = case when public.is_rks_tenant(m.tenant_id) then null else sent_by end where$n$, $o$set status = 'Reopened', completed_by = null, completed_at = null where$o$],
    array['public.soa_finalise(uuid,boolean)', $n$bf_snapshot = v_snap, sheet_snapshot = v_sheet, own_net = v_net - v_bf, disputed_carried$n$, $o$bf_snapshot = v_snap, disputed_carried$o$],
    array['public.soa_finalise(uuid,boolean)', $n$  if public.is_rks_tenant(m.tenant_id) then   -- 3350
    v_sheet := public._rks_soa_build(m.tenant_id, m.agent_id, m.month);
    if (v_sheet -> 'totals' ->> 'no_terms')::int > 0 then
      raise exception 'Freight terms (Collect or Prepaid) are not set on %. Set them first; the rebate depends on them.',
        (select string_agg(r ->> 'ref', ', ') from jsonb_array_elements(v_sheet -> 'rows') r where r ->> 'terms' is null) using errcode = 'restrict_violation';
    end if;
    v_coll := (v_sheet -> 'totals' ->> 'to_invoice')::numeric; v_exp := (v_sheet -> 'totals' ->> 'credits')::numeric;
    if exists (select 1 from public.soa_rebate_invoices i where i.month_id = m.id and i.status = 'Raised' and i.amount <> v_coll) then
      raise exception 'The debit note already raised for this month is for another amount. Cancel it first, then approve and raise it again.' using errcode = 'restrict_violation';
    end if;
  end if;
  select coalesce(sum(owed_amount), 0) into v_gb from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';$n$, $o$  select coalesce(sum(owed_amount), 0) into v_gb from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';$o$],
    array['public.soa_finalise(uuid,boolean)', $n$v_disp integer; v_next uuid; v_sheet jsonb;$n$, $o$v_disp integer; v_next uuid;$o$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3350 undo: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;
create or replace function public._soa_own_net(p_month uuid)
returns numeric language plpgsql stable security definer set search_path to 'public' as $$
declare m public.soa_months%rowtype; v_c numeric; v_e numeric; v_g numeric;
begin
  select * into m from public.soa_months where id = p_month;
  if not found then return 0; end if;
  select coalesce(sum(billed_usd) filter (where kind = 'collection'), 0), coalesce(sum(billed_usd) filter (where kind = 'expense'), 0) into v_c, v_e from public.soa_lines where month_id = m.id;
  select coalesce(sum(owed_amount), 0) into v_g from public.soa_giveback where soa_id = m.id and dispute_status = 'Agreed';
  return round(v_c - v_e + coalesce(m.opening_balance, 0) - v_g, 2);
end $$;
drop function if exists public.rks_soa_cancel_rebate_invoice(uuid, text);
drop function if exists public.rks_soa_raise_rebate_invoice(uuid);
drop function if exists public.rks_soa_counts();
drop function if exists public.rks_soa_sheet(uuid, date);
drop function if exists public._rks_soa_missing(uuid, uuid, date);
drop function if exists public._rks_soa_admin();
drop function if exists public._rks_soa_build(uuid, uuid, date);
drop function if exists public._rks_soa_bookings(uuid);
