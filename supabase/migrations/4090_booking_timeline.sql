-- 4090 (kr/167): the timeline of a booking. January 2027 document, change 9. RKS and Kinetic, freight and NVOCC.
-- Every change of line, agent or line booking number, and every delay of ETD or ETA, is kept by the database itself as it is saved; the reason is typed on the Lifecycle.
-- A change is never held up for its reason. Changes already in the history (audit_log) are taken over, marked old. Needs nothing newer than 4089. Undo: 4090_undo.sql.
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4090) then raise exception '4090 has already been run'; end if;
  if to_regprocedure('public._rates_admin()') is null then raise exception 'Run 4084 first'; end if;
end $$;

create table public.booking_timeline (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  ff_shipment_id uuid references public.ff_shipments(id) on delete cascade,
  booking_id uuid references public.bookings(id) on delete cascade,
  kind text not null check (kind in ('line', 'agent', 'booking_no', 'delay', 'confirmed', 'note')),
  on_day date not null,
  was jsonb, now_is jsonb, days int,
  words text check (length(words) <= 300),
  reason text check (length(reason) <= 300),
  old boolean not null default false, -- taken over from the history of before 4090
  at timestamptz not null default now(), by_id uuid, by_name text,
  reason_at timestamptz, reason_by text,
  check (num_nonnulls(ff_shipment_id, booking_id) = 1)
);
create index booking_timeline_ff_idx on public.booking_timeline (ff_shipment_id) where ff_shipment_id is not null;
create index booking_timeline_nv_idx on public.booking_timeline (booking_id) where booking_id is not null;
create index booking_timeline_tenant_idx on public.booking_timeline (tenant_id);
create unique index booking_timeline_confirmed_once on public.booking_timeline (coalesce(ff_shipment_id, booking_id)) where kind = 'confirmed';
alter table public.booking_timeline enable row level security; -- no policy: read and written only through the functions below
revoke all on public.booking_timeline from public, anon, authenticated;
comment on table public.booking_timeline is '4090: changes of line, agent and line booking number, delays, and entries typed by staff, per booking. Written by triggers and timeline_* functions.';

-- what the timeline follows, out of a booking as it was saved
create function public._tl_state(j jsonb, p_nv boolean) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'line', nullif(trim(case when p_nv then j ->> 'shipping_line' else coalesce((select l.name from public.lines l where l.id::text = j ->> 'line_id'), j ->> 'line_name') end), ''),
    'agent', nullif(trim(case when p_nv then (select a.name from public.agents a where a.id::text = case when j ->> 'direction' = 'Import' then j ->> 'origin_agent_id' else coalesce(nullif(j ->> 'pod_agent_id', ''), j ->> 'destination_agent_id') end)
                         else coalesce((select a.name from public.agents a where a.id::text = j ->> 'agent_ref'), nullif(j ->> 'agent_name', ''), j ->> 'origin_agent_name') end), ''),
    'booking_no', case when p_nv then null else nullif(trim(j ->> 'line_booking_no'), '') end,
    'etd', case when p_nv then public.rks_ist_date(nullif(j ->> 'etd', '')::timestamptz) else public.rks_ist_date(coalesce(nullif(j ->> 'pol_etd', ''), nullif(j ->> 'etd', ''))::timestamptz) end,
    'eta', case when p_nv then public.rks_ist_date(nullif(j ->> 'eta', '')::timestamptz) else public.rks_ist_date(coalesce(nullif(j ->> 'pod_eta', ''), nullif(j ->> 'eta', ''))::timestamptz) end,
    'vessel', nullif(trim(j ->> 'vessel_name'), '')) $$;

