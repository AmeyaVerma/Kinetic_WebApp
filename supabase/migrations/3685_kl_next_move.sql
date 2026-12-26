-- A second run stops here and changes nothing; 3685_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3685 and signature = '(done)') then raise exception '3685 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3685 (C4): "it is your turn" at Kinetic (switch next_move). Freight: the RKS notices as they are. NVOCC: one notice to the person whose turn it is, once for each fact: the customer paid so
-- the House BL or the DO can go, the agent's collection is marked, the line's DO is in, the House BL is released or surrendered, our DO is out, the containers are out so the empties are due back.
-- What is already so on the day this goes in is noted as told, so no old booking rings. A detention notice of a booking's containers reads itself once none of them is late any more.
-- The cut-off reminders (3566) are a kind of their own and are not sent from here.
-- helper of this file only: keeps the body for the undo, then changes one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '3685: % is not as expected (% times, not %) near: %', p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3685, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
create table if not exists public.kl_told (booking_id uuid not null references public.bookings(id) on delete cascade, what text not null, told uuid, told_at timestamptz not null default now(), primary key (booking_id, what));
alter table public.kl_told enable row level security;
revoke all on table public.kl_told from public, anon, authenticated;
comment on table public.kl_told is '3685: which next-move notice was sent for an NVOCC booking, so it is sent once. A fact that is taken back is forgotten here.';

