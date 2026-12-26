-- A second run stops here and changes nothing; 3603_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3603 and signature = '(done)') then raise exception '3603 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3603 Kinetic: what the packages of round 1 ask of each other. Runs after 3521 (release), 3500-3502 (BL), 3545 (ports where we are the agent), 3564 (closing), 3571 (free days).
--  * where the freight would be collected at a port of ours, WE collect it: our freight invoice is asked for, and no agent's confirmation
--  * closing: only the accounts of outside agents hold a booking open, at a cross trade both; no agent is missed at a port of ours
--  * surrendered BLs: at a port of ours Kinetic delivers, whatever is still saved as the agent; there is nobody to send the surrender to
--  * BL screen: only a pass or a request for the House BL shows there, not one for the DO alone; it also says when the containers do not add up to the booking's weight
--  * the approval of a BL also covers the free days by container type and who the delivery agent is, because both print on it
-- Kinetic only; RKS and Fedrex: nothing changes. Run once. Undo: 3603_undo.sql
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '3603: % is not as expected (% times, not 1) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (3603, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

-- krel: where the freight would be collected at a port of ours, WE collect it: our freight invoice is asked for, no agent's confirmation
select pg_temp.swap('public._kl_release_rows(uuid)', $a$= case when x.direction = 'Import' then 'Prepaid' else 'Collect' end agent$a$,
$b$= case when x.direction = 'Import' then 'Prepaid' else 'Collect' end
             and not public._kl_we_are_agent_on(x.tenant_id, case when x.direction = 'Import' then x.pol else x.pod end, coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date)) agent$b$);
select pg_temp.swap('public.kl_agent_collected(uuid,uuid,date,text,text,text)', $a$  if v_terms is distinct from (case when v_dir = 'Import' then 'Prepaid' else 'Collect' end) then$a$,
$b$  if v_terms is distinct from (case when v_dir = 'Import' then 'Prepaid' else 'Collect' end)
     or exists (select 1 from public.bookings x where x.id = p_booking and public._kl_we_are_agent_on(x.tenant_id, case when x.direction = 'Import' then x.pol else x.pod end, coalesce(x.booking_date, (x.created_at at time zone 'Asia/Kolkata')::date))) then$b$);
select pg_temp.swap('public.kl_release_state(uuid)', $a$coalesce(v_terms = case when b.direction = 'Import' then 'Prepaid' else 'Collect' end, false)$a$,
$b$coalesce(v_terms = case when b.direction = 'Import' then 'Prepaid' else 'Collect' end, false)
      and not public._kl_we_are_agent_on(b.tenant_id, case when b.direction = 'Import' then b.pol else b.pod end, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date))$b$);
-- kbox: the accounts that hold a booking open are those of the outside agents, at a cross trade both; one not settled comes first. None is missed at a port of ours
select pg_temp.swap('public._kl_close_state(uuid)', $a$  v_agent := coalesce(b.pod_agent_id, public.try_uuid(case when b.direction = 'Import' then b.origin_agent_id else b.destination_agent_id end));
  v_month := date_trunc('month', coalesce(b.booking_date, b.created_at::date))::date;$a$,
$b$  v_month := date_trunc('month', coalesce(b.booking_date, b.created_at::date))::date;
  select e.a into v_agent from (values (public.try_uuid(b.origin_agent_id), b.pol), (coalesce(b.pod_agent_id, public.try_uuid(b.destination_agent_id)), b.pod)) e(a, port)
   where e.a is not null and not public._kl_we_are_agent_on(b.tenant_id, e.port, coalesce(b.booking_date, b.created_at::date))
   order by exists (select 1 from public.kl_settlements s where s.agent_id = e.a and s.status = 'settled' and (s.month = v_month or exists (select 1 from public.kl_settlement_lines l where l.settlement_id = s.id and l.booking_id = p_booking and not l.removed))) limit 1;$b$);
select pg_temp.swap('public._kl_close_state(uuid)', $a$  if v_agent is null then waits$a$,
$b$  if exists (select 1 from (values ('Import', public.try_uuid(b.origin_agent_id), b.pol), ('Export', coalesce(b.pod_agent_id, public.try_uuid(b.destination_agent_id)), b.pod)) e(side, a, port)
              where e.a is null and (b.cross_trade or e.side = coalesce(b.direction, 'Export')) and not public._kl_we_are_agent_on(b.tenant_id, e.port, coalesce(b.booking_date, b.created_at::date))) then waits$b$);

-- surrendered BLs
select pg_temp.swap('public.kl_surrender_board()', $a$           b.consignee, b.pol, b.pod, b.vessel_name,$a$, $b$           b.consignee, b.pol, b.pod, public._kl_we_are_agent_on(b.tenant_id, b.pod, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date)) as ours, b.vessel_name,$b$);
select pg_temp.swap('public.kl_surrender_board()', $a$    pod_agent := r.agent_name;$a$, $b$    pod_agent := case when r.ours then 'Kinetic delivers' else r.agent_name end; -- 3603$b$);
select pg_temp.swap('public.kl_surrender_board()', $a$      when r.pod_agent_id is null and r.direction = 'Import' then case when do_no is not null then 'Done' else 'DO pending' end$a$,
$b$      when (r.ours or r.pod_agent_id is null) and r.direction = 'Import' then case when do_no is not null then 'Done' else 'DO pending' end
      when r.ours then 'Done'$b$);

-- the BL screen
select pg_temp.swap('public.kl_bl_checks(uuid)', $a$where o.booking_id = p_booking and o.tenant_id = b.tenant_id order by o.approved_at desc limit 1),$a$, $b$where o.booking_id = p_booking and o.tenant_id = b.tenant_id and coalesce(o.what, 'BL') = 'BL' order by o.approved_at desc limit 1),$b$);
select pg_temp.swap('public.kl_bl_checks(uuid)', $a$a.entity_type = 'do_release' and a.status = 'Pending' limit 1));$a$, $b$a.entity_type = 'do_release' and a.status = 'Pending' and coalesce(a.payload ->> 'what', 'BL') <> 'DO' limit 1));$b$);
select pg_temp.swap('public.kl_bl_checks(uuid)', $a$'mto', v_mto, 'booking', v_book,$a$, $b$'mto', v_mto, 'booking', v_book, 'weight', public.kl_weight_problem(p_booking),$b$);
select pg_temp.swap('public._kl_bl_stamp(uuid,text,jsonb)', $a$'z', b.free_days_dest,$a$, $b$'z', b.free_days_dest, 'z1', b.free_days, 'z2', public._kl_we_are_agent_on(b.tenant_id, b.pod, coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date)),$b$);

insert into public._functions_before (migration, signature, body) values (3603, '(done)', 'select 1');
