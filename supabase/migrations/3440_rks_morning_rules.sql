-- 3440 (M1): the rules behind the morning summary of RKS. Fixed rules and sentences, facts only: nothing outside this database is asked.
--  * One function per department. Each hands back lines: what to look at, a short tag ("Today", "4 days"), how urgent it is, and the page it opens.
--  * The rules stand in rks_check_rules beside the weekly ones (reports = {morning}); the weekly check does not read them.
--  * A line that states the same fact as a weekly row uses the weekly row's key, so "This is fine" said on one also holds on the other.
--  * What customers owe, what vendors are owed, free days and the DO block come from the functions the screens use, so the figures agree.
-- Nobody but the database itself can run any of this (3441 adds the one reader). RKS only.

-- "22 Dec"; the year is added only for a day more than 300 days away
create or replace function public._rks_mng_day(p date, p_day date) returns text language sql immutable set search_path to 'public' as $$
  select to_char(p, case when abs(p - p_day) <= 300 then 'FMDD Mon' else 'FMDD Mon YYYY' end)
$$;
-- "a, b and c"
create or replace function public._rks_mng_and(p text[]) returns text language sql immutable set search_path to 'public' as $$
  select case when cardinality(p) > 1 then array_to_string(p[1:cardinality(p) - 1], ', ') || ' and ' || p[cardinality(p)] else p[1] end
$$;
create or replace function public._rks_mng_n(p bigint, p_word text) returns text language sql immutable set search_path to 'public' as $$ select p || ' ' || p_word || case when p = 1 then '' else 's' end $$;

-- the open bookings with the words every line starts with: "13X20, NITCO LTD, TNS"
create or replace function public._rks_mng_bookings(p_tenant uuid, p_day date)
returns table(id uuid, ref text, btype text, customer text, line text, boxes text, n integer, numbered integer, etd date, eta date, sailed_on date, arrived_on date, pol text, pod text, ship text, onward text, free_days integer, terms text, do_upto date)
language sql stable security definer set search_path to 'public' as $$
  select o.id, o.ref, o.btype, coalesce(nullif(regexp_replace(btrim(o.customer), '\s+', ' ', 'g'), ''), 'No customer'), nullif(btrim(s.line_name), ''),
         coalesce(c.boxes, case when o.boxes > 0 then o.boxes || coalesce('X' || nullif(left(btrim(s.size_of_container), 2), ''), case when o.boxes = 1 then ' container' else ' containers' end) end),
         greatest(coalesce(o.box_rows, 0), coalesce(o.boxes, 0)), o.box_numbers, o.etd, o.eta, o.sailed_on, case when o.arrived_on <= p_day then o.arrived_on end,
         coalesce(nullif(btrim(s.port_of_loading), ''), nullif(btrim(s.origin), '')), nullif(btrim(s.destination), ''), nullif(btrim(concat_ws(' ', nullif(btrim(s.vessel_name), ''), nullif(btrim(s.voyage_no), ''))), ''),
         case when public.ff_fpod_differs(s.fpod, s.destination) and not coalesce(s.fpod_port_id = s.destination_port_id, false) then btrim(s.fpod) end, s.free_days, nullif(btrim(s.mbl_freight_terms), ''), s.do_valid_upto
    from public._rks_chk_open(p_tenant, p_day) o join public.ff_shipments s on s.id = o.id
    left join lateral (select string_agg(g.k || 'X' || g.z, ', ' order by g.z) boxes from (select count(*) k, left(btrim(x.size_type), 2) z from public.ff_containers x where x.ff_shipment_id = o.id group by 2) g where g.z ~ '^[0-9]{2}$') c on true
$$;
-- steps ticked on a booking. "Not needed" (skipped) means nothing is left to do, not that the paper came or that the agent holds it.
create or replace function public._rks_mng_steps(p_tenant uuid) returns table(id uuid, code text, day date, skipped boolean) language sql stable security definer set search_path to 'public' as $$
  select t.ff_shipment_id, l.code, max(t.done_on), bool_and(coalesce(t.skipped, false)) from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id and l.tenant_id = p_tenant
   where t.unticked_at is null and l.code in ('imp_job_order', 'imp_odex_filing', 'imp_obl_received', 'imp_agent_hold', 'imp_do_received', 'imp_do_release_cha', 'exp_si', 'exp_vgm', 'exp_gate_in') group by 1, 2
$$;

