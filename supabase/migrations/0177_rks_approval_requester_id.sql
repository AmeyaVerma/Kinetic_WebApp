-- "Your request was decided" goes to the requester by user id, never by matching a name.
-- approvals.requested_by_user is set by the database from the signed-in person on insert (a value sent by the app is ignored).
alter table public.approvals add column if not exists requested_by_user uuid references auth.users (id) on delete set null;

create or replace function public.tg_approval_requester() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  new.requested_by_user := auth.uid();   -- null for system rows (no signed-in person): nobody is notified, never a guess by name
  return new;
end $fn$;
drop trigger if exists aa_approval_requester on public.approvals;
create trigger aa_approval_requester before insert on public.approvals for each row execute function public.tg_approval_requester();

create or replace function public.tg_notify_approval() returns trigger language plpgsql security definer set search_path to 'public' as $fn$
begin
  if not public.is_rks_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'INSERT' and new.status = 'Pending' then
    perform public.notify_admins(new.tenant_id, 'approval_waiting', 'Approval waiting', coalesce(new.summary, new.entity_type) || ' · asked by ' || coalesce(new.requested_by, 'someone'), '/approvals');
  elsif tg_op = 'UPDATE' and old.status = 'Pending' and new.status in ('Approved', 'Rejected') and new.requested_by_user is not null then
    perform public.notify_user(new.tenant_id, new.requested_by_user, 'request_decided', 'Your request was ' || lower(new.status),
      coalesce(new.summary, new.entity_type) || case when new.status = 'Rejected' and new.reject_reason is not null then ' · ' || new.reject_reason else '' end, '/approvals');
  end if;
  return new;
end $fn$;
