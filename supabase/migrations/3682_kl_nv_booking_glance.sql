-- A second run stops here and changes nothing; 3682_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3682 and signature = '(done)') then raise exception '3682 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3682 (C2, C3): the facts at the top of a Kinetic NVOCC booking, in one answer: the eight stages (3563, unchanged), what the House BL and the DO still wait for (3521, unchanged), the pickup
-- order, the House BL and how far it is, the line's DO, our DO, the empties and what stops closing (3564, unchanged). Nothing is worked out a second time here.
-- For staff who may open the booking; never for a portal login. Words, numbers of papers and dates only: no amount, no rate, no cost.
create or replace function public.kl_booking_glance(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); b public.bookings%rowtype; s record; c record; m jsonb; d jsonb; v_boxes jsonb; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not (public.feature_on(v_t, 'nv_booking_top') or public.feature_on(v_t, 'nv_glance')) or not public.kl_tenant(v_t) or not public.is_staff() or not public.can_read_nvocc() or public._portal_fenced() then return null; end if;
  select * into b from public.bookings where id = p_booking and tenant_id = v_t and module = 'nvocc';
  if not found then return null; end if;
  select * into s from public._kl_stages(v_t, array[p_booking]);
  select * into c from public._kl_close_state(p_booking);
  if b.direction = 'Import' then d := public._kl_docs_missing(p_booking); end if;
  select coalesce(jsonb_object_agg(z.key, public.kl_local_date(z.completed_at)), '{}') into m from public.booking_milestones z where z.booking_id = p_booking and z.completed_at is not null and z.key like 'lc\_%';
  select jsonb_build_object('back', count(*) filter (where x.back), 'last_day', min(x.last_day) filter (where not x.back), 'late', count(*) filter (where not x.back and x."left" < 0)) into v_boxes
    from jsonb_to_recordset(public._kl_mnr_boxes(v_t, p_booking)) x(last_day date, "left" int, back boolean);
  return jsonb_build_object('import', b.direction = 'Import', 'today', v_today,
    'stage_no', s.stage_no, 'stage', s.stage, 'status', s.status, 'steps', s.steps, 'boxes', s.boxes, 'ask', s.ask, 'closed', s.closed, 'held', s.held, 'cancelled', coalesce(b.cancelled, false) or coalesce(b.voided, false),
    'qty', coalesce(b.container_qty, 0), 'on_it', (select count(*) from public.booking_containers x where x.booking_id = p_booking and x.released_at is null),
    'etd', public.kl_local_date(b.etd), 'eta', public.kl_local_date(b.eta), 'arrival', b.arrival_date,
    'cro', (select jsonb_build_object('no', x.cro_no, 'till', x.valid_until, 'used', exists (select 1 from public._kl_boxes(v_t, array[p_booking]) q where q.d ? 'gate_out')) from public.cro_documents x
             where x.booking_id = p_booking and x.status = 'Issued' and x.voided_at is null order by x.version desc, x.issued_at desc limit 1),
    'hbl', (select coalesce(jsonb_agg(jsonb_build_object('no', l.bl_number, 'type', l.bl_type, 'status', l.status, 'sign', public._kl_bl_needs_sign(l.bl_type),
                'waiting', exists (select 1 from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.status = 'Pending' and a.tenant_id = v_t),
                'approved', exists (select 1 from public.kl_bl_signoffs g where g.bl_id = l.id and g.stamp = public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields)),
                'back', exists (select 1 from public.kl_bl_surrenders r where r.bl_id = l.id and r.obl_returned_at is not null)) order by l.created_at), '[]') from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled'),
    'hbl_sent', m ->> 'lc_hbl_draft_sent', 'hbl_ok', m ->> 'lc_hbl_draft_approved', 'hbl_out', coalesce(m ->> 'lc_hbl_released', m ->> 'lc_hbl_surrendered', m ->> 'lc_hbl_issued'), 'mbl_in', m ->> 'lc_mbl_received',
    'mbl', coalesce(nullif(btrim(b.mbl_no), ''), (select l.bl_number from public.bls l where l.booking_id = p_booking and l.role = 'Master' and l.status <> 'Cancelled' order by l.created_at desc limit 1)), 'line', b.shipping_line,
    'terms', public._freight_terms(b.freight_terms), 'agent_collects', coalesce(public._freight_terms(b.freight_terms) = case when b.direction = 'Import' then 'Prepaid' else 'Collect' end, false)
      and not public._kl_we_are_agent_on(v_t, case when b.direction = 'Import' then b.pol else b.pod end, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date)),
    'waits', (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'part', r.part, 'detail', r.detail, 'bl', r.for_bl and not r.pass_bl, 'do', r.for_do and not r.pass_do and b.direction = 'Import') order by r.ord, r.key), '[]')
               from public._kl_release_rows(p_booking) r where not r.ok),
    'passes', (select coalesce(jsonb_agg(jsonb_build_object('what', coalesce(o.what, 'BL and DO'), 'by', o.approved_by, 'reason', o.reason, 'on', public.kl_local_date(o.approved_at)) order by o.approved_at desc), '[]') from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = v_t),
    'line_do', (select jsonb_build_object('on', public.kl_local_date(x.line_do_received_at), 'none', x.line_do_none_at is not null) from public.kl_do_checks x where x.booking_id = p_booking),
    'do', (select jsonb_build_object('no', d.do_no, 'on', public.kl_local_date(d.issued_at), 'till', d.valid_till) from public.kl_delivery_orders d where d.booking_id = p_booking and d.voided_at is null order by d.version desc limit 1),
    -- imports: what the Tax Invoice waits for besides the BLs and the DO, by the rule that refuses it
    'igm', b.direction <> 'Import' or not coalesce(d -> 'docs' ? 'IGM no.', false), 'can', b.direction <> 'Import' or not coalesce(d -> 'docs' ? 'Arrival notice', false),
    -- Lifecycle steps whose work is done on its own page: the agent's account that holds this booking is settled; for Admins, sell and buy are typed
    'auto', (select coalesce(jsonb_object_agg(z.k, z.d), '{}') from (
        select 'lc_agent_soa' k, to_jsonb(min(public.kl_local_date(t.settled_at))) d from public.kl_settlements t join public.kl_settlement_lines l on l.settlement_id = t.id and l.booking_id = p_booking and not l.removed where t.status = 'settled' having count(*) > 0
        union all select 'lc_rates_set', 'null'::jsonb where public.is_admin() and exists (select 1 from public.booking_charges x where x.booking_id = p_booking and x.type = 'sell' and x.amount > 0)
          and (exists (select 1 from public.booking_charges x where x.booking_id = p_booking and x.type = 'buy' and x.amount > 0) or exists (select 1 from public.kl_booking_slot_costs x where x.booking_id = p_booking and x.rate > 0))) z),
    'do_marked', m ->> 'lc_do_released', 'empties', v_boxes,
    'stops', to_jsonb(c.blockers), 'open', to_jsonb(c.waits), 'admin', public.is_admin());
end $function$;
revoke all on function public.kl_booking_glance(uuid) from public, anon;
grant execute on function public.kl_booking_glance(uuid) to authenticated;
comment on function public.kl_booking_glance(uuid) is '3682: the facts at the top of a Kinetic NVOCC booking, for staff. Never an amount.';

insert into public._functions_before (migration, signature, body) values (3682, '(done)', 'select 1');
notify pgrst, 'reload schema';
