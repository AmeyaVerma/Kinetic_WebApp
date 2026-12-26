-- 3403 (F104, F158). RKS only. "Payment received" on the Lifecycle follows the sales invoices: it ticks itself once every live one is settled (TDS and round-off
-- count, which the old sum left out) and unticks itself when a new unpaid one is added. An invoice is open by the same test as the DO block. "Draft pushed to
-- Zoho Books" ticks itself once every issued tax invoice of the booking is in Zoho, on the day the last one went in (its invoice date where that day is not kept), and
-- is never shown as the booking's stage, as it is our own bookkeeping. Nothing else about these steps changes.
insert into public._functions_before (migration, signature, body)
select 3403, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.ff_invoice_step_sync(uuid)', 'public.guard_money_step_admin()', 'public.ff_recompute_lifecycle(uuid)']) x on conflict do nothing;

-- the live sales invoices of a booking that are not settled, by number; null when none
create or replace function public._rks_open_sales(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $function$
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'an invoice'), ', ' order by i.invoice_date, coalesce(i.erp_ref, i.invoice_no)) from public.invoices i
   where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false)
     and ((i.doc_kind = 'Tax Invoice' and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')) or (i.doc_kind = 'Proforma' and i.made_in_erp and coalesce(i.status, '') not in ('Cancelled', 'Void')))
     and not (coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid'
           or coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id) <= 0.005) $function$;
revoke all on function public._rks_open_sales(uuid) from public, anon, authenticated;

create or replace function public._rks_money_steps_sync(p_ff uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; pre text; v_step uuid; v_open text; v_on date; v_n int; v_in int; v_day date;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found or s.booking_type is null then return; end if;
  pre := case when s.booking_type = 'Import' then 'imp_' else 'exp_' end;
  select id into v_step from public.ff_steps_raw(p_ff) where code = pre || 'payment';
  v_open := public._rks_open_sales(p_ff);
  if v_open is not null then
    update public.ff_lifecycle_ticks set unticked_at = now(), unticked_by_name = 'Invoicing', untick_reason = 'Not paid yet: ' || v_open
     where ff_shipment_id = p_ff and step_id = v_step and unticked_at is null and not skipped;
    if found then
      update public.ff_step_dates d set step_date = null, version = d.version + 1, updated_at = now(), updated_by_name = 'Invoicing' where d.ff_shipment_id = p_ff and d.step_code = pre || 'payment' and d.step_date is not null;
      perform public.ff_recompute_lifecycle(p_ff);
    end if;
  else
    -- the last day money came in on this booking's sales invoices; no recorded payment, no tick
    select max(r.received_on) into v_on from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id
     where i.ff_shipment_id = p_ff and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false) and r.voided_at is null;
    if v_on is not null then perform public.ff_auto_tick(p_ff, pre || 'payment', v_on, 'Invoicing'); end if;
  end if;
  begin
    select count(*), count(i.zoho_invoice_id), max(coalesce((coalesce(i.zoho_pushed_at, i.zoho_synced_at) at time zone 'Asia/Kolkata')::date, i.invoice_date)) into v_n, v_in, v_day from public.invoices i
     where i.ff_shipment_id = p_ff and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and not coalesce(i.is_test, false);
    if v_n > 0 and v_n = v_in and not exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) x on x.id = t.step_id where t.ff_shipment_id = p_ff and x.code = pre || 'zoho_draft' and t.unticked_at is null) then
      perform set_config('app.zoho_step', '1', true);
      perform public.ff_auto_tick(p_ff, pre || 'zoho_draft', coalesce(v_day, (now() at time zone 'Asia/Kolkata')::date), 'Invoicing');
    end if;
  exception when others then null; -- the payment step above stands
  end;
  perform set_config('app.zoho_step', '', true);
end $function$;
revoke all on function public._rks_money_steps_sync(uuid) from public, anon, authenticated;

do $x$
declare r text[]; d text;
begin
  foreach r slice 1 in array array[
    ['public.ff_invoice_step_sync(uuid)', '  pre := case when s.booking_type = ''Import''', '  if public.is_rks_tenant(s.tenant_id) then perform public._rks_money_steps_sync(p_ff); return; end if; -- 3403
  pre := case when s.booking_type = ''Import'''],
    ['public.guard_money_step_admin()', '  if auth.uid() is not null
', '  if auth.uid() is not null
     and not (tg_op = ''INSERT'' and pg_trigger_depth() > 1 and coalesce(current_setting(''app.zoho_step'', true), '''') = ''1'') -- 3403: the ERP itself, once the invoices are in Zoho
'],
    ['public.ff_recompute_lifecycle(uuid)', 'and not t.skipped order by st.seq desc limit 1;', 'and not t.skipped
       and not (coalesce(st.code, '''') in (''imp_zoho_draft'', ''exp_zoho_draft'') and public.is_rks_tenant(s.tenant_id)) order by st.seq desc limit 1;']
  ] loop
    d := pg_get_functiondef(r[1]::regprocedure);
    if length(d) - length(replace(d, r[2], '')) <> length(r[2]) then raise exception '3403: % is not as expected near: %', r[1], left(r[2], 60); end if;
    execute replace(d, r[2], r[3]);
  end loop;
end $x$;
