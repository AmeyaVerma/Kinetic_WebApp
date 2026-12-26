-- A second run stops here and changes nothing; 3626_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3626 and signature = '(done)') then raise exception '3626 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3626 (A5: Y11, Y20, S31): the weekly check for Kinetic, its own report for its own reader, on the same tables and with the same lock as RKS.
--  * rks_check_rules says which companies a rule is asked for. RKS keeps its rules and its report line by line; Kinetic freight answers the same ones.
--  * NVOCC has its own rules in four functions, on the ERP's own answers (stages 3563, box clock 3561, release rule 3521), so two pages never disagree. Open bookings only.
--  * Zoho and bank rules sleep at Kinetic until Zoho or a bank feed is connected.
--  * The admins' list "To put right" is the same rules, asked at the moment it is opened.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
alter table public.rks_check_rules add column if not exists companies text[] not null default '{rks}', add column if not exists needs text, add column if not exists put_right boolean not null default false;
comment on column public.rks_check_rules.companies is 'The kinds of company (tenants.company_kind) this rule is asked for.';
comment on column public.rks_check_rules.needs is 'zoho or bank: outside RKS the rule sleeps until that is connected for the company.';
comment on column public.rks_check_rules.put_right is 'A wrong or missing value that a person types right: it also stands on the admins'' list "To put right".';

