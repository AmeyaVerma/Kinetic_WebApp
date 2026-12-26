-- A second run stops here and changes nothing; 3629_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3629 and signature = '(done)') then raise exception '3629 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3629 (A6: Y12): the morning summary for Kinetic, its own page for its own reader, made Monday to Saturday before 8:00 AM by the job that makes RKS's.
--  * Kinetic freight answers RKS's morning rules; NVOCC has its own in five functions on the ERP's own answers (stages, box clock, release rule, statements).
--  * A line that also stands on the weekly check carries the same key, so one "This is fine" counts for both.
--  * Payments without a bank line join by themselves once that list exists and the bank is connected.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
update public.rks_check_rules set companies = '{rks,kinetic}' where code in ('m_free_end', 'm_free_days', 'm_icd_in', 'm_port_in', 'm_do_ready', 'm_do_wait', 'm_do_none', 'm_file', 'm_cutoff', 'm_sails', 'm_arrives', 'm_sailed', 'm_bank', 'm_tax_due', 'm_not_sent', 'm_not_invoiced', 'm_collect', 'm_pay', 'm_approve', 'm_rates');
update public.rks_check_rules set needs = 'bank' where code = 'm_bank';

-- Kinetic freight has no step for the release BL and calls the Odex step by its older code; RKS reads as before
select pg_temp.swap(3629, 'public._rks_mng_steps(uuid)', 'select t.ff_shipment_id, l.code, max(t.done_on)', $b$select t.ff_shipment_id, case when l.code = 'imp_odex' then 'imp_odex_filing' else l.code end, max(t.done_on)$b$);
select pg_temp.swap(3629, 'public._rks_mng_steps(uuid)', $a$where t.unticked_at is null and l.code in ('imp_job_order',$a$, $b$where t.unticked_at is null and (l.code <> 'imp_odex' or public.kl_tenant(p_tenant)) and l.code in ('imp_odex', 'imp_job_order',$b$);
select pg_temp.swap(3629, 'public._rks_mng_documents(uuid,date)', $a$exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received') bl_in, exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received' and k.skipped) bl_skip,$a$,
  $b$exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received') or public.kl_tenant(p_tenant) bl_in, exists (select 1 from k where k.id = x.id and k.code = 'imp_obl_received' and k.skipped) or public.kl_tenant(p_tenant) bl_skip,$b$);
select pg_temp.swap(3629, 'public._rks_mng_voyages(uuid,date)', $a$case when not exists (select 1 from k where k.id = b.id and k.code in ('imp_obl_received', 'imp_do_received', 'imp_do_release_cha')) then$a$, $b$case when not public.kl_tenant(p_tenant) and not exists (select 1 from k where k.id = b.id and k.code in ('imp_obl_received', 'imp_do_received', 'imp_do_release_cha')) then$b$);
-- an invoice of an NVOCC booking names its booking too
select pg_temp.swap(3629, 'public._rks_mng_accounts(uuid,date)', $a$'For ' || s.ref || case$a$, $b$'For ' || coalesce(s.ref, (select k.booking_ref from public.bookings k where k.id = v.booking_id)) || case$b$);

create or replace function public._kl_mng_boxes(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text) language sql stable security definer set search_path to 'public' as $function$
  with o as materialized (select x.*, concat_ws(', ', public._rks_mng_n(nullif(x.boxes, 0), 'container'), x.customer) head, '/nvocc/' || x.ref || '?tab=container' lnk from public._kl_chk_open(p_tenant, p_day) x)
  -- last free day: from 5 days before, until every container is back
  select 'mk_free_end', 'mk_free_end:' || d.booking_id || ':' || d.clock || ':' || d.day, case when d.left_days < 0 then 'late' when d.left_days = 0 then 'today' else 'soon' end, d.booking_id, d.ref,
         coalesce(o.head, d.customer) || ': ' || public._rks_mng_n(d.n, 'container') || case when d.n = 1 then ' is' else ' are' end || ' still out' || case when d.left_days = 0 then ' and today is the last free day' else ', last free day ' || case when d.left_days < 0 then 'was ' else '' end || public._rks_mng_day(d.day, p_day) end,
         case when d.n <= 4 then d.nos || '. ' else '' end || case when d.checked then '' else 'Nobody has checked these free days.' end, case when d.left_days = 0 then 'Today' when d.left_days = 1 then 'Tomorrow' when d.left_days < 0 then public._rks_mng_n(-d.left_days, 'day') || ' late' else d.left_days || ' days' end,
         case when d.left_days <= 0 then 'red' else 'amber' end, d.left_days <= 0, 100 + greatest(d.left_days, -99), coalesce(o.lnk, '/nvocc/' || d.ref)
    from public._kl_boxes_due(p_tenant, 5) d left join o on o.id = d.booking_id
  union all
  select 'mk_free_days', 'kl_free_days:' || z.booking_id, coalesce(z.free_days::text, ''), z.booking_id, z.ref, coalesce(o.head, z.customer) || ': ' || public._rks_mng_n(z.n, 'container') || ' counting since ' || public._rks_mng_day(z.since, p_day) || ', free days ' || coalesce('of ' || z.free_days || ' are not checked', 'are not set'),
         'The last day is not sure until they are saved.', 'Free days', 'red', false, 201, coalesce(o.lnk, '/nvocc/' || z.ref) from public._kl_free_not_checked(p_tenant) z left join o on o.id = z.booking_id
  union all
  -- delivered a week ago and not back; one that is close to its last day already stands above
  select 'mk_empties', 'mk_empties:' || o.id, '', o.id, o.ref, o.head || ': ' || public._rks_mng_n(x.n, 'empty') || ' to collect, delivered ' || public._rks_mng_day(x.d, p_day), case when x.n <= 4 then x.nos || '.' end, public._rks_mng_n(p_day - x.d, 'day'), 'amber', false, 210, o.lnk
    from o join lateral (select count(*) n, min((q.d ->> 'delivery')::date) d, string_agg(q.container_no, ', ' order by q.container_no) nos from public._kl_boxes(p_tenant, array[o.id]) q where not q.back and (q.d ->> 'delivery')::date <= p_day - 7) x on x.n > 0
   where o.stage_no = 6 and not exists (select 1 from public._kl_boxes_due(p_tenant, 5) d where d.booking_id = o.id)
  union all
  select 'mk_repair', 'mk_repair:' || e.id, e.stage, e.id, coalesce(c.container_no, e.job_no), 'Repair ' || e.job_no || ' on ' || coalesce(c.container_no, 'a container') || case e.stage when 'waiting_approval' then ' waits for an Admin''s yes' when 'to_recover' then ' is to be charged to the ' || e.charge_to else ': the estimate is here, not sent for approval' end, null,
         case e.stage when 'waiting_approval' then 'For approval' else 'To do' end, 'amber', false, 220, '/mnr' from public.mnr_estimates e left join public.containers c on c.id = e.container_id
   where e.tenant_id = p_tenant and e.stage in ('estimate_received', 'waiting_approval', 'to_recover') and public.kl_local_date(e.created_at) < p_day
$function$;

create or replace function public._kl_mng_docs(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text) language sql stable security definer set search_path to 'public' as $function$
  with o as materialized (select x.*, concat_ws(', ', public._rks_mng_n(nullif(x.boxes, 0), 'container'), x.customer) head, '/nvocc/' || x.ref || '?tab=documents' lnk, coalesce(x.arrived_on, case when x.eta < p_day then x.eta end) here from public._kl_chk_open(p_tenant, p_day) x),
  r as materialized (select o.id, z.* from o cross join lateral public._kl_release_rows(o.id) z where o.stage_no >= 3 and o.stage_no < 7),
  dl as materialized (select o.*, (select string_agg(x.detail, ' ' order by x.ord, x.key) from r x where x.id = o.id and x.for_do and not x.ok and not x.pass_do) why from o
                       where o.direction = 'Import' and o.stage_no between 3 and 5 and o.here is not null and not exists (select 1 from public.kl_delivery_orders d where d.booking_id = o.id and d.voided_at is null)),
  bl as materialized (select o.*, h.bl_number, (select string_agg(x.detail, ' ' order by x.ord, x.key) from r x where x.id = o.id and x.for_bl and not x.ok and not x.pass_bl) why from o
                       join lateral (select l.bl_number from public.bls l where l.booking_id = o.id and l.role = 'House' and l.status = 'Issued' and l.bl_type = 'Original' order by l.issued_at limit 1) h on true where o.stage_no >= 3 and o.direction = 'Export')
  select 'mk_do_ready', 'mk_do_ready:' || dl.id, '', dl.id, dl.ref, dl.head || ': everything is here, our DO can go', null::text, 'Can go', 'green', false, 100, '/documents?tab=do' from dl where dl.why is null
  union all
  select 'mk_do_wait', 'mk_do_wait:' || dl.id, md5(dl.why), dl.id, dl.ref, dl.head || ': the DO waits. ' || dl.why, 'Here since ' || public._rks_mng_day(dl.here, p_day) || '.', 'Waiting', 'amber', false, 110, dl.lnk from dl where dl.why is not null
  union all
  select 'mk_bl_wait', 'mk_bl_wait:' || bl.id, md5(coalesce(bl.why, '')), bl.id, bl.ref, bl.head || ': House BL ' || coalesce(bl.bl_number, '') || case when bl.why is null then ' can be released' else ' waits. ' || bl.why end, null, case when bl.why is null then 'Can go' else 'Waiting' end, case when bl.why is null then 'green' else 'amber' end, false, 120, bl.lnk from bl
  union all
  select 'mk_agent', 'mk_agent:' || r.id, '', r.id, o.ref, o.head || ': the agent''s confirmation of collection is not marked', 'The agent collects this freight.', 'Ask the agent', 'amber', false, 130, o.lnk from r join o on o.id = r.id where r.key = 'agent' and not r.ok and not exists (select 1 from dl where dl.id = r.id) -- one that waits for its DO says it in that line
$function$;

create or replace function public._kl_mng_voyages(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text) language sql stable security definer set search_path to 'public' as $function$
  with o as materialized (select x.*, concat_ws(', ', public._rks_mng_n(nullif(x.boxes, 0), 'container'), x.customer) head, nullif(btrim(concat_ws(' ', nullif(btrim(k.vessel_name), ''), nullif(btrim(k.voyage_no), ''))), '') ship, nullif(btrim(k.pol), '') pol, nullif(btrim(k.pod), '') pod,
                                 k.planned_si_cutoff si, k.planned_vgm_cutoff vgm, k.planned_gate_close gate, k.planned_cy_cutoff cy, '/nvocc/' || x.ref lnk from public._kl_chk_open(p_tenant, p_day) x join public.bookings k on k.id = x.id),
  cut as (select o.*, c.kind, c.at, public.kl_local_date(c.at) d, c.undone from o cross join lateral (values ('SI', o.si, 'lc_si', null, 'the SI is not ticked'), ('VGM', o.vgm, 'lc_vgm', null, 'the VGM is not ticked'), ('Gate', o.gate, null, 'gate_in', 'not every container is gated in'), ('CY', o.cy, null, 'gate_in', 'not every container is gated in')) c(kind, at, step, box, undone)
           where o.direction = 'Export' and o.stage_no < 3 and c.at is not null and (c.step is null or not exists (select 1 from public.booking_milestones m where m.booking_id = o.id and m.key = c.step and m.completed_at is not null)) and (c.box is null or not public._kl_box_step_done(o.id, c.box)))
  select 'mk_cutoff', 'mk_cutoff:' || c.id || ':' || c.kind, c.at::text, c.id, c.ref, c.head || ': ' || c.kind || ' cut-off ' || case when c.d < p_day then 'was ' else '' end || public._rks_mng_day(c.d, p_day) || ', ' || to_char(c.at at time zone 'Asia/Kolkata', 'FMHH12:MI AM') || ', and ' || c.undone, null::text,
         case c.d - p_day when 0 then 'Cut-off today' when 1 then 'Tomorrow' when 2 then '2 days' else 'Missed' end, case when c.d <= p_day then 'red' else 'amber' end, c.d = p_day, 90 + c.d - p_day, c.lnk || '?tab=lifecycle' from cut c where c.d between p_day - 7 and p_day + 2
  union all
  select 'mk_ask', 'kl_ask:' || o.id, '', o.id, o.ref, o.head || ': ' || o.ask, null, 'Date missing', 'red', false, 99, o.lnk || '?tab=container' from o where o.ask is not null
  union all
  select 'mk_sails', 'mk_sails:' || o.id || ':' || o.etd, coalesce(m.miss, ''), o.id, o.ref, o.head || ': ' || concat_ws(' ', o.pol, 'to ' || o.pod, 'on ' || o.ship), nullif(m.miss, ''), case when o.etd = p_day then 'Sails today' else 'Tomorrow' end, 'blue', o.etd = p_day, 100 + (o.etd - p_day) * 5, o.lnk || '?tab=shipment'
    from o cross join lateral (select concat_ws(' ', case when o.eta is null then 'No ETA entered.' end, case when o.ship is null then 'No vessel entered.' end, case when o.boxes = 0 then 'No container on the booking.' when o.boxes < o.booked then 'Only ' || o.boxes || ' of ' || o.booked || ' containers are on it.' end) miss) m
   where o.stage_no < 3 and o.etd between p_day and p_day + 1
  union all
  -- arriving today or tomorrow is always said; up to a week ahead only when something is still missing
  select 'mk_arrives', 'mk_arrives:' || o.id || ':' || o.eta, coalesce(m.miss, ''), o.id, o.ref, o.head || ': arrives ' || coalesce(o.pod || ' ', '') || case o.eta - p_day when 0 then 'today' when 1 then 'tomorrow' else public._rks_mng_day(o.eta, p_day) end || coalesce(' on ' || o.ship, ''), nullif(m.miss, ''),
         case o.eta - p_day when 0 then 'Arrives today' when 1 then 'Tomorrow' else o.eta - p_day || ' days' end, case when o.eta - p_day < 2 then 'blue' else 'grey' end, o.eta = p_day, 102 + (o.eta - p_day) * 5, o.lnk || '?tab=lifecycle'
    from o cross join lateral (select string_agg(x.detail, ' ' order by x.ord, x.key) miss from public._kl_release_rows(o.id) x where o.direction = 'Import' and o.eta between p_day and p_day + 7 and x.for_do and not x.ok and not x.pass_do) m
   where o.stage_no < 5 and o.arrived_on is null and o.eta between p_day and p_day + 7 and (o.eta <= p_day + 1 or m.miss is not null)
$function$;

create or replace function public._kl_mng_accounts(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text) language plpgsql stable security definer set search_path to 'public' as $function$
begin
  return query
  select 'mk_no_invoice'::text, 'kl_no_invoice:' || m.item, m.mark, m.item, m.ref, o.customer || ': ' || m.what, null::text, 'To invoice'::text, 'red'::text, false, 140, m.link from public._kl_chk_money(p_tenant, p_day) m join public._kl_chk_open(p_tenant, p_day) o on o.id = m.item where m.rule = 'kl_no_invoice'
  union all
  select 'mk_detention', 'kl_detention:' || m.item, m.mark, m.item, m.ref, m.what, null, 'To invoice', 'amber', false, 145, m.link from public._kl_chk_boxes(p_tenant, p_day) m where m.rule = 'kl_detention'
  union all
  select 'mk_soa', 'kl_soa:' || u.agent_id || ':' || u.month, u.state, u.agent_id, u.agent_name, to_char(u.month, 'FMMonth YYYY') || case u.state when 'not started' then ': the statement is not made' when 'draft' then ': the statement is not sent' else ': sent, not settled' end, null, 'Statement', 'amber', false, 170, '/soa/nvocc' || coalesce('/' || u.settlement_id, '')
    from public._kl_agents_unsettled(p_tenant) u;
  -- the payments without a bank line come from the list in Finance, when that part is there and the bank is connected
  if to_regprocedure('public._paid_no_bank_line(uuid)') is not null and public.feature_on(p_tenant, 'no_bank_line') then
    return query execute $q$select 'mk_no_bank', 'mk_no_bank:' || p.kind || ':' || p.id, p.amount::text, p.invoice_id, coalesce(p.number, 'Payment'), coalesce(p.party || ', ', '') || public._rks_chk_money(p.amount, p.currency) || ': marked paid on ' || public._rks_mng_day(p.paid_on, $2) || ', no bank line', nullif('Reference ' || p.reference || '.', ''),
        public._rks_mng_n(p.days, 'day'), 'red', false, 105, '/finance/bank' from public._paid_no_bank_line($1) p where not p.older and not p.cash$q$ using p_tenant, p_day;
  end if;
end $function$;

create or replace function public._kl_mng_admin(p_tenant uuid, p_day date) returns table(rule text, item_key text, mark text, item uuid, ref text, what text, note text, tag text, tone text, is_today boolean, rank integer, link text) language sql stable security definer set search_path to 'public' as $function$
  select case a.entity_type when 'bl_draft_to_real' then 'mk_bl_yes' else 'mk_pass' end, 'mk_yes:' || a.id, coalesce(a.payload ->> 'stamp', ''), a.booking_id, coalesce(a.entity_ref, 'Request'),
         case a.entity_type when 'bl_draft_to_real' then (a.payload ->> 'bl_type') || ' BL ' || coalesce(a.payload ->> 'bl_number', 'without a number') || ' waits for your yes' else 'Release of the ' || coalesce(a.payload ->> 'what', 'BL') || ' before payment is asked' end,
         'Asked by ' || coalesce(a.requested_by, 'staff') || ' on ' || public._rks_mng_day(public.kl_local_date(a.requested_at), p_day) || '.' || case when a.entity_type = 'do_release' then coalesce(' Reason: ' || nullif(a.payload ->> 'reason', ''), '') else '' end, 'Your turn', 'red', true, 91, '/approvals'
    from public.approvals a where a.tenant_id = p_tenant and a.status = 'Pending' and a.entity_type in ('bl_draft_to_real', 'do_release')
  union all
  select 'mk_customs', 'mk_customs:' || h.id, '', h.booking_id, k.booking_ref, 'Customs hold on ' || c.container_no || ' since ' || public._rks_mng_day(h.held_from, p_day) || ' waits for your yes', 'Asked by ' || coalesce(h.created_by_name, 'staff') || '.', 'Your turn', 'red', true, 92, '/nvocc/' || k.booking_ref || '?tab=container'
    from public.kl_customs_holds h join public.bookings k on k.id = h.booking_id join public.containers c on c.id = h.container_id where h.tenant_id = p_tenant and h.status = 'waiting'
  union all
  select 'mk_mto', 'mk_mto:' || x.what, coalesce(x.d::text, ''), c.tenant_id, 'Company settings', x.what || case when x.d is null then ': no valid-till date saved' when x.d < p_day then ' expired on ' || public._rks_mng_day(x.d, p_day) || ', no BL can be issued' when x.d = p_day then ' ends today' else ' ends on ' || public._rks_mng_day(x.d, p_day) end, null,
         case when x.d is null then 'Date missing' when x.d < p_day then 'Expired' else public._rks_mng_n(x.d - p_day, 'day') end, case when x.d <= p_day + 30 then 'red' else 'amber' end, false, 190, '/master/company'
    from public.company_settings c cross join lateral (values ('MTO certificate', c.mto_valid_till), ('MTO insurance', c.mto_insurance_till)) x(what, d) where c.tenant_id = p_tenant and (x.d is null or x.d <= p_day + 90)
$function$;
revoke all on function public._kl_mng_boxes(uuid, date), public._kl_mng_docs(uuid, date), public._kl_mng_voyages(uuid, date), public._kl_mng_accounts(uuid, date), public._kl_mng_admin(uuid, date) from public, anon, authenticated, service_role;

insert into public.rks_check_rules (code, grp, dept, who, title, fix, source, reports, sort, companies, one_week) values
('mk_free_end', 'missing', 'Containers', 'Dhananjay', 'Last free day (NVOCC)', 'Get the empties back.', '_kl_mng_boxes', '{morning}', 1011, '{kinetic}', false),
('mk_free_days', 'missing', 'Containers', 'Dhananjay', 'Free days not checked (NVOCC)', 'Check the free days on the booking and save them.', '_kl_mng_boxes', '{morning}', 1021, '{kinetic}', false),
('mk_empties', 'missing', 'Containers', 'Dhananjay', 'Empties to collect', 'Ask the customer to return them.', '_kl_mng_boxes', '{morning}', 1031, '{kinetic}', false),
('mk_repair', 'missing', 'Containers', 'Dhananjay', 'Repairs', 'Open the repair and do the next step.', '_kl_mng_boxes', '{morning}', 1041, '{kinetic}', false),
('mk_do_ready', 'missing', 'Documents and delivery orders', 'Chitra', 'Our DO can go', 'Give the DO from the DO desk.', '_kl_mng_docs', '{morning}', 2011, '{kinetic}', false),
('mk_do_wait', 'missing', 'Documents and delivery orders', 'Chitra', 'Our DO waits', 'Collect the payment or the paper.', '_kl_mng_docs', '{morning}', 2021, '{kinetic}', false),
('mk_bl_wait', 'missing', 'Documents and delivery orders', 'Chitra', 'House BL not released', 'Release it, or collect what is open.', '_kl_mng_docs', '{morning}', 2022, '{kinetic}', false),
('mk_agent', 'missing', 'Documents and delivery orders', 'Sudarshan', 'Agent''s confirmation', 'Ask the agent whether the freight is collected.', '_kl_mng_docs', '{morning}', 2031, '{kinetic}', false),
('mk_cutoff', 'missing', 'Sailing and arriving', 'Chitra', 'Cut-offs (NVOCC)', 'Tick it on the Lifecycle once done.', '_kl_mng_voyages', '{morning}', 3011, '{kinetic}', false),
('mk_ask', 'missing', 'Containers', 'Dhananjay', 'Did it sail, has it arrived?', 'Enter the date of every container.', '_kl_mng_voyages', '{morning}', 1016, '{kinetic}', false),
('mk_sails', 'missing', 'Sailing and arriving', 'Chitra', 'Sailing (NVOCC)', 'Fill what is missing.', '_kl_mng_voyages', '{morning}', 3021, '{kinetic}', true),
('mk_arrives', 'missing', 'Sailing and arriving', 'Chitra', 'Arriving (NVOCC)', 'Fill what is missing.', '_kl_mng_voyages', '{morning}', 3031, '{kinetic}', true),
('mk_no_bank', 'missing', 'Accounts', 'Sudarshan', 'Paid, no bank line', 'Match it in the bank feed, or correct the payment.', '_kl_mng_accounts', '{morning}', 4011, '{kinetic}', false),
('mk_no_invoice', 'missing', 'Accounts', 'Sudarshan', 'Open NVOCC booking sailed, not invoiced', 'Make the proforma.', '_kl_mng_accounts', '{morning}', 4041, '{kinetic}', false),
('mk_detention', 'missing', 'Accounts', 'Sudarshan', 'Detention not invoiced', 'Make the detention invoice, or ask an Admin to waive the days.', '_kl_mng_accounts', '{morning}', 4042, '{kinetic}', false),
('mk_soa', 'missing', 'Accounts', 'Sudarshan', 'Agent''s statement', 'Make it, send it and settle it.', '_kl_mng_accounts', '{morning}', 4070, '{kinetic}', false),
('mk_bl_yes', 'missing', 'Rates and approvals', 'You', 'House BLs waiting for your yes', 'Open Approvals.', '_kl_mng_admin', '{morning}', 5011, '{kinetic}', false),
('mk_pass', 'missing', 'Rates and approvals', 'You', 'Release passes asked', 'Open Approvals.', '_kl_mng_admin', '{morning}', 5012, '{kinetic}', false),
('mk_customs', 'missing', 'Rates and approvals', 'You', 'Customs holds waiting', 'Open the booking and decide.', '_kl_mng_admin', '{morning}', 5013, '{kinetic}', false),
('mk_mto', 'missing', 'Rates and approvals', 'You', 'MTO dates', 'Save the new date in Company settings.', '_kl_mng_admin', '{morning}', 5030, '{kinetic}', false)
on conflict (code) do nothing;

select pg_temp.swap(3629, 'public._rks_morning_facts(uuid,date)', $a$declare r record;
begin
  if not public.is_rks_tenant(p_tenant) then return; end if;$a$, $b$declare r record; v_kind text := (select t.company_kind from public.tenants t where t.id = p_tenant);
begin
  if not exists (select 1 from public.rks_check_settings s where s.tenant_id = p_tenant) then return; end if;$b$);
select pg_temp.swap(3629, 'public._rks_morning_facts(uuid,date)', $a$'morning' = any (q.reports) group by$a$, $b$'morning' = any (q.reports) and v_kind = any (q.companies)
      and (q.needs is null or v_kind = 'rks' or q.needs = 'bank' and exists (select 1 from public.zoho_bank_txns z where z.tenant_id = p_tenant)) group by$b$);
select pg_temp.swap(3629, 'public._rks_morning_make(uuid,date,boolean)', 'if v_user is null or not public.is_rks_tenant(p_tenant) then return null; end if;', 'if v_user is null then return null; end if; -- 3629: one summary per company with a settings row');
-- morning_on is switched on by 3758, when the new screens are live

insert into public._functions_before (migration, signature, body) values (3629, '(done)', 'select 1');
notify pgrst, 'reload schema';
