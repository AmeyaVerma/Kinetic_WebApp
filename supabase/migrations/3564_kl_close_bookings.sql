-- A second run stops here and changes nothing; 3564_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3564 and signature = '(done)') then raise exception '3564 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3564 Kinetic NVOCC: closing a booking (F157, F10, D10). Our own containers are at stake, so the RKS rule is not enough.
--  Never closes, by nobody: a box still out (an export too, its box comes back abroad), an invoice not paid, detention not billed or waived, a Customs hold not decided,
--  a repair still to be recovered, the agent's account of that month not settled.
--  By itself only when also: a House BL released or surrendered, the DO given on an import, an invoice made. An Admin may close without those, with a note.
--  By itself at all only after an Admin has seen the list of what would close and pressed Yes (setting auto_close_on, off at first; it also covers Kinetic freight).
--  Closing sets the boxes free for the next booking. Old invoices brought over as drafts count as paid (D3).
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create or replace function public._kl_close_state(p_booking uuid, out blockers text[], out waits text[]) language plpgsql stable security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; v text; n int; m int; v_agent uuid; v_month date; k record;
begin
  blockers := '{}'; waits := '{}';
  select * into b from public.bookings where id = p_booking;
  if not found then return; end if;
  -- the boxes
  select count(*), count(*) filter (where not q.back), string_agg(q.container_no, ', ' order by q.container_no) filter (where not q.back) into n, m, v from public._kl_boxes(b.tenant_id, array[p_booking]) q;
  if n = 0 then blockers := blockers || 'no container is on the booking'::text;
  elsif m > 0 then blockers := blockers || format('%s of %s containers %s not back empty (%s)', m, n, case when m = 1 then 'is' else 'are' end, left(v, 120)); end if;
  -- money of the customer. A proforma is money still owed; an old draft from the earlier ERP is not
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'a ' || lower(i.doc_kind)), ', ' order by i.created_at) into v from public.invoices i
   where i.booking_id = p_booking and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind in ('Tax Invoice', 'Debit Note', 'Proforma')
     and (i.made_in_erp or coalesce(i.status, '') <> 'Draft') and coalesce(i.status, '') <> 'Paid' and i.paid_at is null and (i.doc_kind = 'Proforma' or coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v is not null then blockers := blockers || ('these invoices are not fully paid: ' || v); end if;
  -- detention. Free days nobody has checked cannot say that nothing is owed, unless the box came back within the shorter of what was filled in
  for k in select c.container_id, c.container_no, c.chargeable_days, coalesce((select sum(d.chargeable_days) from public.dnd_billing d where d.booking_id = p_booking and d.container_id = c.container_id and d.status = 'invoiced'), 0) billed from public._kl_box_clock(p_booking) c where c.clock_start is not null order by c.container_no loop
    if k.chargeable_days > k.billed then blockers := blockers || format('%s has %s day%s of detention not billed or waived', k.container_no, k.chargeable_days - k.billed, case when k.chargeable_days - k.billed = 1 then '' else 's' end); end if;
  end loop;
  select string_agg(c.container_no, ', ' order by c.container_no) into v from public.kl_customs_holds h join public.containers c on c.id = h.container_id where h.booking_id = p_booking and h.status in ('open', 'waiting');
  if v is not null then blockers := blockers || ('a Customs hold is not decided yet: ' || v); end if;
  -- repairs charged to the customer or the agent
  select string_agg(e.job_no, ', ' order by e.job_no) into v from public.mnr_estimates e where e.returned_on_booking_id = p_booking and e.charge_to in ('customer', 'agent') and e.stage not in ('closed', 'rejected');
  if v is not null then blockers := blockers || ('a repair is still to be recovered: ' || v); end if;
  -- the agent's account for the booking's month
  v_agent := coalesce(b.pod_agent_id, public.try_uuid(case when b.direction = 'Import' then b.origin_agent_id else b.destination_agent_id end));
  v_month := date_trunc('month', coalesce(b.booking_date, b.created_at::date))::date;
  if v_agent is not null and not exists (select 1 from public.booking_milestones z where z.booking_id = p_booking and z.key = 'lc_agent_soa' and z.completed_at is not null)
     and not exists (select 1 from public.kl_settlements s where s.agent_id = v_agent and s.status = 'settled' and (s.month = v_month or exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and l.booking_id = p_booking and not l.removed))) then
    blockers := blockers || ('the agent''s account for ' || to_char(v_month, 'FMMonth YYYY') || ' is not settled');
  end if;
  -- what only holds up closing by itself
  if v_agent is null then waits := waits || 'no agent is on it, so the agent''s account cannot be checked'::text; end if;
  if not exists (select 1 from public.invoices i where i.booking_id = p_booking and i.type = 'AR' and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.doc_kind <> 'Credit Note') then waits := waits || 'no invoice was made on it'::text; end if;
  if not exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled' and (l.status = 'Released' or l.lifecycle = 'Released' or l.status = 'Issued' and l.bl_type in ('Surrender', 'Seaway', 'Express', 'RFS')))
     and not exists (select 1 from public.booking_milestones z where z.booking_id = p_booking and z.key in ('lc_hbl_released', 'lc_hbl_surrendered', 'lc_hbl_issued') and z.completed_at is not null) then waits := waits || 'the House BL is not marked released or surrendered'::text; end if;
  if b.direction = 'Import' and not exists (select 1 from public.kl_delivery_orders o where o.booking_id = p_booking and o.voided_at is null) and not exists (select 1 from public.booking_milestones z where z.booking_id = p_booking and z.key = 'lc_do_released' and z.completed_at is not null) then
    waits := waits || 'the DO is not marked released'::text; end if;