-- Kinetic freight answers the same rules. Not taken over: Zoho items (their own item column is RKS's), the agent's country and the LUT (their own rows below, or not asked).
update public.rks_check_rules set companies = '{rks,kinetic}' where code in ('do_released_block', 'do_not_marked', 'paid_step', 'gstin_wrong', 'gst_treatment', 'invoice_date_order', 'box_number', 'box_twice', 'box_count', 'box_dates', 'dates_order',
  'weight_order', 'bl_twice', 'steps_order', 'hold_undecided', 'sales_invoice', 'proforma_not_sent', 'tax_invoice_due', 'line_invoice', 'line_invoice_blank', 'free_days', 'arrival_dates', 'box_missing', 'bl_number', 'eta_blank', 'do_file',
  'rates', 'terms_blank', 'customer_blank', 'kyc', 'usd_rate', 'paid_open_zoho', 'deleted_live_zoho', 'over_bank', 'bank_twice', 'bank_not_tied', 'not_in_zoho', 'not_in_erp');
update public.rks_check_rules set needs = 'zoho' where code in ('paid_open_zoho', 'deleted_live_zoho', 'not_in_zoho', 'not_in_erp');
update public.rks_check_rules set needs = 'bank' where code in ('over_bank', 'bank_twice', 'bank_not_tied');
update public.rks_check_rules set put_right = true where code in ('gstin_wrong', 'gst_treatment', 'box_number', 'box_twice', 'box_count', 'box_dates', 'dates_order', 'weight_order', 'bl_twice', 'steps_order', 'bl_number', 'eta_blank', 'terms_blank', 'customer_blank', 'box_missing', 'free_days');

-- NVOCC: the open bookings every rule starts from. The stage is the one the booking page shows (3563)
create or replace function public._kl_chk_open(p_tenant uuid, p_day date)
returns table(id uuid, ref text, direction text, customer text, etd date, eta date, arrived_on date, stage_no integer, ask text, boxes integer, booked integer, made date, sailed_on date) language sql stable security definer set search_path to 'public' as $function$
  select b.id, b.booking_ref, coalesce(b.direction, 'Export'), coalesce(nullif(regexp_replace(btrim(b.booking_party_name), '\s+', ' ', 'g'), ''), 'No customer'), d.etd, d.eta, b.arrival_date, s.stage_no, s.ask, s.boxes, b.container_qty,
         coalesce(b.booking_date, public.kl_local_date(b.created_at)), case when s.stage_no >= 3 then least(d.etd, coalesce((select nullif(x ->> 'on', '')::date from jsonb_array_elements(s.steps) x where x ->> 'name' = 'Sailed'), d.etd, p_day - 5)) end
    from public._kl_stages(p_tenant) s join public.bookings b on b.id = s.booking_id cross join lateral (select public.kl_local_date(b.etd) etd, public.kl_local_date(b.eta) eta) d
   where not s.closed and not s.held and s.status <> 'Cancelled' and not coalesce(b.is_test, false) and b.hold_reason is null
$function$;

create or replace function public._kl_chk_bookings(p_tenant uuid, p_day date) returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text) language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (select o.*, k.mbl_no, k.net_weight_kg net, k.gross_weight_kg gross, k.container_details cd, k.pol, k.pod, k.cross_trade, k.booking_date bday, k.created_at, public.try_uuid(k.origin_agent_id) a1, coalesce(k.pod_agent_id, public.try_uuid(k.destination_agent_id)) a2, k.freight_terms, '/nvocc/' || k.booking_ref lnk
                            from public._kl_chk_open(p_tenant, p_day) o join public.bookings k on k.id = o.id),
  h as materialized (select l.* from public.bls l where l.tenant_id = p_tenant and l.role = 'House' and l.status <> 'Cancelled')
  select 'kl_dates', b.id, '', b.ref, case when b.arrived_on < b.etd then 'Arrived ' || public._day(b.arrived_on) else 'ETA ' || public._day(b.eta) end || ' is before ETD ' || public._day(b.etd), null, b.lnk || '?tab=shipment', concat_ws('/', b.eta, b.arrived_on, b.etd)
    from b where b.eta < b.etd or b.arrived_on < b.etd
  union all
  -- the year of the booking says it: a date more than 60 days before the booking was made, on any booking, closed ones too
  select 'kl_year', k.id, '', k.booking_ref, 'ETD ' || public._day(public.kl_local_date(k.etd)) || ' is long before the booking was made (' || public._day(coalesce(k.booking_date, public.kl_local_date(k.created_at))) || ')', null, '/nvocc/' || k.booking_ref || '?tab=shipment', public.kl_local_date(k.etd)::text
    from public.bookings k where k.tenant_id = p_tenant and k.module = 'nvocc' and not coalesce(k.is_test, false) and not coalesce(k.cancelled, false) and not coalesce(k.voided, false) and public.kl_local_date(k.etd) < coalesce(k.booking_date, public.kl_local_date(k.created_at)) - 60
  union all
  select 'kl_year', v.id, '', concat_ws(' ', x.name, v.voyage), 'Voyage dates ' || public._day(x.d1) || ' to ' || public._day(x.d2) || ' cannot be right', null, '/master/vessels/' || v.vessel_id, x.d1 || '/' || x.d2
    from public.vessel_voyages v cross join lateral (select (select s.name from public.vessels s where s.id = v.vessel_id) name, coalesce(v.pol_etd, v.etd)::date d1, coalesce(v.pod_eta, v.eta)::date d2) x where v.tenant_id = p_tenant and (x.d2 < x.d1 - 30 or x.d2 > x.d1 + 150)
  union all
  select 'kl_no_dates', b.id, '', b.ref, case when b.etd is null and b.eta is null then 'No ETD and no ETA' when b.etd is null then 'No ETD' else 'No ETA' || case when b.stage_no >= 3 then ', it has sailed' when b.etd < p_day then ', ETD was ' || public._day(b.etd) else ', ETD ' || public._day(b.etd) end end, null, b.lnk || '?tab=shipment', ''
    from b where b.stage_no < 5 and b.arrived_on is null and (b.eta is null or b.etd is null) and b.made <= p_day - 3
  union all
  select 'kl_ask', b.id, '', b.ref, b.ask, null, b.lnk || '?tab=container', '' from b where b.ask is not null and coalesce(b.arrived_on, case when b.stage_no < 3 then b.etd else b.eta end) <= p_day - 3
  union all
  select 'kl_no_mbl', b.id, '', b.ref, 'MBL number is blank, ' || case when b.sailed_on is not null then 'it has sailed' else 'ETD was ' || public._day(b.etd) end, null, b.lnk || '?tab=shipment', '' from b where nullif(btrim(b.mbl_no), '') is null and (b.stage_no >= 3 or b.etd <= p_day - 4)
  union all
  -- the end that is not ours: Nhava Sheva and Mundra need no agent
  select 'kl_no_agent', b.id, e.side, b.ref, 'No agent for ' || e.port, null, b.lnk || '?tab=agents', ''
    from b cross join lateral (values ('Import', b.a1, nullif(btrim(b.pol), '')), ('Export', b.a2, nullif(btrim(b.pod), ''))) e(side, a, port)
   where e.a is null and e.port is not null and (b.cross_trade or e.side = b.direction) and not public._kl_we_are_agent_on(p_tenant, e.port, b.made)
  union all
  select 'kl_weight', b.id, '', b.ref, 'Net weight ' || trim_scale(b.net) || ' kg is more than gross ' || trim_scale(b.gross) || ' kg', null, b.lnk || '?tab=product', b.net || '/' || b.gross from b where b.net > b.gross and b.gross > 0
  union all
  select 'kl_weight', b.id, upper(btrim(e ->> 'containerNo')), b.ref, 'Container ' || upper(btrim(e ->> 'containerNo')) || ': net ' || (e ->> 'netWeight') || ' kg is more than gross ' || (e ->> 'grossWeight') || ' kg', null, b.lnk || '?tab=container', (e ->> 'netWeight') || '/' || (e ->> 'grossWeight')
    from b cross join lateral jsonb_array_elements(case when jsonb_typeof(b.cd) = 'array' then b.cd else '[]' end) e where nullif(btrim(e ->> 'containerNo'), '') is not null and public._kg(e ->> 'netWeight') > public._kg(e ->> 'grossWeight') and public._kg(e ->> 'grossWeight') > 0
  union all
  select 'kl_terms', b.id, '', b.ref, 'Prepaid or Collect is not chosen', null, b.lnk || '?tab=shipment', '' from b where public._freight_terms(b.freight_terms) is null and (b.stage_no >= 3 or b.etd <= p_day + 3)
  union all
  select 'kl_bl_no_yes', b.id, h.id::text, b.ref, h.bl_type || ' BL ' || coalesce(h.bl_number, 'without a number') || ' is ' || lower(h.status) || ', ' || public._rks_mng_and(array_remove(array[case when not exists (select 1 from public.kl_bl_signoffs s where s.bl_id = h.id) then 'no Admin approved it' end,
         case when public._kl_bl_sob(b.id, h.current_fields) is null then 'it has no on-board date' end], null)), null, b.lnk || '?tab=documents', ''
    from b join h on h.booking_id = b.id where h.status in ('Issued', 'Released') and public._kl_bl_needs_sign(h.bl_type) and (not exists (select 1 from public.kl_bl_signoffs s where s.bl_id = h.id) or public._kl_bl_sob(b.id, h.current_fields) is null)
  union all
  -- the one release rule (3521): the BL or the DO is out and something it needs is open. What an Admin passed with a reason stands in the next line.
  select 'kl_out_early', b.id, d.door, b.ref, case d.door when 'DO' then 'The DO is given' else 'The House BL is released' end || ', but: ' || r.txt, null, b.lnk || '?tab=documents', md5(r.txt)
    from b cross join lateral (select 'BL' door where exists (select 1 from h where h.booking_id = b.id and h.status = 'Released') union all select 'DO' where exists (select 1 from public.kl_delivery_orders o where o.booking_id = b.id and o.voided_at is null)) d
    cross join lateral (select string_agg(x.detail, ' ' order by x.ord, x.key) txt from public._kl_release_rows(b.id) x where not x.ok and case d.door when 'DO' then x.for_do and not x.pass_do else x.for_bl and not x.pass_bl end) r where r.txt is not null
  union all
  select 'kl_passed', b.id, '', b.ref, 'Passed by ' || o.who || ' on ' || public._day(o.d) || ' (' || o.why || '). Still open: ' || r.txt, null, b.lnk || '?tab=documents', md5(r.txt)
    from b join lateral (select string_agg(distinct coalesce(x.approved_by, 'an Admin'), ' and ') who, max(public.kl_local_date(x.approved_at)) d, string_agg(btrim(x.reason, ' .'), '; ' order by x.approved_at) why from public.release_overrides x where x.booking_id = b.id having count(*) > 0) o on true
    cross join lateral (select string_agg(x.detail, ' ' order by x.ord, x.key) txt from public._kl_release_rows(b.id) x where not x.ok and (x.pass_bl or x.pass_do)) r where r.txt is not null
  union all
  -- House BL numbers run KL + ports + six figures, in one row or in one row per lane as Company settings say
  select 'kl_bl_gap', null, g.k, 'House BL ' || g.k || to_char(g.n, 'FM000000'), 'Number ' || to_char(g.n, 'FM000000') || ' is on no House BL, but ' || to_char(g.hi, 'FM000000') || ' is given', null, '/documents', g.n::text
    from (select l.k, l.hi, q.n from (select t.k, min(t.n) lo, max(t.n) hi, array_agg(t.n) had from (
              select case when coalesce((select c.bl_lane_per_lane from public.company_settings c where c.tenant_id = p_tenant limit 1), false) then left(u.no, 8) else '' end k, right(u.no, 6)::int n
                from (select upper(btrim(x.bl_number)) no from public.bls x where x.tenant_id = p_tenant and x.role = 'House' union select x.number from public.kl_numbers_given x where x.tenant_id = p_tenant and x.kind = 'house_bl') u where u.no ~ '^KL[A-Z]{6}[0-9]{6}$') t group by 1) l
            cross join lateral generate_series(greatest(l.lo, l.hi - 500), l.hi) q(n) where q.n <> all (l.had)) g
  union all
  select 'kl_mto', c.tenant_id, x.what, 'Company settings', x.what || case when x.d is null then ': no valid-till date saved' when x.d < p_day then ' expired on ' || public._day(x.d) || ', no BL can be issued' else ' ends on ' || public._day(x.d) end, null, '/master/company', coalesce(x.d::text, '')
    from public.company_settings c cross join lateral (values ('MTO certificate', c.mto_valid_till), ('MTO insurance', c.mto_insurance_till)) x(what, d) where c.tenant_id = p_tenant and (x.d is null or x.d <= p_day + 30)
  union all
  -- Kinetic freight: the House BL's own terms, asked before the ship sails
  select 'kl_ff_terms', f.id, '', f.ref, 'House BL: Prepaid or Collect is not chosen', null, '/freight/' || f.id || '?tab=shipment', '' from public._rks_chk_open(p_tenant, p_day) f join public.ff_shipments s on s.id = f.id where public._freight_terms(s.hbl_freight_terms) is null and (f.sailed_on is not null or f.etd <= p_day + 7)
