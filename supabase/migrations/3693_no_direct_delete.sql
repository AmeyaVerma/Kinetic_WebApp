-- A second run stops here and changes nothing; 3693_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3693 and signature = '(done)') then raise exception '3693 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3693 (C8): run after the screens are live. A signed-in person can no longer delete these rows directly, only remove them with a reason (hide_record, 3692). Our own functions (booking reuse, slot
-- costs, removing a booking) run as the owner of the tables and keep working; Fedrex deletes as before (switch hide_records).
create or replace function public.no_direct_delete() returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if current_user in ('authenticated', 'anon') and public.feature_on(old.tenant_id, 'hide_records') then raise exception 'This is removed with a reason, not deleted. Reload the page and remove it there.' using errcode = 'restrict_violation'; end if;
  return old;
end $function$;
create or replace trigger zz_no_direct_delete before delete on public.ff_rate_lines for each row execute function public.no_direct_delete();
create or replace trigger zz_no_direct_delete before delete on public.ff_containers for each row execute function public.no_direct_delete();
create or replace trigger zz_no_direct_delete before delete on public.soa_agent_extras for each row execute function public.no_direct_delete();
create or replace trigger zz_no_direct_delete before delete on public.kl_slot_rates for each row execute function public.no_direct_delete();
create or replace trigger zz_no_direct_delete before delete on public.booking_charges for each row execute function public.no_direct_delete();
revoke all on function public.no_direct_delete() from public, anon;

insert into public._functions_before (migration, signature, body) values (3693, '(done)', 'select 1');
notify pgrst, 'reload schema';
