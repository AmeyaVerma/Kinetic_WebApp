-- A second run stops here and changes nothing; 3688_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3688 and signature = '(done)') then raise exception '3688 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3688 (C5): the lists a figure opens (/nvocc?show=word and /freight?view=word, switch booking_lists). The figure and the opened list ask the same function, so they always agree:
--   kl_list_ids('nvocc' or 'freight', word)  the bookings, as ids; empty answer (null) when this person may not see the list or it cannot be worked out here
--   kl_list_counts('nvocc' or 'freight')     every word with its number, for the figures; a word that is not there is not known
-- Words: arriving15, sailing15, noeta, nohbl, cutoff, freedays, dates, repairs, month, unbilled, rates. No amount is in any answer. unbilled and rates come from the money package's own functions
-- (rks_unbilled, rks_rates_missing) with their own rights, so staff learn nothing about buy or slot cost.
create or replace function public._kl_list_nvocc(p_tenant uuid, p_show text) returns uuid[] language sql stable security definer set search_path to 'public' as $function$
  with t as (select public.kl_local_date(now()) d),
  o as materialized (select x.*, s.stage_no, s.ask, public.kl_local_date(x.etd) sail, public.kl_local_date(x.eta) land from public.bookings x join public._kl_stages(p_tenant) s on s.booking_id = x.id
         where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and not s.closed and s.stage_no < 7)
  select coalesce(case p_show
    when 'arriving15' then (select array_agg(o.id) from o, t where o.stage_no < 5 and o.land between t.d and t.d + 15)
    when 'sailing15' then (select array_agg(o.id) from o, t where o.stage_no < 3 and o.sail between t.d and t.d + 15)
    when 'noeta' then (select array_agg(o.id) from o where o.stage_no < 5 and o.land is null)
    when 'nohbl' then (select array_agg(o.id) from o where nullif(btrim(o.hbl_no), '') is null and not exists (select 1 from public.bls l where l.booking_id = o.id and l.role = 'House' and l.status <> 'Cancelled'))
    when 'dates' then (select array_agg(o.id) from o where o.ask is not null)
    when 'month' then (select array_agg(x.id) from public.bookings x, t where x.tenant_id = p_tenant and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and date_trunc('month', coalesce(x.booking_date, public.kl_local_date(x.created_at))) = date_trunc('month', t.d))
    when 'cutoff' then (select array_agg(o.id) from o where o.direction = 'Export' and o.stage_no < 3 and o.workflow_status is distinct from 'Hold' and exists (select 1 from (values (o.planned_si_cutoff, 'lc_si', null), (o.planned_vgm_cutoff, 'lc_vgm', null), (o.planned_cy_cutoff, null, 'gate_in'), (o.planned_gate_close, null, 'gate_in')) c(at, step, box)
          where c.at <= now() + interval '3 days' and (c.step is null or not exists (select 1 from public.booking_milestones m where m.booking_id = o.id and m.key = c.step and m.completed_at is not null)) and (c.box is null or not public._kl_box_step_done(o.id, c.box))))
    when 'freedays' then (select array_agg(distinct z.booking_id) from jsonb_to_recordset(public._kl_mnr_boxes(p_tenant)) z(booking_id uuid, back boolean, "left" int) where not z.back and z."left" <= 3)
    when 'repairs' then (select array_agg(distinct e.returned_on_booking_id) from public.mnr_estimates e join public.bookings x on x.id = e.returned_on_booking_id where e.tenant_id = p_tenant and e.closed_at is null and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false))
    end, '{}') $function$;