-- Containers ----------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_mng_containers(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select * from public._rks_mng_bookings(p_tenant, p_day)),
  c as materialized (select x.ff_shipment_id id, count(*) n, count(x.empty_dropoff_on) back, count(*) filter (where x.port_out_on is not null and x.fpod_in_on is null and x.empty_dropoff_on is null) moving,
                            max(x.port_out_on) filter (where x.fpod_in_on is null) left_on, count(*) filter (where x.discharged_on is null) no_in
                       from public.ff_containers x join public.ff_shipments s on s.id = x.ff_shipment_id where s.tenant_id = p_tenant and s.deleted_at is null group by 1)
  -- last free day: from 5 days before, until every container is back. A booking on hold stays here, because the line keeps counting.
  select 'm_free_end', 'm_free_end:' || r.ff_id || ':' || r.day, case when r.left_days < 0 then 'late' when r.left_days = 0 then 'today' else 'soon' end, r.ff_id, r.ref,
         concat_ws(', ', coalesce(b.boxes, public._rks_mng_n(c.n, 'container')), regexp_replace(btrim(r.customer), '\s+', ' ', 'g'), nullif(r.line, '')) || ': ' || public._rks_mng_n(r.n, 'container') || case when r.n = 1 then ' is' else ' are' end || ' still out'
           || case when r.left_days = 0 then ' and today is ' || case when r.n = 1 then 'its' else 'their' end || ' last free day' when r.left_days < 0 then ', last free day was ' || public._rks_mng_day(r.day, p_day) else ', last free day ' || public._rks_mng_day(r.day, p_day) end,
         case when r.left_days <= 1 or r.n <= 4 then r.nos || '. ' else '' end || case when c.back = 0 then 'None is back yet.' when c.back + r.n = c.n then case when c.back = 1 then 'The other one is back.' else 'The other ' || c.back || ' are back.' end else c.back || ' of ' || c.n || ' are back.' end,
         case when r.left_days = 0 then 'Today' when r.left_days = 1 then 'Tomorrow' when r.left_days < 0 then public._rks_mng_n(-r.left_days, 'day') || ' late' else r.left_days || ' days' end,
         case when r.left_days <= 0 then 'red' else 'amber' end, r.left_days <= 0, 100 + greatest(r.left_days, -99), '/mnr-tracking/' || r.ff_id
    from public._return_due(p_tenant, 5) r join c on c.id = r.ff_id left join b on b.id = r.ff_id
  union all
  select 'm_free_days', 'free_days:' || z.ff_id, '', z.ff_id, z.ref, concat_ws(', ', b.boxes, coalesce(b.customer, regexp_replace(btrim(z.customer), '\s+', ' ', 'g')), b.line) || ': ' || public._rks_mng_n(z.n, 'container') || case when z.n = 1 then ' is' else ' are' end || ' here since ' || public._rks_mng_day(z.since, p_day) || ' and free days are not set',
         'The last day cannot be counted until they are typed or the DO comes.', 'No free days', 'red', false, 101, '/freight/' || z.ff_id || '?tab=shipment'
    from public._free_days_not_set(p_tenant) z left join b on b.id = z.ff_id
  union all
  select 'm_icd_in', 'm_icd_in:' || b.id, c.moving::text, b.id, b.ref, concat_ws(', ', b.boxes, b.customer, b.line) || ': ' || c.moving || ' of ' || public._rks_mng_n(c.n, 'container') || case when c.moving = 1 then ' is' else ' are' end || ' not in at ' || b.onward,
         case when c.moving = 1 then 'Left' else 'Last left' end || ' the port on ' || public._rks_mng_day(c.left_on, p_day) || '.', 'To check', 'grey', false, 200, '/mnr-tracking/' || b.id
    from b join c on c.id = b.id where b.btype = 'Import' and b.onward is not null and c.moving > 0 and c.left_on <= p_day - 2
  union all
  select 'm_port_in', 'arrival_dates:' || b.id, '', b.id, b.ref, concat_ws(', ', b.boxes, b.customer, b.line) || ': ETA was ' || public._rks_mng_day(b.eta, p_day) || ' and ' || case when c.no_in = c.n then 'no container has a Port in date' else c.no_in || ' of ' || c.n || ' containers have no Port in date' end,
         null, 'To check', 'grey', false, 210, '/mnr-tracking/' || b.id
    from b join c on c.id = b.id where b.btype = 'Import' and b.eta <= p_day - 4 and c.no_in > 0
$$;

