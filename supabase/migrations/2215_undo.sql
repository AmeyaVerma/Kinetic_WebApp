-- Undo 2215: steps back to their old names, order and on/off; the old next-step rule; the old earlier-date check.
begin;
update public.lifecycle_steps st set name = b.name, seq = b.seq, active = b.active
  from public.lifecycle_steps_bak_2215 b where b.id = st.id;
update public.lifecycle_steps set phase = null where phase is not null;

create or replace function public.ff_recompute_lifecycle(p_ff uuid)
 returns void language plpgsql security definer set search_path to 'public'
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

do $$
declare d text;
begin
  d := pg_get_functiondef('public.tick_ff_step(uuid, uuid, date, text)'::regprocedure);
  d := replace(d, ' and x.phase is not distinct from st.phase', '');
  execute d;
end $$;

do $$
declare d text;
begin
  d := pg_get_functiondef('public.rks_close_blockers(uuid)'::regprocedure);
  d := replace(d, '  -- 2215: RKS exports close on payment (no empty return check)' || chr(10), '');
  d := replace(d, 'if not (s.booking_type = ''Export'' and public.is_rks_tenant(s.tenant_id)) and not v_step', 'if not v_step');
  execute d;
end $$;

drop function if exists public.ff_lc_next_step(uuid);
alter table public.lifecycle_steps drop column if exists phase;

select public.ff_recompute_lifecycle(s.id) from public.ff_shipments s
 where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.deleted_at is null;
commit;
-- public.lifecycle_steps_bak_2215 is left in place; drop it once the undo is no longer needed.
