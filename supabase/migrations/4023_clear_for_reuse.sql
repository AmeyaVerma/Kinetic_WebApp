-- 4023 (Siddharth, 28 Dec 2026: "in addition to reuse, you can add an option for clear booking for reuse so users dont get confused"): an RKS booking can be emptied now and used again later.
-- It takes the same way as Reuse booking (_booking_reuse_apply): the same checks on what stops it, the same access tick, the old booking kept whole in Previous use. Only the new details are
-- left out, and the number goes on hold as "Number free to reuse". Kinetic numbers are never reused (3525), so not there. Undo: 4023_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4023) then raise exception '4023 has already been run. Nothing was changed.'; end if; end $g$;
do $x$ declare r text[]; d text; s text := 'public._booking_reuse_apply(uuid,jsonb,text,text,timestamptz,uuid,boolean)'; begin
  d := pg_get_functiondef(s::regprocedure);
  insert into public._functions_before (migration, signature, body) values (4023, s, d);
  foreach r slice 1 in array array[
    ['  if coalesce(p_new ->> ''mode'', '''') not in (''Sea FCL''', '  if coalesce(current_setting(''app.ff_clear'', true), '''') <> ''1'' then -- 4023: a booking being cleared has no new details to check
  if coalesce(p_new ->> ''mode'', '''') not in (''Sea FCL'''],
    ['  v_old_status := s.workflow_status;', '  end if; -- 4023
  v_old_status := s.workflow_status;']] loop
    if (length(d) - length(replace(d, r[1], ''))) / length(r[1]) <> 1 then raise exception '4023: % has changed near: %', s, left(r[1], 50); end if;
    d := replace(d, r[1], r[2]);
  end loop;
  execute d;
end $x$;

create function public.booking_clear_for_reuse(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = '' as $f$
declare s public.ff_shipments%rowtype; v_blockers text[]; v_me text;
begin
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(s.tenant_id) or public.kl_tenant(s.tenant_id) then raise exception 'Only an RKS booking can be cleared for reuse.' using errcode = 'restrict_violation'; end if;
  if not public.acc_gate('rb.reuse.use', false) then raise exception 'You do not have access to reuse a booking. Ask an Admin to tick "Reuse booking" for you.' using errcode = 'insufficient_privilege'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write why this booking is cleared.' using errcode = 'restrict_violation'; end if;
  v_blockers := public.booking_reuse_blockers(p_id);
  if coalesce(array_length(v_blockers, 1), 0) > 0 then raise exception 'This booking cannot be cleared. %', array_to_string(v_blockers, ' ') using errcode = 'restrict_violation'; end if;
  if s.customer_name is null and s.booking_party_id is null and s.hold_reason like 'Number free to reuse%' then raise exception 'This booking is already cleared.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  perform set_config('app.ff_clear', '1', true);
  perform public._booking_reuse_apply(p_id, '{}'::jsonb, 'Cleared for reuse: ' || btrim(p_reason), v_me, now(), null, true);
  perform set_config('app.ff_clear', '', true);
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set on_hold = true, hold_reason = 'Number free to reuse: ' || left(btrim(p_reason), 200) where id = p_id;
  perform set_config('app.ff_flag', '', true);
end $f$;
revoke all on function public.booking_clear_for_reuse(uuid, text) from public, anon;
grant execute on function public.booking_clear_for_reuse(uuid, text) to authenticated;
insert into public._functions_before (migration, signature, body) values (4023, '(done)', 'select 1');
notify pgrst, 'reload schema';