-- Documents and delivery orders ---------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_mng_documents(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $$
  with k as materialized (select * from public._rks_mng_steps(p_tenant)),
  b as materialized (
    select x.*, concat_ws(', ', x.boxes, x.customer, x.line) head, coalesce(x.arrived_on, case when x.eta < p_day then x.eta end) here,
           exists (select 1 from k where k.id = x.id and k.code = 'imp_do_received') or exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = x.id and f.slot = 'DO' and f.deleted_at is null and f.prev_use_id is null) do_in,
           exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received') bl_in, exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received' and k.skipped) bl_skip, exists (select 1 from k where k.id = x.id and k.code = 'imp_agent_hold' and not k.skipped) agent_hold,
           array_remove(array[case when not exists (select 1 from k where k.id = x.id and k.code = 'imp_odex_filing') then 'not filed on Odex' end,
             -- an ICD booking needs no job order
             case when x.onward is null and not exists (select 1 from k where k.id = x.id and k.code = 'imp_job_order') then 'job order not sent' end], null) undone
      from public._rks_mng_bookings(p_tenant, p_day) x where x.btype = 'Import' and not exists (select 1 from k where k.id = x.id and k.code = 'imp_do_release_cha')),
  d as materialized (select b.*, public._rks_do_block_reason(b.id) why, o.n gone from b
                      left join lateral (select count(*) n from public.ff_containers c where c.ff_shipment_id = b.id and coalesce(c.cfs_out_on, c.fpod_out_on, c.empty_dropoff_on) <= p_day) o on true where b.do_in or b.here is not null),
  owed as materialized (select o.ff_shipment_id id, sum(o.inr) inr from public._rks_owed(p_tenant) o where o.src = 'erp' group by 1)
  select 'm_do_ready', 'm_do_ready:' || d.id, '', d.id, d.ref, d.head || ': DO received, every invoice paid, DO not released yet', case when d.gone > 0 then public._rks_mng_n(d.gone, 'container') || case when d.gone = 1 then ' has' else ' have' end || ' already gone out.' end,
         'Can go', 'green', false, 100, '/freight/' || d.id || '?tab=lifecycle' from d where d.do_in and d.why = ''
  union all
  select 'm_do_wait', 'm_do_wait:' || d.id, d.why, d.id, d.ref, d.head || ': DO is here. ' || d.why,
         nullif(concat_ws(' ', case when o.inr > 0 then public._rks_chk_money(o.inr) || ' to come in.' end, case when d.gone > 0 then public._rks_mng_n(d.gone, 'container') || case when d.gone = 1 then ' has' else ' have' end || ' already gone out.' end), ''),
         'Waiting', 'amber', false, 110, '/freight/' || d.id || '?tab=invoicing' from d left join owed o on o.id = d.id where d.do_in and d.why <> ''
  union all
  select 'm_do_none', 'm_do_none:' || d.id, '', d.id, d.ref, d.head || ': ' || case when d.arrived_on is not null then 'arrived ' else 'ETA was ' end || public._rks_mng_day(d.here, p_day)
           || case when d.agent_hold then ', on hold by the agent, no DO received' when not d.bl_in then ', no release BL and no DO received' when d.bl_skip then ', no DO received' else ', release BL is here, no DO received' end,
         nullif(concat_ws(' ', nullif(d.why, ''), case when d.gone > 0 then public._rks_mng_n(d.gone, 'container') || case when d.gone = 1 then ' has' else ' have' end || ' already gone out.' end), ''),
         case when d.here = p_day then 'Today' else public._rks_mng_n(p_day - d.here, 'day') end, case when d.here <= p_day - 3 then 'red' else 'amber' end, d.here = p_day, 200 - least(p_day - d.here, 80), '/freight/' || d.id || '?tab=lifecycle' from d where not d.do_in and d.here is not null
  union all
  select 'm_file', 'm_file:' || b.id, array_to_string(b.undone, ','), b.id, b.ref, b.head || ': arrives ' || coalesce(b.pod || ' ', '') || public._rks_mng_day(b.eta, p_day) || ', ' || public._rks_mng_and(b.undone), null,
         case b.eta - p_day when 0 then 'Today' when 1 then 'Tomorrow' else b.eta - p_day || ' days' end, case when b.eta - p_day <= 3 then 'red' else 'amber' end, b.eta = p_day, 300 + b.eta - p_day, '/freight/' || b.id || '?tab=lifecycle'
    from b where b.arrived_on is null and b.eta between p_day and p_day + 14 and cardinality(b.undone) > 0
$$;

