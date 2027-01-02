-- 0500 (RKS 10 Dec spec, F3): one step count everywhere.
-- Total = the REQUIRED steps of the booking's lifecycle (Import or Export, from the Lifecycle steps master), steps marked Not applicable left out.
-- Optional steps are never in the total (the screens show "Step 0 of 24 (+3 optional)"). Done = required steps ticked and not skipped.
-- Before: the total also counted every optional step that had been ticked, and the done count included ticked optional steps.
create or replace function public.ff_recompute_lifecycle(p_ff uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare s public.ff_shipments%rowtype; v_total int; v_done int; v_last record; v_closed boolean; v_next text;
begin
  select * into s from public.ff_shipments where id = p_ff;
  if not found then return; end if;
  perform set_config('app.lifecycle_apply', '1', true);
  if s.booking_type is null then
    update public.ff_shipments set lc_stage = 'Not started', lc_done = 0, lc_total = 0, lc_closed = false, lc_next = null,
           lc_last_step = null, lc_last_date = null, lc_last_at = null, lc_last_by = null where id = p_ff;
  else
    select count(*) into v_total from public.ff_steps_raw(p_ff) st
     where not st.optional
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null and t.skipped);
    select count(*) into v_done from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped and not st.optional;
    select st.name, st.seq, st.is_closing, t.done_on, t.ticked_at, t.ticked_by_name into v_last
      from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id
     where t.ff_shipment_id = p_ff and t.unticked_at is null and not t.skipped order by st.seq desc limit 1;
    select exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and t.unticked_at is null and st.is_closing) into v_closed;
    select st.name into v_next from public.ff_steps_raw(p_ff) st
     where not st.optional
       and not exists (select 1 from public.ff_lifecycle_ticks t where t.ff_shipment_id = p_ff and t.step_id = st.id and t.unticked_at is null)
     order by st.seq limit 1;
    update public.ff_shipments set lc_stage = coalesce(v_last.name, 'Not started'), lc_done = v_done, lc_total = v_total, lc_closed = v_closed, lc_next = v_next,
           lc_last_step = v_last.name, lc_last_date = v_last.done_on, lc_last_at = v_last.ticked_at, lc_last_by = v_last.ticked_by_name
     where id = p_ff;
  end if;
  perform set_config('app.lifecycle_apply', '', true);
end $function$;