-- the facts that make it somebody's turn, true or false
create or replace function public._kl_next_facts(p_booking uuid) returns table(what text, is_so boolean, lane text, title text, body text, link text) language sql stable security definer set search_path to 'public' as $function$
  with b as materialized (select x.id, x.tenant_id, x.booking_ref ref, x.direction = 'Import' imp from public.bookings x where x.id = p_booking),
  r as materialized (select r.* from public._kl_release_rows(p_booking) r),
  h as (select count(*) n, coalesce(bool_and(l.status in ('Issued', 'Released')), false) all_issued, coalesce(bool_and(l.status = 'Released' or l.lifecycle = 'Released' or l.status = 'Issued' and l.bl_type in ('Surrender', 'Seaway', 'Express', 'RFS')), false) all_out
          from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled'),
  m as (select coalesce(bool_or(z.key in ('lc_hbl_released', 'lc_hbl_surrendered')), false) bl_out, coalesce(bool_or(z.key = 'lc_do_released'), false) do_out from public.booking_milestones z where z.booking_id = p_booking and z.completed_at is not null),
  d as (select exists (select 1 from public.kl_delivery_orders o where o.booking_id = p_booking and o.voided_at is null) is_out),
  x as (select b.*, h.n > 0 and h.all_out or m.bl_out bl_out, h.all_issued and h.n > 0 bl_ready, d.is_out or m.do_out do_out,
               not exists (select 1 from r where r.for_bl and not r.ok and not r.pass_bl) bl_can, not exists (select 1 from r where r.for_do and not r.ok and not r.pass_do) do_can, exists (select 1 from r where not r.ok and (r.pass_bl or r.pass_do)) passed,
               exists (select 1 from r where r.key = 'agent' and r.ok) agent, exists (select 1 from r where r.key = 'line_do' and r.ok) line_do from b, h, m, d),
  o as (select count(*) filter (where q.d ?| array['port_out', 'cfs_out', 'delivery']) n_out, count(*) n, count(*) filter (where q.back) n_back from b cross join lateral public._kl_boxes(b.tenant_id, array[b.id]) q)
  select v.* from x cross join o cross join lateral (values
    ('bl_can_go', not x.imp and x.bl_can and x.bl_ready and not x.bl_out, 'documents', case when x.passed then 'The House BL can go: ' else 'Customer has paid in full, the House BL can go: ' end || x.ref, case when x.passed then 'An Admin passed what was missing. Release it to the customer.' else 'Release it to the customer.' end, '/nvocc/' || x.id || '?tab=documents'),
    ('do_can_go', x.imp and x.do_can and not x.do_out, 'documents', case when x.passed then 'The DO can go: ' else 'Customer has paid in full, the DO can go: ' end || x.ref, 'Everything it waited for is here. Issue our DO.', '/nvocc/' || x.id || '?tab=documents'),
    ('agent_collected', x.agent and not case when x.imp then x.do_out else x.bl_out end, 'documents', 'The agent has collected the freight: ' || x.ref, 'It is marked on the booking.', '/nvocc/' || x.id || '?tab=documents'),
    ('line_do', x.imp and x.line_do and not x.do_out, 'documents', 'The line''s DO is in: ' || x.ref, 'Our DO is the next step, once the rest is in.', '/nvocc/' || x.id || '?tab=documents'),
    ('hbl_out', x.imp and x.bl_out and not x.do_out, 'documents', 'House BL released or surrendered: ' || x.ref, 'The DO no longer waits for the original once it is back or surrendered.', '/nvocc/' || x.id || '?tab=documents'),
    ('do_issued', x.do_out and x.imp and o.n_out = 0 and o.n_back = 0, 'containers', 'DO issued: ' || x.ref, case o.n when 0 then 'The containers can move now.' when 1 then '1 container can move now.' else o.n || ' containers can move now.' end, '/nvocc/' || x.id || '?tab=container'),
    ('boxes_out', x.imp and o.n_out > 0 and o.n_back < o.n, 'containers', 'Containers are out: ' || x.ref, 'The empties are due back next. Enter each date as it comes in.', '/nvocc/' || x.id || '?tab=container')) v(what, is_so, lane, title, body, link)
$function$;

create or replace function public._kl_tell_next(p_booking uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare b public.bookings%rowtype; f record; v_who uuid; v_rang uuid[] := '{}';
begin
  select * into b from public.bookings where id = p_booking;
  if not found or b.module <> 'nvocc' or not public.kl_tenant(b.tenant_id) or not public.feature_on(b.tenant_id, 'next_move') or coalesce(b.is_test, false) or coalesce(b.cancelled, false) or coalesce(b.voided, false) or public._kl_closed(p_booking) then return; end if;
  -- an old booking that was never looked at: its state today is noted, nobody is rung
  for f in select x.* from public._kl_next_facts(p_booking) x order by array_position(array['do_can_go', 'bl_can_go', 'do_issued', 'boxes_out', 'agent_collected', 'line_do', 'hbl_out'], x.what) loop
    if not coalesce(f.is_so, false) then
      -- taken back, or overtaken by the next step: the notice no longer stands as new, and the real one is told again
      delete from public.kl_told where booking_id = p_booking and what = f.what;
      if found then update public.notifications set read_at = now() where tenant_id = b.tenant_id and type = 'next_move' and link = f.link and read_at is null and split_part(title, ':', 1) = split_part(f.title, ':', 1); end if;
      continue;
    end if;
    if b.workflow_status = 'Hold' then continue; end if;
    v_who := public._work_person(b.tenant_id, f.lane);
    if v_who is null then continue; end if;
    insert into public.kl_told (booking_id, what, told) values (p_booking, f.what, v_who) on conflict do nothing;
    -- one thing just happened, so one notice: the most useful one comes first in the order above. Nobody is told what they did themselves
    if found and v_who is distinct from auth.uid() and not v_who = any (v_rang) then
      perform public.notify_user(b.tenant_id, v_who, 'next_move', f.title, f.body, f.link);
      v_rang := v_rang || v_who;
    end if;
  end loop;
  if exists (select 1 from public.notifications n where n.tenant_id = b.tenant_id and n.type = 'detention_started' and n.read_at is null and n.link = '/nvocc/' || b.booking_ref || '?tab=container')
     and not exists (select 1 from jsonb_to_recordset(public._kl_mnr_boxes(b.tenant_id, p_booking)) z(back boolean, "left" int) where not z.back and z."left" < 0) then
    update public.notifications n set read_at = now(), title = 'Dealt with: ' || n.title where n.tenant_id = b.tenant_id and n.type = 'detention_started' and n.read_at is null and n.link = '/nvocc/' || b.booking_ref || '?tab=container';
  end if;
end $function$;
create or replace function public.tg_kl_tell_next() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v uuid;
begin
  begin
    if tg_table_name = 'invoice_receipts' then select i.booking_id into v from public.invoices i where i.id = new.invoice_id;
    elsif tg_table_name = 'kl_bl_surrenders' then select l.booking_id into v from public.bls l where l.id = new.bl_id;
    else v := new.booking_id; end if;
    if v is not null then perform public._kl_tell_next(v); end if;
  exception when others then null; -- a notice never stops the work itself
  end;
  return null;
end $function$;
create or replace function public.tg_kl_tell_next_boxes() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v uuid;
begin
  begin
    for v in select distinct n.booking_id from fresh n where n.booking_id is not null loop perform public._kl_tell_next(v); end loop;
  exception when others then null;
  end;
  return null;
end $function$;
revoke all on function public._kl_next_facts(uuid), public._kl_tell_next(uuid), public.tg_kl_tell_next(), public.tg_kl_tell_next_boxes() from public, anon, authenticated;

create constraint trigger zz_kl_tell_next after insert or update of status, paid_at, zoho_status, deleted_at, cancelled_at, grand_total, booking_id on public.invoices deferrable initially deferred for each row when (new.booking_id is not null) execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update on public.invoice_receipts deferrable initially deferred for each row execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update on public.kl_agent_collections deferrable initially deferred for each row when (new.booking_id is not null) execute function public.tg_kl_tell_next();
create constraint trigger zz_tell_next_agent after insert or update on public.kl_agent_collections deferrable initially deferred for each row when (new.ff_shipment_id is not null) execute function public.tg_tell_next_move();
create constraint trigger zz_kl_tell_next after insert or update on public.kl_do_checks deferrable initially deferred for each row execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update of status, lifecycle, bl_type on public.bls deferrable initially deferred for each row execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update on public.kl_bl_surrenders deferrable initially deferred for each row execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update on public.kl_delivery_orders deferrable initially deferred for each row execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert on public.release_overrides deferrable initially deferred for each row when (new.booking_id is not null) execute function public.tg_kl_tell_next();
create constraint trigger zz_kl_tell_next after insert or update on public.booking_milestones deferrable initially deferred for each row when (new.key in ('lc_do_released', 'lc_hbl_released', 'lc_hbl_surrendered', 'lc_obl_received')) execute function public.tg_kl_tell_next();
-- many containers in one save are looked at once
create trigger zz_kl_tell_next_ins after insert on public.container_activity_marks referencing new table as fresh for each statement execute function public.tg_kl_tell_next_boxes();
create trigger zz_kl_tell_next_upd after update on public.container_activity_marks referencing new table as fresh for each statement execute function public.tg_kl_tell_next_boxes();
create trigger zz_kl_tell_next_ins after insert on public.container_events referencing new table as fresh for each statement execute function public.tg_kl_tell_next_boxes();

select pg_temp.swap('public._tell_next_move(uuid)', $a$not public.is_rks_tenant(s.tenant_id)$a$, $b$not public.feature_on(s.tenant_id, 'next_move')$b$);

-- what is already so today is not news, freight and NVOCC, whatever the switch says
insert into public.ff_told (ff_shipment_id, what)
  select f.id, 'customer_paid' from public.ff_shipments f where public.kl_tenant(f.tenant_id) and f.booking_type = 'Import' and f.deleted_at is null and f.closed_at is null and public._rks_do_block_reason(f.id) = ''
  union all select f.id, 'line_paid' from public.ff_shipments f where public.kl_tenant(f.tenant_id) and f.booking_type = 'Import' and f.deleted_at is null and f.closed_at is null and public._line_paid_on(f.id) is not null
  union all select t.ff_shipment_id, 'do_released' from public.ff_lifecycle_ticks t join public.lifecycle_steps l on l.id = t.step_id and l.code = 'imp_do_release_cha' where public.kl_tenant(t.tenant_id) and t.unticked_at is null on conflict do nothing;
insert into public.kl_told (booking_id, what) select b.id, f.what from public.bookings b cross join lateral public._kl_next_facts(b.id) f where public.kl_tenant(b.tenant_id) and b.module = 'nvocc' and f.is_so on conflict do nothing;

insert into public._functions_before (migration, signature, body) values (3685, '(done)', 'select 1');
notify pgrst, 'reload schema';