end $function$;
revoke all on function public._kl_close_state(uuid) from public, anon, authenticated;

create or replace function public.kl_close_state(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare s record;
begin
  if not public.is_staff() or not public.can_read_nvocc() or not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc') or not public.kl_tenant(public.auth_tenant_id()) then return null; end if;
  select * into s from public._kl_close_state(p_booking);
  return jsonb_build_object('blockers', to_jsonb(s.blockers), 'waits', to_jsonb(s.waits), 'closed', public._kl_closed(p_booking), 'may', public.is_admin());
end $function$;

-- the list to look at first: every open booking whose boxes are all back, with what is still open. Nothing open = the ERP would close it now
create or replace function public.kl_close_list() returns table(booking_id uuid, booking_ref text, kind text, direction text, customer text, containers integer, last_back date, blockers text[], waits text[], would_close boolean) language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() or not public.kl_tenant(v_t) then raise exception 'Only an Admin sees this list.' using errcode = '42501'; end if;
  return query
  select b.id, b.booking_ref, 'NVOCC'::text, b.direction, b.booking_party_name, x.n, x.d, s.blockers, s.waits, cardinality(s.blockers) = 0 and cardinality(s.waits) = 0
    from public.bookings b join (select q.booking_id, count(*)::int n, max(q.back_on) d from public._kl_boxes(v_t) q group by 1 having bool_and(q.back)) x on x.booking_id = b.id cross join lateral public._kl_close_state(b.id) s
   where b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and not public._kl_closed(b.id)
  union all
  select f.id, f.ref, 'Freight'::text, f.booking_type, f.customer_name, (select count(*)::int from public.ff_containers c where c.ff_shipment_id = f.id), (select max(coalesce(c.empty_dropoff_on, c.empty_return_on)) from public.ff_containers c where c.ff_shipment_id = f.id), z.a, z.w, cardinality(z.a) = 0 and cardinality(z.w) = 0
    from public.ff_shipments f cross join lateral (select public.rks_close_blockers(f.id) a, public._rks_close_notes(f.id) w) z
   where f.tenant_id = v_t and f.deleted_at is null and f.closed_at is null and f.parent_id is null and not coalesce(f.is_test, false) and not coalesce(f.on_hold, false) and coalesce(f.workflow_status, '') <> 'Cancelled'
     and exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id) and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = f.id and coalesce(c.empty_dropoff_on, c.empty_return_on) is null)
  order by 10 desc, 2;