-- one save compared with the one before. A second change on the same day, before a reason is given, moves the same entry on; changed back, the entry goes.
create function public._tl_record(p_old jsonb, p_new jsonb, p_nv boolean, p_at timestamptz, p_who uuid, p_hist boolean) returns void language plpgsql security definer set search_path = public as $$
declare a jsonb := public._tl_state(p_old, p_nv); b jsonb := public._tl_state(p_new, p_nv); k text; r public.booking_timeline%rowtype; v_id uuid := (p_new ->> 'id')::uuid; v_day date := public.rks_ist_date(p_at); v_was jsonb; v_now jsonb; v_n int; v_who text;
begin
  if a = b then return; end if;
  v_who := (select p.name from public.profiles p where p.id = p_who);
  foreach k in array array['line', 'agent', 'booking_no'] loop
    continue when lower(coalesce(a ->> k, '')) = lower(coalesce(b ->> k, ''));
    select * into r from public.booking_timeline t where coalesce(t.ff_shipment_id, t.booking_id) = v_id and t.kind = k order by t.at desc limit 1;
    if r.id is not null and ((r.reason is null and r.on_day = v_day) or (a -> k = 'null'::jsonb and r.now_is = 'null'::jsonb)) then
      if lower(coalesce(r.was #>> '{}', '')) = lower(coalesce(b ->> k, '')) then delete from public.booking_timeline where id = r.id;
      else update public.booking_timeline set now_is = b -> k, by_id = p_who, by_name = v_who where id = r.id; end if;
    elsif a ->> k is not null then -- filled in for the first time is no change
      insert into public.booking_timeline (tenant_id, ff_shipment_id, booking_id, kind, on_day, was, now_is, old, at, by_id, by_name)
      values ((p_new ->> 'tenant_id')::uuid, case when not p_nv then v_id end, case when p_nv then v_id end, k, v_day, a -> k, b -> k, p_hist, p_at, p_who, v_who);
    end if;
  end loop;
  if (a ->> 'etd', a ->> 'eta') is distinct from (b ->> 'etd', b ->> 'eta') then
    select * into r from public.booking_timeline t where coalesce(t.ff_shipment_id, t.booking_id) = v_id and t.kind = 'delay' and t.reason is null and t.on_day = v_day order by t.at desc limit 1;
    v_was := coalesce(r.was, jsonb_build_object('etd', a -> 'etd', 'eta', a -> 'eta', 'vessel', a -> 'vessel')); v_now := jsonb_build_object('etd', b -> 'etd', 'eta', b -> 'eta', 'vessel', b -> 'vessel');
    v_n := greatest((v_now ->> 'etd')::date - (v_was ->> 'etd')::date, (v_now ->> 'eta')::date - (v_was ->> 'eta')::date); -- greatest() leaves a blank out
    if r.id is not null and coalesce(v_n, 0) <= 0 then delete from public.booking_timeline where id = r.id;
    elsif r.id is not null then update public.booking_timeline set now_is = v_now, days = v_n, by_id = p_who, by_name = v_who where id = r.id;
    elsif v_n > 0 then
      insert into public.booking_timeline (tenant_id, ff_shipment_id, booking_id, kind, on_day, was, now_is, days, old, at, by_id, by_name)
      values ((p_new ->> 'tenant_id')::uuid, case when not p_nv then v_id end, case when p_nv then v_id end, 'delay', v_day, v_was, v_now, v_n, p_hist, p_at, p_who, v_who);
    end if;
  end if;
end $$;

create function public._tl_ff() returns trigger language plpgsql security definer set search_path = public as $$ begin
  if new.parent_id is null and new.deleted_at is null and new.reused_at is not distinct from old.reused_at and public.ff_rules_tenant(new.tenant_id) then perform public._tl_record(to_jsonb(old), to_jsonb(new), false, now(), auth.uid(), false); end if;
  return null;
exception when others then raise warning 'timeline: %', sqlerrm; return null; -- the booking is saved all the same
end $$;
create function public._tl_nv() returns trigger language plpgsql security definer set search_path = public as $$ begin
  if new.module = 'nvocc' and public.ff_rules_tenant(new.tenant_id) then perform public._tl_record(to_jsonb(old), to_jsonb(new), true, now(), auth.uid(), false); end if;
  return null;
exception when others then raise warning 'timeline: %', sqlerrm; return null; -- the booking is saved all the same
end $$;
create trigger zzz_timeline after update on public.ff_shipments for each row when (
  (old.line_id, old.line_name, old.agent_ref, old.agent_name, old.origin_agent_name, old.line_booking_no, old.pol_etd, old.etd, old.pod_eta, old.eta) is distinct from
  (new.line_id, new.line_name, new.agent_ref, new.agent_name, new.origin_agent_name, new.line_booking_no, new.pol_etd, new.etd, new.pod_eta, new.eta)) execute function public._tl_ff();
create trigger zzz_timeline after update on public.bookings for each row when (
  (old.shipping_line, old.origin_agent_id, old.destination_agent_id, old.pod_agent_id, old.etd, old.eta) is distinct from
  (new.shipping_line, new.origin_agent_id, new.destination_agent_id, new.pod_agent_id, new.etd, new.eta)) execute function public._tl_nv();

-- may this person open (or, p_write, fill in) the Lifecycle of this booking? Its company, or nothing
create function public._tl_gate(p_ff uuid, p_booking uuid, p_write boolean) returns uuid language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_ok boolean; begin
  if auth.uid() is null or v_t is null or num_nonnulls(p_ff, p_booking) <> 1 or public._portal_fenced() or not public.ff_rules_tenant(v_t) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if p_ff is not null then
    v_ok := exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t and s.deleted_at is null)
      and case when p_write then public.acc_gate('rb.lifecycle.use', public.auth_role() = 'admin') else public.acc_gate('rb.lifecycle.view', public.can_read_ff()) end;
  else
    v_ok := exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc') and case when p_write then public.can_write_nvocc() else public.can_read_nvocc() end;
  end if;
  if not coalesce(v_ok, false) then raise exception 'You do not have access to the lifecycle of this booking.' using errcode = 'insufficient_privilege'; end if;
  return v_t;
end $$;

-- the entries of one booking, with the reason of a roll-over of the same day where staff gave it there
create function public._tl_entries(p_id uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'on', t.on_day, 'was', t.was, 'now', t.now_is, 'days', t.days, 'words', t.words, 'reason', coalesce(t.reason, r.why), 'rolled', t.reason is null and r.why is not null,
           'old', t.old, 'by', t.by_name, 'mine', t.by_id = auth.uid(), 'reason_by', t.reason_by) order by t.on_day, t.at), '[]'::jsonb)
    from public.booking_timeline t
    left join lateral (select x.why from (
        select case o.reason when 'cargo_docs_late' then 'cargo or documents late' when 'customs_hold' then 'customs hold' when 'space' then 'no space' when 'overbooking' then 'overbooking' when 'port_omission' then 'port omission' when 'no_equipment' then 'no equipment' else o.reason end
               || coalesce('. ' || nullif(trim(o.comment), ''), '') why, o.rolled_at at from public.ff_rollovers o where o.ff_shipment_id = t.ff_shipment_id and public.rks_ist_date(o.rolled_at) = t.on_day
        union all select lower(k.reason) || coalesce('. ' || nullif(trim(k.comment), ''), ''), k.created_at from public.kl_rollovers k where k.booking_id = t.booking_id and public.rks_ist_date(k.created_at) = t.on_day) x order by x.at desc limit 1) r on t.kind = 'delay'
   where coalesce(t.ff_shipment_id, t.booking_id) = p_id $$;