$function$;

create or replace function public._kl_chk_boxes(p_tenant uuid, p_day date) returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text) language sql stable security definer set search_path to 'public' as $function$
  with o as materialized (select x.*, '/nvocc/' || x.ref lnk from public._kl_chk_open(p_tenant, p_day) x),
  bx as materialized (select x.*, k.booking_ref ref, k.direction dir, public._kl_closed(k.id) shut, upper(btrim(x.container_no)) no from public._kl_boxes(p_tenant) x join public.bookings k on k.id = x.booking_id and not coalesce(k.is_test, false) and not coalesce(k.cancelled, false) and not coalesce(k.voided, false)),
  m as materialized (select x.* from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) x(booking_id uuid, ref text, container_id uuid, no text, start date, stop date, back boolean, box_free integer, free_checked boolean, last_day date, "left" integer, over integer, customs jsonb) join o on o.id = x.booking_id)
  select 'kl_box_number', bx.booking_id, bx.no, bx.ref, 'Container ' || bx.no || ' is not a valid number: a letter or figure in it is mistyped', null, '/nvocc/' || bx.ref || '?tab=container', '' from bx join o on o.id = bx.booking_id where bx.no <> '' and not public.iso6346_valid(bx.no)
  union all
  select 'kl_box_twice', bx.booking_id, bx.no, bx.ref, 'Container ' || bx.no || ' is also on ' || string_agg(distinct y.ref, ', ' order by y.ref), null, '/nvocc/' || bx.ref || '?tab=container', ''
    from bx join o on o.id = bx.booking_id join bx y on y.no = bx.no and y.booking_id <> bx.booking_id and not y.back and not y.shut where not bx.back group by bx.booking_id, bx.no, bx.ref
  union all
  select 'kl_box_count', o.id, '', o.ref, 'The booking says ' || public._rks_mng_n(o.booked, 'container') || ', ' || o.boxes || case when o.boxes = 1 then ' is' else ' are' end || ' on it', null, o.lnk || '?tab=container', o.booked || '/' || o.boxes from o where o.booked > 0 and o.booked <> o.boxes and (o.stage_no >= 3 or o.etd < p_day)
  union all
  select 'kl_box_dates', bx.booking_id, bx.no, bx.ref, 'Container ' || bx.no || ': ' || x.l2 || ' ' || public._day(x.d2) || ' is before ' || x.l1 || ' ' || public._day(x.d1), null, '/nvocc/' || bx.ref || '?tab=container', x.d1 || '/' || x.d2
    from bx join o on o.id = bx.booking_id cross join lateral (select p.l l1, p.v d1, q.l l2, q.v d2 from
      (select s.n, s.l, (bx.d ->> s.k)::date v from (values (1, 'Empty out', 'gate_out'), (2, 'Gate in', 'gate_in'), (3, 'Sailed', 'vessel_sailed'), (4, 'Discharged', 'discharge'), (5, 'Delivered', 'delivery'), (6, 'Empty back', 'empty_return')) s(n, l, k)) p
      join (select s.n, s.l, (bx.d ->> s.k)::date v from (values (1, 'Empty out', 'gate_out'), (2, 'Gate in', 'gate_in'), (3, 'Sailed', 'vessel_sailed'), (4, 'Discharged', 'discharge'), (5, 'Delivered', 'delivery'), (6, 'Empty back', 'empty_return')) s(n, l, k)) q on q.n > p.n and q.v < p.v
      order by q.n, p.n limit 1) x
  union all
  select 'kl_free_days', o.id, '', o.ref, x.n || case when x.n = 1 then ' container is' else ' containers are' end || ' counting since ' || public._day(x.since) || ' and the free days are ' || case when x.f is null then 'not set' else 'not checked' end, null, o.lnk || '?tab=container', coalesce(x.f::text, '')
    from o join lateral (select count(*) n, min(m.start) since, min(m.box_free) f from m where m.booking_id = o.id and not m.back and m.start is not null and (m.box_free is null or not m.free_checked)) x on x.n > 0
  union all
  select 'kl_box_late', o.id, '', o.ref, x.n || case when x.n = 1 then ' container is' else ' containers are' end || ' not back, last free day was ' || public._day(x.d) || ': ' || x.nos, null, o.lnk || '?tab=container', ''
    from o join lateral (select count(*) n, min(m.last_day) d, string_agg(m.no, ', ' order by m.no) nos from m where m.booking_id = o.id and not m.back and m."left" < 0) x on x.n > 0
  union all
  -- detention that ran and is on no invoice: at once when the container is back, after a week while it is out
  select 'kl_detention', o.id, '', o.ref, x.n || case when x.n = 1 then ' container' else ' containers' end || ' over the free days, ' || x.days || ' days not invoiced or waived', null, '/free-days', x.days::text
    from o join lateral (select count(*) n, sum(z.due) days from (select c.clock_end, c.chargeable_days - coalesce((select sum(d.chargeable_days) from public.dnd_billing d where d.booking_id = o.id and d.container_id = c.container_id and d.status = 'invoiced'), 0) due from public._kl_box_clock(o.id) c where c.clock_start is not null) z
                            where z.due >= case when z.clock_end is null then 7 else 1 end) x on x.n > 0
   where exists (select 1 from m where m.booking_id = o.id and m.start is not null)
  union all
  select 'kl_customs', h.booking_id, h.container_id::text, k.booking_ref, 'Customs hold on ' || c.container_no || ' since ' || public._day(h.held_from) || case when h.status = 'waiting' then ' waits for an Admin''s yes' else ' has no end date yet' end, null, '/nvocc/' || k.booking_ref || '?tab=container', h.status
    from public.kl_customs_holds h join public.bookings k on k.id = h.booking_id join public.containers c on c.id = h.container_id where h.tenant_id = p_tenant and h.status in ('waiting', 'open') and public.kl_local_date(h.created_at) <= p_day - 2
  union all
  select 'kl_closed_out', q.booking_id, '', q.ref, 'Closed, but ' || q.n || case when q.n = 1 then ' container still shows' else ' containers still show' end || ' as out: ' || q.nos, null, '/nvocc/' || q.ref || '?tab=container', ''
    from (select bx.booking_id, bx.ref, count(*) n, string_agg(bx.no, ', ' order by bx.no) nos from bx where bx.shut and not bx.back group by 1, 2) q