end $function$;

create or replace function public.kl_auto_close() returns integer language plpgsql security definer set search_path to 'public' as $function$
declare r record; s record; n int := 0;
begin
  for r in select b.id, b.booking_ref, b.tenant_id from public.bookings b where public.kl_tenant(b.tenant_id) and public._kl_feature(b.tenant_id, 'auto_close_on') and b.module = 'nvocc' and b.workflow_status <> 'Hold' and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and not public._kl_closed(b.id) loop
    begin
      select * into s from public._kl_close_state(r.id);
      continue when cardinality(s.blockers) > 0 or cardinality(s.waits) > 0;
      -- reopened by an Admin: it stays open until they close it
      continue when exists (select 1 from public.booking_milestones m where m.booking_id = r.id and m.key = 'lc_close' and m.completed_at is null);
      insert into public.booking_milestones (booking_id, tenant_id, key, completed_at, completed_by) values (r.id, r.tenant_id, 'lc_close', now(), 'the ERP (finished)');
      insert into public.audit_log (tenant_id, table_name, record_id, action, new_data) values (r.tenant_id, 'bookings', r.id, 'BOOKING_CLOSED', jsonb_build_object('by', 'the ERP', 'note', 'Finished: every container is back, everything is paid and settled'));
      n := n + 1;
    exception when others then raise warning 'kl_auto_close %: %', r.booking_ref, sqlerrm; end;
  end loop;
  return n;
end $function$;
revoke all on function public.kl_close_state(uuid), public.kl_close_list() from public, anon;
revoke all on function public.kl_auto_close() from public, anon, authenticated;
grant execute on function public.kl_close_state(uuid), public.kl_close_list() to authenticated;

-- Yes (or no) to closing by itself. Yes closes the finished ones at once.
create or replace function public.kl_auto_close_switch(p_on boolean) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); n int := 0;
begin
  if not public.is_admin() or not public.kl_tenant(v_t) then raise exception 'Only an Admin switches this.' using errcode = '42501'; end if;
  update public.kl_settings set value = to_jsonb(p_on), updated_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), updated_at = now() where tenant_id = v_t and key = 'auto_close_on';
  if p_on then n := public.kl_auto_close(); end if; -- freight follows with the 30 minute job
  return n;
end $function$;
create or replace function public.kl_auto_close_is_on() returns boolean language sql stable security definer set search_path to 'public' as $function$ select public._kl_feature(public.auth_tenant_id(), 'auto_close_on') and public.is_staff() $function$;
revoke all on function public.kl_auto_close_switch(boolean), public.kl_auto_close_is_on() from public, anon;
grant execute on function public.kl_auto_close_switch(boolean), public.kl_auto_close_is_on() to authenticated;

-- the rule at the door: whoever closes, and the note when something soft is open
alter table public.booking_milestones add column if not exists note text;
create or replace function public.guard_kl_close() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid; v_mod text; s record;
begin
  if new.key <> 'lc_close' or new.completed_at is null or tg_op = 'UPDATE' and old.completed_at is not null then return new; end if;
  select x.tenant_id, x.module into v_ten, v_mod from public.bookings x where x.id = new.booking_id;
  if v_mod is distinct from 'nvocc' or not public.kl_tenant(v_ten) then return new; end if;
  select * into s from public._kl_close_state(new.booking_id);
  if cardinality(s.blockers) > 0 then raise exception 'This booking cannot close yet: %.', array_to_string(s.blockers, '; ') using errcode = 'restrict_violation'; end if;
  if cardinality(s.waits) > 0 and length(btrim(coalesce(new.note, ''))) < 3 then raise exception 'Before closing: %. Write a note to close it anyway.', array_to_string(s.waits, '; ') using errcode = 'restrict_violation'; end if;
  return new;