-- Sailing and arriving ------------------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_mng_voyages(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $$
  with k as materialized (select * from public._rks_mng_steps(p_tenant)),
  b as materialized (select x.*, concat_ws(', ', x.boxes, x.customer, x.line) head from public._rks_mng_bookings(p_tenant, p_day) x),
  cut as (
    select b.id, b.ref, b.head, v.kind, v.at, (v.at at time zone 'Asia/Kolkata')::date d, v.undone from b join public.ff_shipments s on s.id = b.id
      cross join lateral (values ('SI', s.planned_si_cutoff, 'exp_si', 'the SI is not received'), ('VGM', s.planned_vgm_cutoff, 'exp_vgm', 'the VGM is not submitted'),
                                 ('Port', coalesce(s.planned_cy_cutoff, s.planned_gate_close), 'exp_gate_in', 'the gate-in is not ticked')) v(kind, at, step, undone)
     where b.btype = 'Export' and b.sailed_on is null and v.at is not null and not exists (select 1 from k where k.id = b.id and k.code = v.step))
  select 'm_cutoff', 'm_cutoff:' || c.id || ':' || c.kind, c.at::text, c.id, c.ref, c.head || ': ' || c.kind || ' cut-off ' || case when c.d < p_day then 'was ' else '' end || public._rks_mng_day(c.d, p_day) || ', ' || to_char(c.at at time zone 'Asia/Kolkata', 'FMHH12:MI AM') || ', and ' || c.undone, null::text,
         case c.d - p_day when 0 then 'Cut-off today' when 1 then 'Tomorrow' when 2 then '2 days' else 'Missed' end, case when c.d <= p_day then 'red' else 'amber' end, c.d = p_day, 90 + c.d - p_day, '/freight/' || c.id || '?tab=lifecycle'
    from cut c where c.d between p_day - 7 and p_day + 2
  union all
  select 'm_sails', 'm_sails:' || b.id || ':' || b.etd, coalesce(m.miss, ''), b.id, b.ref, b.head || ': ' || concat_ws(' ', b.pol, 'to ' || b.pod, 'on ' || b.ship), nullif(m.miss, ''),
         case when b.etd = p_day then 'Sails today' else 'Tomorrow' end, 'blue', b.etd = p_day, 100 + (b.etd - p_day) * 5, '/freight/' || b.id || '?tab=shipment'
    from b cross join lateral (select concat_ws(' ', case when b.eta is null then 'No ETA entered.' end, case when b.ship is null then 'No vessel entered.' end,
                                 case when b.numbered = 0 then 'No container number entered.' when b.numbered < b.n then 'Only ' || b.numbered || ' of ' || b.n || ' container numbers entered.' end) miss) m
   where b.etd between p_day and p_day + 1
  union all
  -- arriving today or tomorrow is always said; up to a week ahead only when something is still missing
  select 'm_arrives', 'm_arrives:' || b.id || ':' || b.eta, coalesce(m.miss, ''), b.id, b.ref, b.head || ': arrives ' || coalesce(b.pod || ' ', '') || case b.eta - p_day when 0 then 'today' when 1 then 'tomorrow' else public._rks_mng_day(b.eta, p_day) end || coalesce(' on ' || b.ship, ''), nullif(m.miss, ''),
         case b.eta - p_day when 0 then 'Arrives today' when 1 then 'Tomorrow' else b.eta - p_day || ' days' end, case when b.eta - p_day < 2 then 'blue' else 'grey' end, b.eta = p_day, 102 + (b.eta - p_day) * 5, '/freight/' || b.id || '?tab=lifecycle'
    from b cross join lateral (select concat_ws(' ', nullif(public._rks_do_block_reason(b.id), ''), case when not exists (select 1 from k where k.id = b.id and k.code in ('imp_obl_received', 'imp_do_received', 'imp_do_release_cha')) then 'The release BL is not received.' end,
                                 case when b.free_days is null and b.do_upto is null then 'Free days are not set.' end, case when b.numbered = 0 then 'No container number entered.' end) miss where b.btype = 'Import' and b.eta between p_day and p_day + 7) m
   where b.btype = 'Import' and b.arrived_on is null and b.eta between p_day and p_day + 7 and (b.eta <= p_day + 1 or m.miss <> '')
  union all
  select 'm_sailed', 'm_sailed:' || b.id, array_to_string(m.k, ','), b.id, b.ref, b.head || ': ' || case when b.etd is not null then 'ETD was ' else 'sailed ' end || public._rks_mng_day(b.sailed_on, p_day) || ', ' || public._rks_mng_and(m.k), null,
         'Sailed', 'red', false, 109, '/freight/' || b.id || '?tab=' || case when m.k = array['no ETA'] then 'shipment' else 'containers' end
    from b cross join lateral (select array_remove(array[case when b.numbered = 0 then 'no container number' when b.numbered < b.n then 'only ' || b.numbered || ' of ' || b.n || ' container numbers' end, case when b.eta is null then 'no ETA' end], null) k) m
   where b.sailed_on < p_day and cardinality(m.k) > 0
$$;

-- Accounts ------------------------------------------------------------------------------------------------------------------------------------------------
create or replace function public._rks_mng_accounts(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select x.*, concat_ws(', ', x.boxes, x.customer, x.line) head, coalesce(x.arrived_on, case when x.eta < p_day then x.eta end) here from public._rks_mng_bookings(p_tenant, p_day) x),
  owed as materialized (select o.* from public._rks_owed(p_tenant) o where o.src = 'erp'),
  i as materialized (
    select v.id, coalesce(nullif(v.erp_ref, ''), v.invoice_no) no, v.doc_kind, v.ff_shipment_id, v.invoice_date, public.rks_ist_date(v.created_at) made, coalesce(nullif(regexp_replace(btrim(v.party_name), '\s+', ' ', 'g'), ''), 'No customer') party,
           coalesce(v.grand_total, v.total_inr, 0) total, v.currency, a.back, coalesce(a.live, false) live, coalesce(a.yes, false) yes, 'For ' || s.ref || case when b.here is not null then case when b.arrived_on is not null then ', arrived ' else ', ETA was ' end || public._rks_mng_day(b.here, p_day)
             when b.btype = 'Import' and b.eta is not null then ', arrives ' || public._rks_mng_day(b.eta, p_day)
             when s.on_hold then case when s.hold_reason ~* '^cancelled by customer' then ', cancelled by the customer' else ', on hold' end else '' end || '.' booking, b.here
      from public.invoices v left join public.ff_shipments s on s.id = v.ff_shipment_id left join b on b.id = v.ff_shipment_id
      left join lateral (select max(public.rks_ist_date(coalesce(x.closed_at, x.sent_at))) back, bool_or(x.status in ('Waiting', 'Approved')) live, bool_or(x.status = 'Approved') yes from public.rks_invoice_approvals x where x.invoice_id = v.id) a on true
     where v.tenant_id = p_tenant and v.type = 'AR' and v.made_in_erp and v.deleted_at is null and v.cancelled_at is null and not coalesce(v.is_test, false) and v.doc_kind in ('Proforma', 'Tax Invoice') and coalesce(v.status, '') not in ('Cancelled', 'Void')),
  st as (select coalesce((select x.bank_from from public.rks_check_settings x where x.tenant_id = p_tenant), p_day) d),
  pay as materialized (select * from public._rks_payable(p_tenant) q where q.due_date <= p_day + 3),
  bank as materialized (select t.*, public._bank_txn_left(p_tenant, t.txn_id) lft, left(upper(regexp_replace(coalesce(t.description, ''), '\s', '', 'g')), 30) said from public.zoho_bank_txns t cross join st where t.tenant_id = p_tenant and t.removed_at is null and t.direction = 'in' and t.date >= st.d - 7 and t.date <= p_day)
  -- money that came in and stands on no invoice. The second copy of one receipt is left out (the weekly check says it).
  select 'm_bank', 'bank_not_tied:' || ':' || t.txn_id, t.lft::text, null::uuid, coalesce(nullif(btrim(t.payee), ''), 'Bank line'), case when t.lft < t.amount then public._rks_chk_money(t.lft, t.currency) || ' of the ' else '' end || public._rks_chk_money(t.amount, t.currency) || ' that came in on ' || public._rks_mng_day(t.date, p_day) || ' is not matched',
         (select string_agg(o.doc_no, ' and ' order by o.doc_no) || ' for the same amount is open.' from owed o where abs(o.balance - t.lft) <= 1), public._rks_mng_n(p_day - t.date, 'day'), case when t.date <= p_day - 2 then 'red' else 'amber' end, false, 100, '/finance/bank?line=' || t.txn_id
    from bank t cross join st where t.date >= st.d and t.date < p_day and t.lft >= 1
     and not exists (select 1 from bank a where a.account_id = t.account_id and a.amount = t.amount and a.txn_id <> t.txn_id and t.date between a.date and a.date + 5 and a.said = t.said and t.description ~ '[0-9]{3}' and (t.date > a.date or t.txn_id > a.txn_id))
  union all
  select 'm_tax_due', 'tax_invoice_due:' || i.id, '', i.id, i.no, i.party || ', ' || public._rks_chk_money(i.total, i.currency) || ': paid on ' || public._rks_mng_day(r.d, p_day) || ', the tax invoice is not made', i.booking, 'To make', 'red', false, 110, '/accounts?invoice=' || i.id
    from i join lateral (select max(x.received_on) d, max(public.rks_ist_date(x.created_at)) typed from public.invoice_receipts x where x.invoice_id = i.id and x.voided_at is null) r on r.typed < p_day
   where i.doc_kind = 'Proforma' and i.total - public._invoice_settled(i.id) <= 0.005
  union all
  select 'm_not_sent', 'proforma_not_sent:' || i.id, '', i.id, i.no, i.party || ', ' || public._rks_chk_money(i.total, i.currency) || ': ' || case when i.back is null then 'made ' || public._rks_mng_day(i.made, p_day) || ', never sent for approval' else 'came back on ' || public._rks_mng_day(i.back, p_day) || ' and was not sent again' end, i.booking,
         'Not sent', case when i.here is not null then 'red' else 'amber' end, false, case when i.here is not null then 120 else 130 end, '/accounts?invoice=' || i.id
    from i join owed o on o.doc_id = i.id::text where i.doc_kind = 'Proforma' and not i.live and coalesce(i.back, i.made) < p_day and public._rks_appr_on(p_tenant, 'Proforma')
  union all
  -- a Prepaid HBL has no freight invoice to make
  select 'm_not_invoiced', 'sales_invoice:' || b.id, array_to_string(m.k, ','), b.id, b.ref, b.head || ': ' || case when b.arrived_on is not null then 'arrived ' else 'ETA was ' end || public._rks_mng_day(b.here, p_day) || ', no ' || array_to_string(array_remove(m.k, 'prepaid'), ' or ') || ' invoice to the customer', null,
         'To invoice', 'red', false, 140, '/freight/' || b.id || '?tab=invoicing' from b cross join lateral (select public._rks_sales_missing(b.id) k where b.btype = 'Import' and b.here < p_day) m where cardinality(array_remove(m.k, 'prepaid')) > 0
  union all
  select 'm_collect', 'm_collect:' || i.id, o.balance::text, i.id, i.no, i.party || ', ' || public._rks_chk_money(o.balance, o.currency) || ': ' || case when i.doc_kind = 'Tax Invoice' then 'tax invoice of ' || public._rks_mng_day(i.invoice_date, p_day) else 'approved' end || case when o.balance < i.total - 0.5 then ', part of it is not paid' else ', not paid' end, i.booking,
         case when i.doc_kind = 'Tax Invoice' and p_day > i.invoice_date then public._rks_mng_n(p_day - i.invoice_date, 'day') else 'To collect' end, case when i.here is not null then 'red' else 'amber' end, false, case when i.here is not null then 150 else 160 end, '/accounts?invoice=' || i.id
    from i join owed o on o.doc_id = i.id::text where i.doc_kind = 'Tax Invoice' or i.yes
  union all
  -- the vendors' own bills in Zoho, the same list and figures as Payables. The largest overdue first.
  select 'm_pay', 'm_pay:' || v.vendor, v.late_n || '/' || v.late || '/' || v.soon_n, null, v.vendor,
         case when v.late_n > 0 then public._rks_mng_n(v.late_n, 'bill') || ', ' || public._rks_chk_money(v.late) || case when v.late_n = 1 then ', was due on ' else ', were due ' || case when v.d1 = v.d2 then 'on ' else 'from ' || public._rks_mng_day(v.d1, p_day) || ' to ' end end || public._rks_mng_day(v.d2, p_day)
              else public._rks_mng_n(v.soon_n, 'bill') || ', ' || public._rks_chk_money(v.soon) || case when v.soon_n = 1 then ', is' else ', are' end || ' due by ' || public._rks_mng_day(v.d3, p_day) end,
         case when v.late_n > 0 and v.soon_n > 0 then v.soon_n || ' more, ' || public._rks_chk_money(v.soon) || ', due by ' || public._rks_mng_day(v.d3, p_day) || '.' end,
         'To pay', case when v.late_n > 0 then 'red' else 'amber' end, v.due_now, (case when v.late_n > 0 then 200 else 600 end + least(row_number() over (partition by v.late_n > 0 order by coalesce(v.late, v.soon) desc), 300))::int,
         '/finance/payables?party=' || replace(replace(replace(replace(replace(v.raw, '%', '%25'), '&', '%26'), '+', '%2B'), '#', '%23'), ' ', '%20')
    from (select regexp_replace(btrim(p.vendor), '\s+', ' ', 'g') vendor, min(p.vendor) raw, count(*) filter (where p.due_date < p_day) late_n, sum(p.inr) filter (where p.due_date < p_day) late, min(p.due_date) filter (where p.due_date < p_day) d1, max(p.due_date) filter (where p.due_date < p_day) d2,
                 count(*) filter (where p.due_date >= p_day) soon_n, sum(p.inr) filter (where p.due_date >= p_day) soon, max(p.due_date) filter (where p.due_date >= p_day) d3, coalesce(bool_or(p.due_date = p_day), false) due_now
            from pay p where p.src = 'zoho' group by 1) v
  union all
  -- a line's invoice that stands only on the booking: Payables does not show it, so the line opens the booking
  select 'm_pay', 'm_pay:doc:' || p.doc_id, p.inr::text, p.ff_shipment_id, coalesce(s.ref, 'No booking'), regexp_replace(btrim(p.vendor), '\s+', ' ', 'g') || ' invoice ' || coalesce(p.doc_no || ', ', '') || public._rks_chk_money(p.inr) || case when p.due_date < p_day then ', was due on ' else ', is due on ' end || public._rks_mng_day(p.due_date, p_day),
         case when s.id is null then 'It is not in Zoho yet.' else 'It is on the booking, not in Zoho yet.' end, 'To pay', case when p.due_date < p_day then 'red' else 'amber' end, p.due_date = p_day, 550, coalesce('/freight/' || s.id || '?tab=invoicing', '/accounts')
    from pay p left join public.ff_shipments s on s.id = p.ff_shipment_id where p.src = 'erp'
$$;

-- Rates and approvals (the summary has one reader) ----------------------------------------------------------------------------------------------------------
create or replace function public._rks_mng_admin(p_tenant uuid, p_day date)
returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text)
language sql stable security definer set search_path to 'public' as $$
  with a as materialized (
    select x.id, x.invoice_id, x.sent_at, coalesce(nullif(i.erp_ref, ''), i.invoice_no) no, i.party_name, coalesce(i.grand_total, i.total_inr, 0) total, i.currency, t.mine, t.who
      from public.rks_invoice_approvals x join public.invoices i on i.id = x.invoice_id and i.deleted_at is null
      cross join lateral (select coalesce(bool_or(u.id = z.recipient), false) mine, array_agg(case when u.id = z.recipient then 'you' else coalesce(p.name, 'nobody') end order by u.id = z.recipient, p.name) who
                            from (select distinct public._rks_appr_user(p_tenant, n) id from public._rks_appr_turn_steps(x.id) n) u left join public.profiles p on p.id = u.id cross join public.rks_check_settings z where z.tenant_id = p_tenant) t
     where x.tenant_id = p_tenant and x.status = 'Waiting')
  select 'm_approve', 'm_approve:' || a.id, case when a.mine then 'you' else '' end, a.invoice_id, a.no, coalesce(regexp_replace(btrim(a.party_name), '\s+', ' ', 'g') || ', ', '') || public._rks_chk_money(a.total, a.currency) || ': waiting for ' || coalesce(public._rks_mng_and(a.who) || ' to approve', 'a decision'),
         'Sent on ' || public._rks_mng_day(public.rks_ist_date(a.sent_at), p_day) || '.', case when a.mine then 'Your turn' else 'Waiting' end, case when a.mine then 'red' else 'amber' end, a.mine, case when a.mine then 90 else 95 end, '/invoice-approvals?open=' || a.id
    from a
  union all
  -- from 3 days before sailing until 3 days after it (later ones stand on the weekly check)
  select 'm_rates', 'm_rates:' || b.id, array_to_string(m.k, ','), b.id, b.ref, b.customer || ' ' || case b.etd - p_day when 0 then 'sails today' when 1 then 'sails tomorrow' else case when b.etd > p_day then 'sails ' else 'sailed ' end || public._rks_mng_day(b.etd, p_day) end || ', '
           || public._rks_mng_and(m.k) || case when cardinality(m.k) = 1 then ' is' else ' are' end || ' not entered', null,
         case b.etd - p_day when 0 then 'Sails today' when 1 then 'Tomorrow' else case when b.etd > p_day then b.etd - p_day || ' days' else 'Sailed' end end, case when b.etd - p_day < 2 then 'red' else 'amber' end, b.etd = p_day, case when b.etd >= p_day then 100 + b.etd - p_day else 110 end, '/freight/' || b.id || '?tab=rates'
    from public._rks_mng_bookings(p_tenant, p_day) b
    left join lateral (select count(*) n, bool_and(coalesce(x.sell_rate, 0) > 0) sell, bool_and(coalesce(x.buy_rate, 0) > 0) buy from public.ff_agent_rates x where x.ff_shipment_id = b.id) r on true
    cross join lateral (select array_remove(array[case when r.n = 0 or not r.sell then 'sell' end, case when r.n = 0 or not r.buy then 'buy' end, case when b.terms is null then 'Collect or Prepaid' end], null) k) m
   where b.etd between p_day - 3 and p_day + 3 and cardinality(m.k) > 0
