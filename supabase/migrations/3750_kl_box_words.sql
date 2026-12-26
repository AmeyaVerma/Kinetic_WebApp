-- A second run stops here and changes nothing; 3750_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3750 and signature = '(done)') then raise exception '3750 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3750 (last join, 26 Dec): when a Kinetic container cannot be used, the message says in plain words where it is. It gave the ERP's own mark, for example "is full_out".
--   Attach to an import, allocate to an export, record a move, empty move between ports, lease in and out, open a repair. The rules themselves are the same, only the words change.
--   RKS and Fedrex have no fleet of their own and never see these messages.
create or replace function public._kl_box_words(p_status text) returns text language sql immutable set search_path to 'public' as $$
  select case p_status when 'available' then 'free at a depot' when 'empty_out' then 'out empty with the shipper' when 'full_in' then 'full at the port, waiting for the ship' when 'on_vessel' then 'on board'
    when 'in_transshipment' then 'at the transhipment port' when 'discharged' then 'discharged at the port' when 'full_out' then 'with the consignee' when 'empty_returned' then 'back empty and waits for its survey'
    when 'damaged' then 'damaged or under repair' when 'off_hire' then 'off-hired' when 'total_loss' then 'a total loss or sold' when 'hold' then 'on hold' when 'leased_out' then 'leased out'
    else 'not in use yet, it has no first move' end $$;
create or replace function public._kl_move_words(p_event text) returns text language sql immutable set search_path to 'public' as $$
  select case p_event when 'on_hire' then 'joins the fleet' when 'gate_out_depot' then 'empty picked up' when 'cancel_pickup' then 'pickup cancelled' when 'gate_in_port' then 'gated in full at the port' when 'load' then 'loaded on the ship'
    when 'ts_discharge' then 'discharged at the transhipment port' when 'ts_load' then 'loaded on the connecting ship' when 'discharge' then 'discharged at the port' when 'gate_out_port' then 'delivered to the consignee'
    when 'gate_in_depot' then 'empty returned to the depot' when 'survey_sound' then 'survey: sound' when 'survey_damaged' then 'survey: damaged' when 'repair_passed' then 'repair passed' when 'lease_out' then 'leased out'
    when 'lease_return' then 'back from the lease' when 'off_hire' then 'off-hired' when 'total_loss' then 'total loss' when 'hold' then 'put on hold' when 'release_hold' then 'hold released'
    when 'repo_out' then 'empty move: sailed' when 'repo_in' then 'empty move: arrived' else 'this move' end $$;
revoke all on function public._kl_box_words(text), public._kl_move_words(text) from public, anon, authenticated;
grant execute on function public._kl_box_words(text), public._kl_move_words(text) to service_role;

-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swaps(3750, 'public.kl_attach_import_box(uuid,text)',
  $a$'% is %, expected on the water', c.container_no, coalesce(c.fleet_status, 'not set')$a$,
  $b$'% is %. Only a container that is on board can be attached to an import.', c.container_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'kl_box_problem'),
  $a$'%s is %s (%s), not available', c.container_no, coalesce(c.fleet_status, 'not set'), public.kl_fleet_group(c.fleet_status)$a$,
  $b$'%s is not available, it is %s', c.container_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'kl_empty_move_create'),
  $a$'Box % is not available (it is %)', c.container_no, coalesce(c.fleet_status, 'new')$a$, $b$'Box % is not available, it is %', c.container_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'kl_lease_add_box'),
  $a$'Box % is already in the fleet (%)', v_no, c.fleet_status$a$, $b$'Box % is already in the fleet, it is %', v_no, public._kl_box_words(c.fleet_status)$b$,
  $a$'Box % is not available (it is %)', v_no, coalesce(c.fleet_status, 'new')$a$, $b$'Box % is not available, it is %', v_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'kl_lease_remove_box'),
  $a$'Box % is % and cannot be off-hired; it must be back empty first', c.container_no, c.fleet_status$a$, $b$'Box % is %. It must be back empty before it is off-hired', c.container_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, (select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'kl_mnr_open'),
  $a$'% is not back at a depot (it is %). Record the empty return first.', c.container_no, coalesce(c.fleet_status, 'not on the fleet')$a$,
  $b$'% is not back at a depot, it is %. Record the empty return first.', c.container_no, public._kl_box_words(c.fleet_status)$b$);
select pg_temp.swaps(3750, 'public.kl_container_events_check()',
  $a$'% is not allowed while % is %', new.event, c.container_no, v_from$a$, $b$'% is %, so the move "%" cannot be recorded now.', c.container_no, public._kl_box_words(v_from), public._kl_move_words(new.event)$b$,
  $a$'Only Admin can record %', new.event$a$, $b$'Only an Admin can record the move "%".', public._kl_move_words(new.event)$b$,
  $a$'% needs a booking', new.event$a$, $b$'The move "%" needs a booking.', public._kl_move_words(new.event)$b$);

insert into public._functions_before (migration, signature, body) values (3750, '(done)', 'select 1');
notify pgrst, 'reload schema';
