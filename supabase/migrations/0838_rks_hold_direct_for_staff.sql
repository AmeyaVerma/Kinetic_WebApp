-- 0838 (M5, Siddharth 184, follows 0837): the Hold window (rks_hold_booking) holds at once for RKS staff with Hold access,
-- keeps their hold-until date and note, and tells the team "is on hold" (not "Hold requested"). It returns 'held'.
-- Before this, 0837 already held the booking for them through request_booking_hold, but this function still said 'requested'
-- and dropped the date and note. Admin path unchanged; anyone without Hold access is refused by set_ff_flag as before.
create or replace function public.rks_hold_booking(p_id uuid, p_reason text, p_note text default null::text, p_until date default null::date)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare s public.ff_shipments%rowtype; v_me text; v_text text;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_until is not null and p_until < (now() at time zone 'Asia/Kolkata')::date then raise exception 'The hold-until date has passed.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_text := trim(p_reason) || coalesce(': ' || nullif(trim(p_note), ''), '') || coalesce(' (until ' || to_char(p_until, 'DD Mon YYYY') || ')', '');
  if public._admin_in(s.tenant_id) or (public.is_rks_tenant(s.tenant_id) and public.acc_gate('rb.hold.use', false)) then -- 0838
    perform public.set_ff_flag(p_id, 'hold', v_text);
    perform set_config('app.ff_flag', '1', true);
    update public.ff_shipments set hold_until = p_until, hold_note = nullif(trim(p_note), '') where id = p_id;
    perform set_config('app.ff_flag', '', true);
    perform public._t2_notify_hold(s.tenant_id, p_id, s.ref, s.ref || ' is on hold', coalesce(v_me, 'Staff') || ': ' || v_text);
    return 'held';
  end if;
  perform public.request_booking_hold(p_id, v_text);
  update public.approvals set payload = payload || jsonb_build_object('note', nullif(trim(p_note), ''), 'until', p_until, 'reasonOnly', trim(p_reason))
   where entity_type = 'booking_hold' and entity_id = p_id::text and status = 'Pending';
  perform public._t2_notify_hold(s.tenant_id, p_id, s.ref, 'Hold requested on ' || s.ref, coalesce(v_me, 'Staff') || ': ' || v_text);
  return 'requested';
end $function$;