create or replace function public._kl_list_freight(p_tenant uuid, p_show text) returns uuid[] language sql stable security definer set search_path to 'public' as $function$
  with t as (select public.kl_local_date(now()) d),
  o as materialized (select f.*, s.stage_no, coalesce(s.etd, public.kl_local_date(f.etd)) sail, coalesce(s.eta, public.kl_local_date(f.eta)) land, coalesce(s.etd_passed_not_sailed, false) late_sail, coalesce(s.eta_passed_not_arrived, false) late_land
         from public.ff_shipments f left join public.rks_booking_stages() s on s.ff_id = f.id where f.tenant_id = p_tenant and f.deleted_at is null and f.parent_id is null and not coalesce(f.is_test, false) and coalesce(f.workflow_status, '') <> 'Cancelled' and f.cancelled_at is null
          and f.closed_at is null and not coalesce(f.lc_closed, false))
  select coalesce(case p_show
    when 'noeta' then (select array_agg(o.id) from o where o.land is null and coalesce(o.stage_no, 0) < 3)
    when 'dates' then (select array_agg(o.id) from o where o.late_sail or o.late_land)
    when 'cutoff' then (select array_agg(o.id) from o where o.booking_type = 'Export' and not coalesce(o.on_hold, false) and coalesce(o.stage_no, 0) < 1 and exists (select 1 from (values (o.planned_si_cutoff, 'exp_si'), (o.planned_vgm_cutoff, 'exp_vgm')) c(at, step) where c.at <= now() + interval '3 days'
          and not exists (select 1 from public.ff_lifecycle_ticks k join public.lifecycle_steps l on l.id = k.step_id where k.ff_shipment_id = o.id and k.unticked_at is null and l.code = c.step)))
    when 'freedays' then (select array_agg(distinct d.ff_id) from public._container_days(p_tenant, false) d, t where d.returned_on is null and d.last_day <= t.d + 3)
    when 'repairs' then (select array_agg(distinct c.ff_shipment_id) from public.ff_containers c join o on o.id = c.ff_shipment_id where c.damage)
    end, '{}') $function$;
create or replace function public.kl_list_ids(p_kind text, p_show text) returns uuid[] language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v uuid[];
begin
  if v_t is null or not public.feature_on(v_t, 'booking_lists') or not public.kl_tenant(v_t) or not public.is_staff() or public._portal_fenced() then return null; end if;
  if p_kind = 'nvocc' and not public.can_read_nvocc() or p_kind = 'freight' and not public.can_read_ff() or p_kind not in ('nvocc', 'freight') then return null; end if;
  if p_show = 'unbilled' then
    if not public.feature_on(v_t, 'unbilled_one_list') then return null; end if;
    return (select coalesce(array_agg((to_jsonb(u) ->> 'booking_id')::uuid), '{}') from public.rks_unbilled() u where coalesce(to_jsonb(u) ->> 'kind', 'freight') = p_kind);
  elsif p_show = 'rates' then
    if not public.is_admin() or not public.feature_on(v_t, 'rates_missing') then return null; end if;
    return (select coalesce(array_agg((to_jsonb(u) ->> 'booking_id')::uuid), '{}') from public.rks_rates_missing() u where coalesce(to_jsonb(u) ->> 'kind', 'freight') = p_kind);
  end if;
  if p_kind = 'nvocc' and p_show = any (array['arriving15', 'sailing15', 'noeta', 'nohbl', 'cutoff', 'freedays', 'dates', 'repairs', 'month']) then return public._kl_list_nvocc(v_t, p_show); end if;
  -- on the freight list the other words are lists of the page itself (arriving, sailing, no HBL, this month)
  if p_kind = 'freight' and p_show = any (array['noeta', 'cutoff', 'freedays', 'dates', 'repairs']) then return public._kl_list_freight(v_t, p_show); end if;
  return null;
end $function$;
create or replace function public.kl_list_counts(p_kind text) returns jsonb language sql stable security definer set search_path to 'public' as $function$
  select coalesce(jsonb_object_agg(w.w, cardinality(w.ids)) filter (where w.ids is not null), '{}') from (select x w, public.kl_list_ids(p_kind, x) ids from unnest(array['arriving15', 'sailing15', 'noeta', 'nohbl', 'cutoff', 'freedays', 'dates', 'repairs', 'month', 'unbilled', 'rates']) x) w $function$;
revoke all on function public._kl_list_nvocc(uuid, text), public._kl_list_freight(uuid, text) from public, anon, authenticated;
revoke all on function public.kl_list_ids(text, text), public.kl_list_counts(text) from public, anon;
grant execute on function public.kl_list_ids(text, text), public.kl_list_counts(text) to authenticated;

insert into public._functions_before (migration, signature, body) values (3688, '(done)', 'select 1');
notify pgrst, 'reload schema';
