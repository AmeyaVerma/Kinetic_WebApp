-- T2 (33 Hold), Ameya's yes on 11 Dec 2026: when an Admin approves a staff hold request, the booking also gets the hold-until date and the note
-- that the request carried (0613 puts them in the approval's payload as 'until' and 'note'). Requests filed without them behave exactly as before.
-- Same checks as 0508. Safe to run twice.
create or replace function public.approve_booking_hold(p_approval uuid)
returns void language plpgsql security definer set search_path to 'public'
as $$
declare a public.approvals%rowtype; v_until date; v_note text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'booking_hold' and status = 'Pending';
  if not found then raise exception 'That request is not waiting.' using errcode = 'no_data_found'; end if;
  if not public._admin_in(a.tenant_id) then raise exception 'Only an Admin can approve a hold.' using errcode = 'insufficient_privilege'; end if;
  begin v_until := nullif(a.payload->>'until', '')::date; exception when others then v_until := null; end;
  v_note := nullif(trim(coalesce(a.payload->>'note', '')), '');
  perform set_config('app.ff_flag', '1', true);
  update public.ff_shipments set on_hold = true, hold_reason = coalesce(a.payload->>'reason', 'Hold'), hold_until = v_until, hold_note = v_note
   where id = a.entity_id::uuid and tenant_id = a.tenant_id and not on_hold;
  perform set_config('app.ff_flag', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce((select name from public.profiles where id = auth.uid()), 'Admin'), decided_at = now() where id = p_approval;
end $$;
revoke all on function public.approve_booking_hold(uuid) from public, anon;
grant execute on function public.approve_booking_hold(uuid) to authenticated;
