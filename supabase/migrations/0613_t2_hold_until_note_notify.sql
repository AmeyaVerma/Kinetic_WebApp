-- T2 (33 Hold): a hold carries a reason (required), a note for the team and an optional "hold until" date, and the team is told.
-- An Admin holds at once; anyone else files the existing approval (booking_hold), and the approval carries the note and the date.
-- No delete and no cancel here. Safe to run twice.
alter table public.ff_shipments add column if not exists hold_until date, add column if not exists hold_note text;

create or replace function public._t2_notify_hold(p_tenant uuid, p_ff uuid, p_ref text, p_title text, p_body text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare u record;
begin
  for u in select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
            where m.tenant_id = p_tenant and m.role in ('admin', 'ops', 'documentation') and coalesce(p.status, 'Active') = 'Active' and m.user_id <> auth.uid() loop
    insert into public.notifications (tenant_id, user_id, type, title, body, link) values (p_tenant, u.user_id, 'booking_hold', p_title, p_body, '/freight/' || p_ff);
  end loop;
end $$;
revoke all on function public._t2_notify_hold(uuid, uuid, text, text, text) from public, anon, authenticated;

-- returns 'held' (Admin) or 'requested' (everyone else)
create or replace function public.rks_hold_booking(p_id uuid, p_reason text, p_note text default null, p_until date default null)
returns text language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_me text; v_text text;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'A reason is required.' using errcode = 'restrict_violation'; end if;
  if p_until is not null and p_until < (now() at time zone 'Asia/Kolkata')::date then raise exception 'The hold-until date has passed.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = p_id and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_text := trim(p_reason) || coalesce(': ' || nullif(trim(p_note), ''), '') || coalesce(' (until ' || to_char(p_until, 'DD Mon YYYY') || ')', '');
  if public._admin_in(s.tenant_id) then
    perform public.set_ff_flag(p_id, 'hold', v_text);
    perform set_config('app.ff_flag', '1', true);
    update public.ff_shipments set hold_until = p_until, hold_note = nullif(trim(p_note), '') where id = p_id;
    perform set_config('app.ff_flag', '', true);
    perform public._t2_notify_hold(s.tenant_id, p_id, s.ref, s.ref || ' is on hold', coalesce(v_me, 'Admin') || ': ' || v_text);
    return 'held';
  end if;
  perform public.request_booking_hold(p_id, v_text);
  update public.approvals set payload = payload || jsonb_build_object('note', nullif(trim(p_note), ''), 'until', p_until, 'reasonOnly', trim(p_reason))
   where entity_type = 'booking_hold' and entity_id = p_id::text and status = 'Pending';
  perform public._t2_notify_hold(s.tenant_id, p_id, s.ref, 'Hold requested on ' || s.ref, coalesce(v_me, 'Staff') || ': ' || v_text);
  return 'requested';
end $$;
revoke all on function public.rks_hold_booking(uuid, text, text, date) from public, anon;
grant execute on function public.rks_hold_booking(uuid, text, text, date) to authenticated;
