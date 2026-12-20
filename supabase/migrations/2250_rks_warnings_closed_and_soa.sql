-- 2250 · RKS warnings and Home to-do: bugs found in the full-site test (20 Dec, Ameya: "fix both laptop and mobile bugs").
--
-- 1. Closed bookings (closed_at set) were still listed in the Warnings panel and the Home to-do. The app treats a booking as closed
--    when lc_closed OR closed_at is set (src/components/ops/data.ts); these two functions only checked lc_closed, so RKSF2627000001-006
--    (closed 14-15 Dec) showed "Containers says N but 0 rows", "Vessel set but ETD is missing" and "Import booking has no agent".
-- 2. "Agent SOAs for <last month> not made" counted every agent with no SOA for last month, even agents with no booking that month
--    (Nov 2026: 9 agents, while the SOA page shows 0 agent bookings). It now counts only agents with a booking made that month
--    (IST month of created_at, the same rule as the SOA page, SoaHub.tsx bookingsBy).
-- 3. "SOA in Draft for more than 7 days" showed only the month ("Dec 2026"); it now names the agent too.
--
-- Only these lines change; everything else is the live text of both functions as of 20 Dec 2026.
-- Undo: 2250_undo.sql (puts back the 20 Dec text).

create or replace function public.rks_warnings()
 returns table(rule text, ff_id uuid, ref text, message text, fix_tab text)
 language plpgsql
 stable
 set search_path to 'public'
as $function$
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

create or replace function public.rks_today_items()
 returns table(item_key text, band text, title text, detail text, n integer, link text, not_today_n integer)
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_pm date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')) - interval '1 month')::date; v_n int;
begin
  if v_t is null or not public.ff_rules_tenant(v_t) then return; end if;
  return query
  with items as (
    select 'etd_passed:' || w.ff_id::text as k, 'overdue'::text as bd, 'ETD passed, not sailed'::text as ti, coalesce(w.ref, '') as de, 1 as nn, '/freight/' || w.ff_id::text as lk
      from public.rks_warnings() w where w.rule = 'etd_passed'
    union all
    -- 2250: the agent's name with the month, so the row says whose SOA it is
    select 'soa_draft:' || m.id::text, 'overdue', 'SOA in Draft for more than 7 days', coalesce(nullif(trim(a.name), '') || ' · ', '') || to_char(m.month, 'Mon YYYY'), 1, '/soa'
      from public.soa_months m left join public.agents a on a.id = m.agent_id
     where m.tenant_id = v_t and lower(m.status) = 'draft' and m.created_at < now() - interval '7 days'
        and (public.is_admin() or public.can('soa.page.view'))
    union all
    select 'warnings', 'overdue', 'Warnings to fix', '', count(*)::int, '/' from public.rks_warnings() w where w.rule <> 'etd_passed' having count(*) > 0
    union all
    select 'etd_today:' || f.id::text, 'today', 'ETD today', f.ref, 1, '/freight/' || f.id::text
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and f.closed_at is null  -- 2250
       and coalesce(f.pol_etd, f.etd)::date = v_today
    union all
    select 'fx_today', 'today', 'Enter today''s exchange rate', '', 1, '/' from public.rks_warnings() w where w.rule = 'fx_rate'
    union all
    select 'docs_soon:' || f.id::text, 'week', 'ETD within 3 days, documents incomplete', f.ref, 1, '/freight/' || f.id::text || '?tab=documents'
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and f.closed_at is null  -- 2250
       and coalesce(f.pol_etd, f.etd)::date between v_today and v_today + 3
       and public.rks_step_docs_missing(f.id)
    union all
    select 'arriving:' || f.id::text, 'week', 'Arriving at port within 7 days', f.ref, 1, '/freight/' || f.id::text
      from public.ff_shipments f where f.tenant_id = v_t and not f.is_test and f.deleted_at is null and f.parent_id is null and not coalesce(f.lc_closed, false)
       and f.closed_at is null  -- 2250
       and f.booking_type = 'Import' and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date between v_today and v_today + 7
    union all
    select 'agent_soa_missing', 'week', 'Agent SOAs for ' || to_char(v_pm, 'Mon YYYY') || ' not made', '', count(*)::int, '/soa'
      from public.agents a where a.tenant_id = v_t and (public.is_admin() or public.can('soa.page.view'))
       and not exists (select 1 from public.soa_months m where m.agent_id = a.id and m.month = v_pm)
       and not exists (select 1 from public.soa_nothing_to_settle z where z.agent_id = a.id and z.month = v_pm)
       -- 2250: only agents with a booking made that month (IST), as on the SOA page
       and exists (select 1 from public.ff_shipments f where f.tenant_id = v_t and f.agent_ref = a.id and not f.is_test and f.deleted_at is null and f.parent_id is null
                     and date_trunc('month', f.created_at at time zone 'Asia/Kolkata')::date = v_pm)
      having count(*) > 0
  )
  select i.k, case when coalesce(s.not_today_n, 0) >= 3 then 'overdue' else i.bd end, i.ti, i.de, i.nn, i.lk, coalesce(s.not_today_n, 0)
    from items i left join public.rks_today_state s on s.user_id = auth.uid() and s.item_key = i.k
   where not coalesce(s.done, false) and (s.not_today_on is distinct from v_today or coalesce(s.not_today_n, 0) >= 3)
   order by 2, 4;
end $function$;

-- 4. Settings > Company: the GSTIN lookup switch never showed. It read company_settings directly, but signed-in users cannot read
--    that table (0267 revoked select), so the read failed with 403 and the card hid itself. The switch now reads its state here
--    (Admin only, the same people rks_set_gstin_lookup lets change it).
create or replace function public.rks_gstin_lookup_on()
returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is null or v_ten is null or public.auth_role() is distinct from 'admin' then return null; end if;
  return coalesce((select s.gstin_lookup_on from public.company_settings s where s.tenant_id = v_ten limit 1), false);
end $$;
revoke all on function public.rks_gstin_lookup_on() from public, anon;
grant execute on function public.rks_gstin_lookup_on() to authenticated;

-- 5. The bell's live alerts (rks_alerts) had the same gap: closed bookings 001 and 006 showed "ETA passed ... no container is marked
--    discharged yet". Every booking filter there reads `coalesce(f.lc_closed, false) = false` (10 places, all on alias f); each now
--    also needs closed_at empty. Patched in place, as 0681 did, so nothing else in the function changes. Safe to run twice.
-- 6. The bell showed every live alert with the time it was opened (Ameya: "fix the bell times"). The app now labels live alerts as a
--    live check instead of a time; an ETA change, which does have a real time, now says when it was changed (India time).
do $$
declare d text; o text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  o := d;
  if d not like '%f.closed_at is null%' then
    d := replace(d, 'coalesce(f.lc_closed, false) = false', 'coalesce(f.lc_closed, false) = false and f.closed_at is null');
  end if;
  if d not like '%changed '' || to_char(a.changed_at%' then
    d := replace(d, $r$'DD Mon'), '-'), '/freight/' || f.id, 'eta-' || a.id$r$,
                    $r$'DD Mon'), '-') || ' · changed ' || to_char(a.changed_at at time zone 'Asia/Kolkata', 'DD Mon, HH24:MI'), '/freight/' || f.id, 'eta-' || a.id$r$);
  end if;
  if d <> o then execute d; end if;
end $$;