$function$;

-- the agents' unsettled months for a company, for the weekly check and the morning summary: the body of kl_agents_unsettled, asked for a company in place of the signed-in person
do $clone$ declare d text := pg_get_functiondef('public.kl_agents_unsettled(uuid)'::regprocedure); n text; begin
  n := replace(replace(replace(d, 'public.kl_agents_unsettled(p_agent uuid DEFAULT NULL::uuid)', 'public._kl_agents_unsettled(p_tenant uuid, p_agent uuid DEFAULT NULL::uuid)'), 'v_ten uuid := public.auth_tenant_id()', 'v_ten uuid := p_tenant'), ' or not public.kl_sees_profit() then return;', ' then return;');
  if length(n) - length(d) <> length('_') + length('p_tenant uuid, ') + length('p_tenant') - length('public.auth_tenant_id()') - length(' or not public.kl_sees_profit()') then raise exception '3626: kl_agents_unsettled is not as expected'; end if;
  execute n;
end $clone$;

create or replace function public._kl_chk_money(p_tenant uuid, p_day date) returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text) language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (select o.*, k.pol, k.pod, '/nvocc/' || o.ref lnk from public._kl_chk_open(p_tenant, p_day) o join public.bookings k on k.id = o.id),
  s as materialized (select * from b where b.sailed_on <= p_day - 4)
  select 'kl_slot_cost', s.id, '', s.ref, 'It has sailed and no slot cost is entered', null, s.lnk || '?tab=rates', ''
    from s where not exists (select 1 from public.kl_booking_slot_costs c where c.booking_id = s.id) and not exists (select 1 from public.booking_charges c where c.booking_id = s.id and c.type = 'buy')
  union all
  -- our own ports only: a month after sailing from, or arriving at, Nhava Sheva or Mundra
  select 'kl_port_cost', s.id, '', s.ref, 'No port invoice for ' || e.port || ', ' || case s.direction when 'Import' then 'arrived ' else 'sailed ' end || public._day(e.d), null, '/port-invoices', ''
    from s cross join lateral (select case s.direction when 'Import' then nullif(btrim(s.pod), '') else nullif(btrim(s.pol), '') end port, case s.direction when 'Import' then coalesce(s.arrived_on, case when s.stage_no >= 5 then s.eta end) else s.sailed_on end d) e
   where e.d <= p_day - 30 and public._kl_we_are_agent_on(p_tenant, e.port, s.made) and not exists (select 1 from public.kl_port_invoice_lines l join public.kl_port_invoices i on i.id = l.port_invoice_id and i.removed_at is null where l.booking_id = s.id)
     and not exists (select 1 from public.sales_purchase_docs d where d.booking_id = s.id and d.removed_at is null and d.kind = 'local')
  union all
  select 'kl_no_invoice', s.id, '', s.ref, public._rks_mng_and(array_agg(case r.key when 'freight' then 'Freight' else 'Local' end order by r.ord)) || ' invoice to the customer is not made', null, s.lnk || '?tab=invoicing', string_agg(r.key, ',' order by r.ord)
    from s cross join lateral public._kl_release_rows(s.id) r where r.key in ('freight', 'local') and not r.ok group by s.id, s.ref, s.lnk
  union all
  select 'kl_soa', u.agent_id, u.month::text, u.agent_name, to_char(u.month, 'FMMonth YYYY') || case u.state when 'not started' then ': the statement is not made' when 'draft' then ': the statement is not sent' else ': not settled' end, null, '/soa/nvocc' || coalesce('/' || u.settlement_id, ''), u.state
    from public._kl_agents_unsettled(p_tenant) u where u.month < date_trunc('month', p_day)::date and p_day >= (u.month + interval '1 month')::date + 9
  union all
  select 'kl_old_proforma', i.id, '', coalesce(nullif(i.erp_ref, ''), i.invoice_no), 'Proforma of the earlier ERP. It cannot be approved or made a tax invoice', null, '/accounts?invoice=' || i.id, ''
    from public.invoices i where i.tenant_id = p_tenant and i.type = 'AR' and i.doc_kind = 'Proforma' and not i.made_in_erp and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Paid', 'Cancelled', 'Void')
