-- A second run stops here and changes nothing; 3752_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3752 and signature = '(done)') then raise exception '3752 has already been run. Nothing was changed.'; end if; end $once$;
-- 3752 (last check, 26 Dec): nobody writes a decision of somebody else into the approvals.
--   A signed-in person could insert a request that was already "Approved", with any name as the one who decided it, put a name on a waiting request, or change one that was decided. The BL
--   approvals screen (3740) then showed that BL as approved by an Admin who never saw it. The issue and the signature were still refused, they read their own table.
--   Now a request that is written directly is a waiting one without a decision, and a decision is made only on a waiting request, where guard_approval_decision puts the real name on it.
--   A BL is asked for approval only by kl_bl_send_for_approval, and what was asked is not changed after. All companies: it is a closed door, the pages and our own functions work as before.
--   Not security definer on purpose, as tg_kl_release_ask_fixed: our own functions run as the owner of the tables and are not held.
create or replace function public.tg_approval_not_forged() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    if new.status is distinct from 'Pending' or new.decided_by is not null or new.decided_at is not null or new.reject_reason is not null then
      raise exception 'A request starts as waiting. Who decides it, and when, is written when it is decided.' using errcode = 'insufficient_privilege'; end if;
    if new.entity_type = 'bl_draft_to_real' and public.kl_tenant(new.tenant_id) then raise exception 'A BL is sent for approval from the BL itself.' using errcode = 'insufficient_privilege'; end if;
    return new;
  end if;
  if new.status = old.status and (new.decided_by, new.decided_at, new.reject_reason) is not distinct from (old.decided_by, old.decided_at, old.reject_reason) then null;
  elsif old.status is distinct from 'Pending' then raise exception 'This request is decided already. Ask again if something has changed.' using errcode = 'insufficient_privilege';
  elsif new.status = 'Pending' then raise exception 'Only the decision itself can put a name on a request.' using errcode = 'insufficient_privilege'; end if;
  if 'bl_draft_to_real' in (old.entity_type, new.entity_type) and public.kl_tenant(old.tenant_id) and (new.payload, new.summary, new.entity_type, new.entity_id, new.booking_id, new.requested_by, new.requested_at)
       is distinct from (old.payload, old.summary, old.entity_type, old.entity_id, old.booking_id, old.requested_by, old.requested_at) then
    raise exception 'What was asked cannot be changed. Send the BL again.' using errcode = 'insufficient_privilege'; end if;
  return new;
end $$;
revoke all on function public.tg_approval_not_forged() from public, anon, authenticated;
drop trigger if exists a0_approval_not_forged on public.approvals;
create trigger a0_approval_not_forged before insert or update on public.approvals for each row execute function public.tg_approval_not_forged();

insert into public._functions_before (migration, signature, body) values (3752, '(done)', 'select 1');
notify pgrst, 'reload schema';
