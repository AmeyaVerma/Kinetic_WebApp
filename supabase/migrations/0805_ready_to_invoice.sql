-- 0805 (M6 item N6): a ready-to-invoice check, as a function and as a warning-icon item.
-- WRITTEN AND PROVED (0805_proof.sql), NOT APPLIED to live. Needs 0800, 0803 and 0804. No data is changed.
--
-- rks_ready_to_invoice(p_ff) -> (ready, containers_ok, agent_ok, rates_ok, missing text[])
--   containers  Sea FCL only: at least the booked count of container rows (at least one), each with a container number and a type.
--   agent       the booking has an agent (agent_ref, else the agent name text).
--   rates       agent rates filled: Sea FCL = a rate (sell or buy not 0) for every box type of the booking (0803's box rule);
--               other modes = at least one agent rate that is not 0.
--   missing     the plain words of what is missing, e.g. {container numbers, agent rates}.
-- It runs with owner rights so it can see whether agent rates exist, but it returns only yes/no and those words: never an amount,
-- currency or rate. It answers only for a booking the caller may read (the same test as ff_shipments_read, 0831); otherwise no row.
-- rks_warnings (redefined whole from 0804's text) gets one more rule, not_ready_to_invoice: a booking that has sailed or later
-- (stage engine, 0800), has no invoice yet and is not ready. Every other rule is unchanged.
-- Rollback: re-run 0804; drop function public.rks_ready_to_invoice(uuid).

create or replace function public.rks_ready_to_invoice(p_ff uuid)
returns table (ready boolean, containers_ok boolean, agent_ok boolean, rates_ok boolean, missing text[])
language plpgsql stable security definer set search_path = public as $$
declare s record; v_rows int; v_no_num int; v_no_type int; v_c boolean; v_a boolean; v_r boolean; v_miss text[] := '{}';
begin
  select f.id, f.mode, f.number_of_containers::text as booked, f.agent_ref, f.agent_name into s
    from public.ff_shipments f
   where f.id = p_ff and f.tenant_id = public.auth_tenant_id() and f.deleted_at is null
     and public.acc_gate_any(array['bookings.list.view','rb.overview.view','rb.shipment.view','tracker.page.view','detention.page.view','acc.invoices.view','rb.invoicing.view','agents.profile.view','agents.reports.view','cust.shipments.view','cust.profile.view','dsr.import.view','dsr.export.view','dsr.sheets.view'], public.can_read_ff());
  if not found then return; end if;

  if coalesce(s.mode, 'Sea FCL') = 'Sea FCL' then
    select count(*), count(*) filter (where btrim(coalesce(c.container_no, '')) = ''), count(*) filter (where btrim(coalesce(c.size_type, '')) = '')
      into v_rows, v_no_num, v_no_type from public.ff_containers c where c.ff_shipment_id = p_ff;
    v_c := v_rows >= greatest(public.rks_lead_int(s.booked), 1) and v_no_num = 0 and v_no_type = 0;
    if v_rows = 0 then v_miss := v_miss || 'containers'::text;
    else
      if v_rows < public.rks_lead_int(s.booked) then v_miss := v_miss || (format('%s of %s containers', v_rows, public.rks_lead_int(s.booked)))::text; end if;
      if v_no_num > 0 then v_miss := v_miss || 'container numbers'::text; end if;
      if v_no_type > 0 then v_miss := v_miss || 'container types'::text; end if;
    end if;
    v_r := exists (select 1 from public.rks_booking_box_types(p_ff))
       and not exists (select 1 from public.rks_booking_box_types(p_ff) x
                        where not exists (select 1 from public.ff_agent_rates r where r.ff_shipment_id = p_ff and r.container_type = x.size_type
                                            and (r.sell_rate <> 0 or r.buy_rate <> 0)));
  else
    v_c := true;
    v_r := exists (select 1 from public.ff_agent_rates r where r.ff_shipment_id = p_ff and (r.sell_rate <> 0 or r.buy_rate <> 0));
  end if;

  v_a := s.agent_ref is not null or btrim(coalesce(s.agent_name, '')) <> '';
  if not v_a then v_miss := v_miss || 'agent'::text; end if;
  if not v_r then v_miss := v_miss || 'agent rates'::text; end if;

  return query select (v_c and v_a and v_r), v_c, v_a, v_r, v_miss;
end $$;
revoke all on function public.rks_ready_to_invoice(uuid) from public, anon;
grant execute on function public.rks_ready_to_invoice(uuid) to authenticated;

-- rks_warnings: 0804's text plus the not_ready_to_invoice rule.
create or replace function public.rks_warnings()
 RETURNS TABLE(rule text, ff_id uuid, ref text, message text, fix_tab text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if not exists (select 1 from public.tenants t where t.id = public.auth_tenant_id() and t.name ilike 'rks%') then return; end if;
  return query
  with b as (
    select f.* from public.ff_shipments_read() f
     where f.tenant_id = public.auth_tenant_id() and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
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
  select 'delivered_no_invoice', b.id, b.ref, 'Delivered but no invoice raised', 'invoicing'
    from b where exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id
                          where t.ff_shipment_id = b.id and t.unticked_at is null and not t.skipped and s.code in ('imp_cfs_out', 'imp_empty_drop', 'exp_empty_return'))
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.deleted_at is null)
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
     and not exists (select 1 from public.invoices i where i.ff_shipment_id = b.id and i.deleted_at is null)
  union all
  select 'fx_rate', null::uuid, null::text, 'No exchange rate entered today', 'fx'
   where extract(isodow from v_today) <> 7
     and (public.is_admin() or public.can('home.fx_rate'))
     and not exists (select 1 from public.fx_rates r where r.rate_date = v_today and r.currency = 'USD');
end $function$;
revoke all on function public.rks_warnings() from public, anon;
grant execute on function public.rks_warnings() to authenticated;