$$;

-- The rules. one_week = the line is about that day only: it is not called "2nd day", and not "done" the next morning.
insert into public.rks_check_rules (sort, code, grp, dept, who, title, fix, source, reports, one_week) values
  (1010, 'm_free_end', 'missing', 'Containers', 'Dhananjay', 'Last free day', 'Get the empties back.', 'public._rks_mng_containers', '{morning}', false),
  (1020, 'm_free_days', 'missing', 'Containers', 'Dhananjay', 'Free days not set', 'Type the free days, or upload the DO.', 'public._rks_mng_containers', '{morning}', false),
  (1030, 'm_icd_in', 'missing', 'Containers', 'Dhananjay', 'Not in at the ICD', 'Enter the ICD in dates.', 'public._rks_mng_containers', '{morning}', false),
  (1040, 'm_port_in', 'missing', 'Containers', 'Dhananjay', 'No Port in date', 'Enter the Port in dates, or correct the ETA.', 'public._rks_mng_containers', '{morning}', false),
  (2010, 'm_do_ready', 'missing', 'Documents and delivery orders', 'Chitra', 'DO can go', 'Release the DO.', 'public._rks_mng_documents', '{morning}', false),
  (2020, 'm_do_wait', 'missing', 'Documents and delivery orders', 'Chitra', 'DO waits', 'Collect the payment.', 'public._rks_mng_documents', '{morning}', false),
  (2030, 'm_do_none', 'missing', 'Documents and delivery orders', 'Chitra', 'No DO received', 'Ask the line for the DO.', 'public._rks_mng_documents', '{morning}', false),
  (2040, 'm_file', 'missing', 'Documents and delivery orders', 'Chitra', 'Odex and job order', 'File on Odex, send the job order.', 'public._rks_mng_documents', '{morning}', false),
  (3010, 'm_cutoff', 'missing', 'Sailing and arriving', 'Chitra', 'Cut-offs', 'Tick it on the Lifecycle once done.', 'public._rks_mng_voyages', '{morning}', false),
  (3020, 'm_sails', 'missing', 'Sailing and arriving', 'Chitra', 'Sailing', 'Fill what is missing.', 'public._rks_mng_voyages', '{morning}', true),
  (3030, 'm_arrives', 'missing', 'Sailing and arriving', 'Chitra', 'Arriving', 'Fill what is missing.', 'public._rks_mng_voyages', '{morning}', true),
  (3040, 'm_sailed', 'missing', 'Sailing and arriving', 'Chitra', 'Sailed with something missing', 'Fill what is missing.', 'public._rks_mng_voyages', '{morning}', false),
  (4010, 'm_bank', 'missing', 'Accounts', 'Sudarshan', 'Money received, not matched', 'Match it in the bank feed.', 'public._rks_mng_accounts', '{morning}', false),
  (4020, 'm_tax_due', 'missing', 'Accounts', 'Sudarshan', 'Paid, no tax invoice', 'Make the tax invoice.', 'public._rks_mng_accounts', '{morning}', false),
  (4030, 'm_not_sent', 'missing', 'Accounts', 'Sudarshan', 'Proforma not sent', 'Send it for approval, or delete it.', 'public._rks_mng_accounts', '{morning}', false),
  (4040, 'm_not_invoiced', 'missing', 'Accounts', 'Sudarshan', 'Arrived, not invoiced', 'Make the proforma.', 'public._rks_mng_accounts', '{morning}', false),
  (4050, 'm_collect', 'missing', 'Accounts', 'Sudarshan', 'To collect', 'Ask the customer for the payment.', 'public._rks_mng_accounts', '{morning}', false),
  (4060, 'm_pay', 'missing', 'Accounts', 'Sudarshan', 'Bills to pay', 'Pay it, or enter the payment in Zoho.', 'public._rks_mng_accounts', '{morning}', false),
  (5010, 'm_approve', 'missing', 'Rates and approvals', 'You', 'Proformas waiting', 'Open Approvals.', 'public._rks_mng_admin', '{morning}', false),
  (5020, 'm_rates', 'missing', 'Rates and approvals', 'You', 'Rates missing', 'Enter the rates.', 'public._rks_mng_admin', '{morning}', false)
on conflict (code) do update set sort = excluded.sort, grp = excluded.grp, dept = excluded.dept, who = excluded.who, title = excluded.title, fix = excluded.fix, source = excluded.source, reports = excluded.reports, one_week = excluded.one_week, active = true;

do $x$
declare r record;
begin
  for r in select p.oid::regprocedure f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '\_rks\_mng\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', r.f);
  end loop;
end $x$;