$function$;

-- customers of NVOCC bookings; a customer already said for freight is not said twice
create or replace function public._kl_chk_customers(p_tenant uuid, p_day date) returns table(rule text, item uuid, sub text, ref text, what text, should text, link text, mark text) language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (select public.kl_booking_kyc_party(o.id) party_id, count(*) n from public._kl_chk_open(p_tenant, p_day) o group by 1),
  p as materialized (select x.*, coalesce(nullif(btrim(x.display_name), ''), x.legal_name) nm, '/customers/' || x.id lnk, b.n from public.parties x join b on b.party_id = x.id where x.tenant_id = p_tenant and x.merged_into is null and not coalesce(x.is_test, false) and not exists (select 1 from public._rks_chk_open(p_tenant, p_day) f where f.party_id = x.id)),
  g as materialized (select p.id, z.* from p cross join lateral public.party_kyc_gate_row(p.id) z)
  select 'kl_customer_blank', p.id, '', p.nm, public._rks_mng_and(array_remove(array[case when nullif(btrim(p.gstin), '') is null and p.gst_none_confirmed_at is null then 'GSTIN' end, case when coalesce(nullif(btrim(p.address_line), ''), nullif(btrim(p.address_raw), '')) is null then 'address' end], null)) || ' not filled, ' || public._rks_mng_n(p.n, 'running booking'), null, p.lnk, ''
    from p where nullif(btrim(p.gstin), '') is null and p.gst_none_confirmed_at is null or coalesce(nullif(btrim(p.address_line), ''), nullif(btrim(p.address_raw), '')) is null
  union all
  select 'kl_kyc', p.id, '', p.nm, case when g.missing = '{}' then 'Papers missing' when g.missing = array['Firm type not set'] then 'Firm type not set' else 'Missing: ' || array_to_string(g.missing, ', ') end, null, p.lnk, '' from p join g on g.id = p.id where g.status in ('Partial', 'None') and g.override_id is null