-- the Lifecycle's card: what changed, and what still has no reason
create function public.timeline_changes(p_ff uuid, p_booking uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin perform public._tl_gate(p_ff, p_booking, false); return public._tl_entries(coalesce(p_ff, p_booking)); end $$;

-- the whole timeline, for Admins: Siddharth, Seema, Capt. Khurana
create function public.booking_timeline(p_ff uuid, p_booking uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._rates_admin(); s public.ff_shipments%rowtype; b public.bookings%rowtype; e record; st jsonb; v jsonb := '[]'; today date := (now() at time zone 'Asia/Kolkata')::date; v_req date; d date; v_nv boolean := p_booking is not null;
begin
  perform public._tl_gate(p_ff, p_booking, false);
  select q.enquiry_date d, q.customer_name who, q.containers, q.pol, coalesce(nullif(q.fpod, ''), q.pod) pod into e from public.enquiries q where q.tenant_id = v_t and case when v_nv then q.nvocc_booking_id = p_booking else q.booking_id = p_ff end order by q.enquiry_date limit 1;
  if e.d is not null then v := v || jsonb_build_object('k', 'enquiry', 'on', e.d, 'who', e.who, 'boxes', e.containers, 'pol', e.pol, 'pod', e.pod); end if;
  if not v_nv then
    select * into s from public.ff_shipments x where x.id = p_ff; st := public._tl_state(to_jsonb(s), false);
    select min(x.step_date) into v_req from public.ff_step_dates x where x.ff_shipment_id = p_ff and x.step_code in ('imp_request', 'exp_request');
    if e.d is null and v_req is not null then v := v || jsonb_build_object('k', 'request', 'on', v_req, 'who', s.customer_name); end if;
    if s.dsr_booking_request_sent is not null then v := v || jsonb_build_object('k', 'sent', 'on', s.dsr_booking_request_sent::date, 'who', st ->> 'agent', 'line', st ->> 'line'); end if;
    if s.dsr_booking_confirmed is not null then v := v || jsonb_build_object('k', 'given', 'on', s.dsr_booking_confirmed::date, 'who', st ->> 'line', 'no', st ->> 'booking_no'); end if;
    if s.dsr_actual_arrival is not null then v := v || jsonb_build_object('k', 'arrived', 'on', s.dsr_actual_arrival::date, 'port', s.destination); end if;
    if s.workflow_status = 'Cancelled' then v := v || jsonb_build_object('k', 'cancelled', 'on', public.rks_ist_date(s.cancelled_at), 'why', nullif(trim(s.cancelled_reason), '')); end if;
    if (st ->> 'etd')::date <= today and s.workflow_status is distinct from 'Cancelled' then v := v || jsonb_build_object('k', 'sailed', 'on', st -> 'etd', 'port', coalesce(s.port_of_loading, s.origin), 'vessel', concat_ws(' ', s.vessel_name, s.voyage_no)); end if;
  else
    select * into b from public.bookings x where x.id = p_booking; st := public._tl_state(to_jsonb(b), true);
    if e.d is null then
      select public.rks_ist_date(min(m.completed_at)) into v_req from public.booking_milestones m where m.booking_id = p_booking and m.key = 'lc_booking_received';
      if coalesce(v_req, b.booking_date::date) is not null then v := v || jsonb_build_object('k', 'request', 'on', coalesce(v_req, b.booking_date::date), 'who', b.booking_party_name); end if;
    end if;
    select public.rks_ist_date(min(m.completed_at)) into d from public.booking_milestones m where m.booking_id = p_booking and m.key = 'lc_carrier_confirmed';
    if d is not null then v := v || jsonb_build_object('k', 'given', 'on', d, 'who', st ->> 'line'); end if;
    if b.arrival_date is not null then v := v || jsonb_build_object('k', 'arrived', 'on', b.arrival_date::date, 'port', b.pod); end if;
    if coalesce(b.cancelled, false) then v := v || jsonb_build_object('k', 'cancelled', 'on', public.rks_ist_date(b.cancelled_at), 'why', nullif(trim(b.cancel_reason), '')); end if;
    if (st ->> 'etd')::date <= today and not coalesce(b.cancelled, false) then v := v || jsonb_build_object('k', 'sailed', 'on', st -> 'etd', 'port', b.pol, 'vessel', concat_ws(' ', b.vessel_name, b.voyage_no)); end if;
  end if;
  d := public._book_closed_on(coalesce(p_ff, p_booking));
  if d is not null then v := v || jsonb_build_object('k', 'closed', 'on', d); end if;
  return jsonb_build_object('steps', v, 'entries', public._tl_entries(coalesce(p_ff, p_booking)));
end $$;

create function public.timeline_reason(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r public.booking_timeline%rowtype; v text := nullif(trim(regexp_replace(p_reason, '\s+', ' ', 'g')), ''); begin
  select * into r from public.booking_timeline where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That entry is not there any more. Open the page again.' using errcode = 'no_data_found'; end if;
  perform public._tl_gate(r.ff_shipment_id, r.booking_id, true);
  if r.kind in ('confirmed', 'note') then raise exception 'Only a change or a delay has a reason.' using errcode = 'check_violation'; end if;
  if v is null or length(v) < 3 then raise exception 'Type the reason in a few words.' using errcode = 'check_violation'; end if;
  if length(v) > 300 then raise exception 'Keep the reason under 300 letters.' using errcode = 'check_violation'; end if;
  if r.reason is not null and r.reason is distinct from v and public.auth_role() <> 'admin' and r.reason_by is distinct from (select p.name from public.profiles p where p.id = auth.uid()) then raise exception 'The reason was typed by %. Ask them or an Admin to change it.', r.reason_by using errcode = 'insufficient_privilege'; end if;
  update public.booking_timeline set reason = v, reason_at = now(), reason_by = (select p.name from public.profiles p where p.id = auth.uid()) where id = p_id;
end $$;

-- the date the customer confirmed the booking (one per booking, typed again it is corrected), or an entry in the person's own words
create function public.timeline_add(p_ff uuid, p_booking uuid, p_kind text, p_on date, p_words text) returns void language plpgsql security definer set search_path = public as $$
declare v_t uuid := public._tl_gate(p_ff, p_booking, true); v text := nullif(trim(regexp_replace(coalesce(p_words, ''), '\s+', ' ', 'g')), ''); v_who text := (select p.name from public.profiles p where p.id = auth.uid()); begin
  if p_kind is null or p_kind not in ('confirmed', 'note') then raise exception 'Choose what to add.' using errcode = 'check_violation'; end if;
  if p_on is null then raise exception 'Choose the date.' using errcode = 'check_violation'; end if;
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The date cannot be after today.' using errcode = 'check_violation'; end if;
  if p_on < (now() at time zone 'Asia/Kolkata')::date - 730 then raise exception 'That date is more than two years back. Check the year.' using errcode = 'check_violation'; end if;
  if p_kind = 'note' and (v is null or length(v) < 3) then raise exception 'Type what happened.' using errcode = 'check_violation'; end if;
  if length(v) > 300 then raise exception 'Keep it under 300 letters.' using errcode = 'check_violation'; end if;
  insert into public.booking_timeline (tenant_id, ff_shipment_id, booking_id, kind, on_day, words, by_id, by_name) values (v_t, p_ff, p_booking, p_kind, p_on, v, auth.uid(), v_who)
  on conflict (coalesce(ff_shipment_id, booking_id)) where kind = 'confirmed' do update set on_day = excluded.on_day, words = excluded.words, by_id = excluded.by_id, by_name = excluded.by_name, at = now();
end $$;

-- only what was typed by hand comes off, by whoever typed it or an Admin; a recorded change stays
create function public.timeline_remove(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
declare r public.booking_timeline%rowtype; begin
  select * into r from public.booking_timeline where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  perform public._tl_gate(r.ff_shipment_id, r.booking_id, true);
  if r.kind not in ('confirmed', 'note') then raise exception 'A recorded change stays on the timeline.' using errcode = 'restrict_violation'; end if;
  if r.by_id is distinct from auth.uid() and public.auth_role() <> 'admin' then raise exception 'Only % or an Admin can remove this.', coalesce(r.by_name, 'whoever typed it') using errcode = 'insufficient_privilege'; end if;
  delete from public.booking_timeline where id = p_id;
end $$;
create trigger booking_timeline_audit after insert or update or delete on public.booking_timeline for each row execute function public.audit_row_change();

revoke all on function public._tl_state(jsonb, boolean), public._tl_record(jsonb, jsonb, boolean, timestamptz, uuid, boolean), public._tl_ff(), public._tl_nv(), public._tl_gate(uuid, uuid, boolean), public._tl_entries(uuid) from public, anon, authenticated;
revoke all on function public.timeline_changes(uuid, uuid), public.booking_timeline(uuid, uuid), public.timeline_reason(uuid, text), public.timeline_add(uuid, uuid, text, date, text), public.timeline_remove(uuid) from public, anon, authenticated;
grant execute on function public.timeline_changes(uuid, uuid), public.booking_timeline(uuid, uuid), public.timeline_reason(uuid, text), public.timeline_add(uuid, uuid, text, date, text), public.timeline_remove(uuid) to authenticated;

-- the changes already in the history, oldest first
do $$ declare r record; begin
  alter table public.booking_timeline disable trigger booking_timeline_audit;
  for r in select a.table_name = 'bookings' nv, a.old_data o, a.new_data n, a.changed_at, a.actor_id from public.audit_log a
            where a.table_name in ('ff_shipments', 'bookings') and a.action = 'UPDATE' and a.old_data is not null and a.new_data is not null and public.ff_rules_tenant(a.tenant_id)
              and a.old_data ->> 'reused_at' is not distinct from a.new_data ->> 'reused_at'
              and case when a.table_name = 'bookings' then a.new_data ->> 'module' = 'nvocc' and exists (select 1 from public.bookings b where b.id = a.record_id)
                       else a.new_data ->> 'parent_id' is null and exists (select 1 from public.ff_shipments s where s.id = a.record_id and s.deleted_at is null) end
            order by a.changed_at, a.id loop
    perform public._tl_record(r.o, r.n, r.nv, r.changed_at, r.actor_id, true);
  end loop;
  alter table public.booking_timeline enable trigger booking_timeline_audit;
end $$;

insert into public._functions_before (migration, signature, body) values (4090, '(done)', 'select 1');
notify pgrst, 'reload schema';
