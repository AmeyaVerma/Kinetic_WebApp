-- Undo 3840 (after undoing 3850 and 3844 to 3841). Agent logins stay linked. The agents' part of the activity record and their raised login limits are lost.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_agent_request_to_staff on public.approvals;
drop trigger if exists agent_login_max on public.agents;
drop trigger if exists portal_login_room on public.portal_accounts;
drop policy if exists "agents read by function only" on public.booking_amendments;
drop policy if exists "agents read by function only" on public.booking_messages;
drop policy if exists "agents read by function only" on public.container_activities;
drop function if exists public.portal_staff_all_logins(); -- its columns change back
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3840 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.portal_staff_all_logins() from public, anon;
grant execute on function public.portal_staff_all_logins() to authenticated, service_role;
create trigger portal_login_room before insert or update of is_test, party_id, kind on public.portal_accounts for each row execute function public.tg_portal_login_room();
drop function if exists public.agent_staff_login_precheck(uuid, text, text, text), public.agent_staff_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean), public.agent_staff_logins(uuid), public.agent_staff_overview(uuid), public.agent_login_limit_raise(uuid),
  public.agent_staff_login_role(uuid, text), public.agent_staff_login_remove(uuid), public.agent_staff_login_reset_check(uuid), public.agent_staff_logins_close(uuid), public.tg_agent_request_to_staff(), public.tg_agent_login_max(),
  public._agent_role_ok(text), public._agent_login_room(uuid), public._agent_login_missing(uuid), public._agent_staff_can(uuid, uuid), public._portal_note_agent(uuid, uuid, uuid, text, text), public._kl_agent_move_name(text), public._kl_agent_box_state(text),
  public._kl_agent_free(uuid), public._kl_agent_port_in(text, text[]), public._kl_agent_ports(uuid), public._kl_agent_end(uuid), public._kl_agent_mine(), public._kl_agent_rows(uuid), public._kl_agent_no(), public.kl_agent_access(), public._kl_agent_writer(), public._kl_agent_now(), public._kl_agent_until(uuid), public._kl_agent_agreement(uuid), public._agent_portal_on(uuid);
delete from public.portal_activity where party_id is null;
drop index if exists public.portal_activity_agent;
alter table public.portal_activity drop constraint if exists portal_activity_one_owner;
alter table public.portal_activity alter column party_id set not null;
alter table public.portal_activity drop column if exists agent_id;
alter table public.agents drop column if exists portal_login_max;
delete from public.kl_settings where key = 'agent_portal';
delete from public._functions_before where migration = 3840;
notify pgrst, 'reload schema';