$function$;

insert into public.rks_check_rules (code, grp, dept, who, title, fix, source, sort, companies, put_right) values
('kl_out_early', 'correct', 'Bookings', 'Chitra', 'BL or DO is out, something it needs is open', 'Collect the payment or the paper, or an Admin passes it with a reason.', '_kl_chk_bookings', 41, '{kinetic}', false),
('kl_bl_no_yes', 'correct', 'Bookings', 'Chitra', 'House BL issued without a yes or an on-board date', 'Ask an Admin to look at the BL.', '_kl_chk_bookings', 42, '{kinetic}', false),
('kl_mto', 'correct', 'Bookings', 'Siddharth', 'MTO certificate or insurance', 'Save the valid-till date in Company settings.', '_kl_chk_bookings', 43, '{kinetic}', true),
('kl_closed_out', 'correct', 'Containers', 'Dhananjay', 'Booking closed, container still out', 'Enter the empty return date, or open the booking again.', '_kl_chk_boxes', 111, '{kinetic}', true),
('kl_box_number', 'correct', 'Containers', 'Dhananjay', 'Wrong container number (NVOCC)', 'Copy the number from the BL again.', '_kl_chk_boxes', 112, '{kinetic}', true),
('kl_box_twice', 'correct', 'Containers', 'Dhananjay', 'Same container on two NVOCC bookings', 'Remove it from the wrong booking, or enter its empty return.', '_kl_chk_boxes', 121, '{kinetic}', true),
('kl_box_count', 'correct', 'Containers', 'Chitra', 'Number of containers does not match (NVOCC)', 'Correct the count, or add the missing containers.', '_kl_chk_boxes', 131, '{kinetic}', true),
('kl_box_dates', 'correct', 'Containers', 'Dhananjay', 'Container dates out of order (NVOCC)', 'Correct the date that is wrong.', '_kl_chk_boxes', 141, '{kinetic}', true),
('kl_dates', 'correct', 'Bookings', 'Chitra', 'Arrival is before sailing', 'Correct the voyage dates.', '_kl_chk_bookings', 151, '{kinetic}', true),
('kl_year', 'correct', 'Bookings', 'Chitra', 'A year that cannot be right', 'Correct the year.', '_kl_chk_bookings', 152, '{kinetic}', true),
('kl_weight', 'correct', 'Bookings', 'Chitra', 'Net weight is more than gross weight (NVOCC)', 'Correct the weights from the packing list.', '_kl_chk_bookings', 161, '{kinetic}', true),
('kl_bl_gap', 'correct', 'Bookings', 'Chitra', 'House BL number is skipped', 'Find the BL of this number. If there is none, press This is fine.', '_kl_chk_bookings', 171, '{kinetic}', false),
('kl_passed', 'missing', 'Bookings', 'Siddharth', 'Passed by an Admin, still open', 'Collect what is still open.', '_kl_chk_bookings', 195, '{kinetic}', false),
('kl_no_invoice', 'missing', 'Accounts', 'Sudarshan', 'Open booking sailed, customer not invoiced', 'Make the proforma.', '_kl_chk_money', 201, '{kinetic}', false),
('kl_detention', 'missing', 'Accounts', 'Sudarshan', 'Free days over, no detention invoice', 'Make the detention invoice, or ask an Admin to waive the days.', '_kl_chk_boxes', 202, '{kinetic}', false),
('kl_old_proforma', 'missing', 'Accounts', 'Sudarshan', 'Old proforma', 'Make it again in the ERP if it is still wanted. If not, press This is fine.', '_kl_chk_money', 211, '{kinetic}', true),
('kl_soa', 'missing', 'Accounts', 'Sudarshan', 'Agent''s statement', 'Make it, send it and settle it.', '_kl_chk_money', 216, '{kinetic}', false),
('kl_box_late', 'missing', 'Containers', 'Dhananjay', 'Container not back, free days over', 'Get the empties back.', '_kl_chk_boxes', 279, '{kinetic}', false),
('kl_free_days', 'missing', 'Containers', 'Dhananjay', 'Free days not set or not checked', 'Check the free days on the booking and save them.', '_kl_chk_boxes', 281, '{kinetic}', true),
('kl_customs', 'missing', 'Containers', 'Dhananjay', 'Customs hold not finished', 'Ask an Admin for the yes, or enter the end date.', '_kl_chk_boxes', 282, '{kinetic}', false),
('kl_ask', 'missing', 'Containers', 'Dhananjay', 'Did it sail, has it arrived?', 'Enter the date of every container.', '_kl_chk_bookings', 291, '{kinetic}', true),
('kl_no_mbl', 'missing', 'Bookings', 'Chitra', 'Sailed without the line''s BL number', 'Enter the MBL number.', '_kl_chk_bookings', 311, '{kinetic}', true),
('kl_no_dates', 'missing', 'Bookings', 'Chitra', 'No sailing or arrival date', 'Enter the voyage dates.', '_kl_chk_bookings', 321, '{kinetic}', true),
('kl_no_agent', 'missing', 'Bookings', 'Chitra', 'No agent at the other port', 'Choose the agent on the booking.', '_kl_chk_bookings', 322, '{kinetic}', true),
('kl_slot_cost', 'missing', 'Rates', 'Siddharth, Seema, Capt. Khurana', 'Slot cost missing', 'Enter the slot cost on the Rates tab.', '_kl_chk_money', 341, '{kinetic}', false),
('kl_port_cost', 'missing', 'Accounts', 'Sudarshan', 'Port charges missing', 'Upload the port''s invoice.', '_kl_chk_money', 261, '{kinetic}', false),
('kl_terms', 'missing', 'Bookings', 'Chitra', 'Prepaid or Collect missing (NVOCC)', 'Choose it on the booking.', '_kl_chk_bookings', 351, '{kinetic}', true),
('kl_ff_terms', 'missing', 'Bookings', 'Chitra', 'House BL without Collect or Prepaid', 'Choose it on the booking.', '_kl_chk_bookings', 352, '{kinetic}', true),
('kl_customer_blank', 'missing', 'Customers', 'Chitra', 'Customer details missing (NVOCC)', 'Ask the customer and fill them in.', '_kl_chk_customers', 361, '{kinetic}', true),
('kl_kyc', 'missing', 'Customers', 'Chitra', 'KYC not complete (NVOCC)', 'Upload the papers, or an admin gives an exemption.', '_kl_chk_customers', 371, '{kinetic}', false)
on conflict (code) do nothing;

