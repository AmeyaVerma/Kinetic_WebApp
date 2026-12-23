/* An NVOCC booking's status follows the dates the team enters (24 Dec). It read only the moves recorded on the Fleet page, of which there are none, so a booking whose boxes were all marked sailed still said "Empty out".
   A recorded move still comes first; without one, the box's latest entered date gives its place. NOT APPLIED until Siddharth says yes. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception 'swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;
create or replace function public._kl_box_place(p_booking uuid, p_container uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case max(case m.key when 'gate_in' then 1 when 'vessel_load' then 2 when 'vessel_sailed' then 2 when 'vessel_arrived' then 3 when 'discharge' then 3 when 'port_in' then 3 when 'port_out' then 4 when 'cfs_in' then 4 when 'cfs_out' then 4 when 'delivery' then 4 when 'empty_return' then 5 end)
         when 1 then 'full_in' when 2 then 'on_vessel' when 3 then 'discharged' when 4 then 'full_out' when 5 then 'empty_returned' end
    from public.container_activity_marks m join public.containers c on c.id = p_container where m.booking_id = p_booking and m.completed_at is not null and upper(btrim(m.container_no)) = upper(btrim(c.container_no)) $$;
revoke all on function public._kl_box_place(uuid, uuid) from public, anon, authenticated;
do $m$ begin
  perform pg_temp.swap('public.kl_booking_status(uuid)', $a$           (select e.to_status from public.container_events e
             where e.container_id = bc.container_id and e.booking_id = bc.booking_id and e.cancelled_at is null
             order by e.event_at desc, e.created_at desc limit 1) as st$a$, $a$           coalesce((select e.to_status from public.container_events e
             where e.container_id = bc.container_id and e.booking_id = bc.booking_id and e.cancelled_at is null
             order by e.event_at desc, e.created_at desc limit 1), public._kl_box_place(bc.booking_id, bc.container_id)) as st$a$);
  perform pg_temp.swap('public.kl_booking_status(uuid)', 'count(*) filter (where released_at is not null) back', $a$count(*) filter (where released_at is not null or st = 'empty_returned') back$a$);
end $m$;