end $function$;
revoke all on function public.guard_kl_close() from public, anon, authenticated;
drop trigger if exists ad_guard_kl_close on public.booking_milestones;
create trigger ad_guard_kl_close before insert or update on public.booking_milestones for each row execute function public.guard_kl_close();

-- closing sets the boxes free
create or replace function public.kl_close_frees_boxes() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare r record;
begin
  if new.key <> 'lc_close' or new.completed_at is null or tg_op = 'UPDATE' and old.completed_at is not null then return null; end if;
  if not exists (select 1 from public.bookings x where x.id = new.booking_id and x.module = 'nvocc' and public.kl_tenant(x.tenant_id)) then return null; end if;
  for r in select bc.id, bc.container_id, q.back_on from public.booking_containers bc join public._kl_boxes((select tenant_id from public.bookings where id = new.booking_id), array[new.booking_id]) q on q.container_id = bc.container_id and q.back
            where bc.booking_id = new.booking_id and bc.released_at is null loop
    update public.booking_containers set released_at = coalesce(public._kl_noon_ist(r.back_on), now()), release_reason = 'returned' where id = r.id;
    -- a box under repair, off hire or already on its next trip keeps its own status
    update public.containers c set current_booking_id = null, fleet_status = case when c.fleet_status in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out') then 'empty_returned' else c.fleet_status end,
           status = case when c.fleet_status in ('empty_out', 'full_in', 'on_vessel', 'in_transshipment', 'discharged', 'full_out') then public.kl_legacy_status('empty_returned', c.status) else c.status end, updated_at = now()
     where c.id = r.container_id and (c.current_booking_id is null or c.current_booking_id = new.booking_id);
  end loop;
  return null;
end $function$;
revoke all on function public.kl_close_frees_boxes() from public, anon, authenticated;
drop trigger if exists zz_kl_close_frees_boxes on public.booking_milestones;
create trigger zz_kl_close_frees_boxes after insert or update on public.booking_milestones for each row execute function public.kl_close_frees_boxes();

-- an Admin closes several from the list with one note; what cannot close is left, with the reason
create or replace function public.kl_close_many(p_ids uuid[], p_note text) returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare b record; v_n int := 0; v_left jsonb := '[]'; v_me text;
begin
  if not public.is_admin() or not public.kl_tenant(public.auth_tenant_id()) then raise exception 'Only an Admin closes bookings.' using errcode = '42501'; end if;
  if cardinality(p_ids) is null or cardinality(p_ids) not between 1 and 200 then raise exception 'Choose at least one booking.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  for b in select x.id, x.booking_ref, x.tenant_id from public.bookings x where x.id = any (p_ids) and x.tenant_id = public.auth_tenant_id() and x.module = 'nvocc' and not public._kl_closed(x.id) order by x.booking_ref loop
    begin
      insert into public.booking_milestones (booking_id, tenant_id, key, completed_at, completed_by, note) values (b.id, b.tenant_id, 'lc_close', now(), v_me, nullif(btrim(coalesce(p_note, '')), ''))
      on conflict (booking_id, key) do update set completed_at = excluded.completed_at, completed_by = excluded.completed_by, note = excluded.note;
      v_n := v_n + 1;
    exception when restrict_violation then v_left := v_left || jsonb_build_object('ref', b.booking_ref, 'why', sqlerrm); end;
  end loop;
  return jsonb_build_object('closed', v_n, 'left', v_left);
end $function$;
revoke all on function public.kl_close_many(uuid[], text) from public, anon;
grant execute on function public.kl_close_many(uuid[], text) to authenticated;

-- every 30 minutes, beside the RKS job
select cron.schedule('kl-booking-upkeep', '17,47 * * * *', 'select public.kl_auto_close()');

insert into public._functions_before (migration, signature, body) values (3564, '(done)', 'select 1');