select pg_temp.swap(3626, 'public._rks_check_facts(uuid,date,text)', $a$declare r record;
begin
  if not public.is_rks_tenant(p_tenant) then return; end if;$a$, $b$declare r record; v_kind text := (select t.company_kind from public.tenants t where t.id = p_tenant);
begin
  if not exists (select 1 from public.rks_check_settings s where s.tenant_id = p_tenant) then return; end if;$b$);
select pg_temp.swap(3626, 'public._rks_check_facts(uuid,date,text)', $a$where q.active and p_report = any (q.reports) group by$a$, $b$where q.active and p_report = any (q.reports) and v_kind = any (q.companies)
      and (q.needs is null or v_kind = 'rks' or case q.needs when 'zoho' then exists (select 1 from public.zoho_books_state z where z.tenant_id = p_tenant and z.last_ok_at is not null) when 'bank' then exists (select 1 from public.zoho_bank_txns z where z.tenant_id = p_tenant) else false end) group by$b$);
select pg_temp.swap(3626, 'public._rks_check_make(uuid,text,date)', 'if v_user is null or not public.is_rks_tenant(p_tenant) then return null; end if;', 'if v_user is null then return null; end if; -- 3626: every company with a settings row has its own report');
select pg_temp.swap(3626, 'public.rks_weekly_check()', $a$      update public.my_todos set title = v_title$a$, $b$      if public.kl_tenant(s.tenant_id) then v_title := 'Kinetic w' || substr(v_title, 2); end if; -- one to-do list for both companies
      update public.my_todos set title = v_title$b$);
select pg_temp.swap(3626, 'public._rks_check_health(uuid)', $a$case when d is null then 'Zoho has not been read yet.'$a$, $b$case when d is null then case when public.kl_tenant(p_tenant) then 'Zoho is not connected.' else 'Zoho has not been read yet.' end$b$);

-- "To put right": the same rules, asked now, for the admins who do not read the weekly report. Only wrong or missing values; no amounts.
create or replace function public.to_put_right() returns table(rule text, item_key text, grp text, dept text, who text, title text, fix text, sort integer, ref text, what text, link text) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() or not exists (select 1 from public.tenants t where t.id = v_t and t.company_kind = 'kinetic') then raise exception 'Only an Admin can open this list.' using errcode = 'insufficient_privilege'; end if;
  return query select q.code, f.item_key, q.grp, q.dept, q.who, q.title, coalesce(f.should, q.fix), q.sort, f.ref, f.what, f.link
      from public._rks_check_facts(v_t, (now() at time zone 'Asia/Kolkata')::date, 'weekly') f join public.rks_check_rules q on q.code = f.rule where q.put_right and f.failed is null order by q.sort, f.ref;
end $function$;

revoke all on function public._kl_chk_open(uuid, date), public._kl_chk_bookings(uuid, date), public._kl_chk_boxes(uuid, date), public._kl_chk_money(uuid, date), public._kl_chk_customers(uuid, date), public._kl_agents_unsettled(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.to_put_right() from public, anon, service_role; grant execute on function public.to_put_right() to authenticated;

-- the report is made for the same person as at RKS. weekly_on and morning_on are switched on by 3758, when the new screens are live
insert into public.rks_check_settings (tenant_id, recipient, weekly_on, bank_from, morning_on)
select k.id, s.recipient, false, (now() at time zone 'Asia/Kolkata')::date, false from public.tenants k, public.rks_check_settings s join public.tenants r on r.id = s.tenant_id and r.company_kind = 'rks' where k.company_kind = 'kinetic' on conflict (tenant_id) do nothing;

insert into public._functions_before (migration, signature, body) values (3626, '(done)', 'select 1');
notify pgrst, 'reload schema';
