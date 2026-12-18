-- 0944: when a work item is marked Done or Cancelled, its "New work", "Due soon" and "Overdue" notices for the assignee
-- are marked read, so the bell stops saying "1 need you" (bug 32 from the Rohit and Seema admin test).
-- A trigger on work_items, so work_set_status itself is not replaced. Read state only: no row is deleted.
-- Safe to run twice. Nothing on screen depends on it: the app also reloads the bell after Done.

create or replace function public.tg_work_closed_clears_notes() returns trigger
language plpgsql security definer set search_path to 'public' as $fn$
declare v_ref text;
begin
  if new.status in ('Done', 'Cancelled') and old.status is distinct from new.status then
    select ref into v_ref from public.ff_shipments where id = new.ff_shipment_id;
    update public.notifications n
       set read_at = now()
     where n.user_id = new.assignee
       and n.tenant_id = new.tenant_id
       and n.read_at is null
       and n.type in ('work_assigned', 'work_due_soon', 'work_overdue')
       and n.title in ('New work: ' || new.what, 'Due soon: ' || new.what, 'Overdue: ' || new.what)
       and (v_ref is null or coalesce(n.body, '') like v_ref || '%');
  end if;
  return new;
end $fn$;
revoke all on function public.tg_work_closed_clears_notes() from public, anon, authenticated;

drop trigger if exists zz_work_closed_clears_notes on public.work_items;
create trigger zz_work_closed_clears_notes after update of status on public.work_items
  for each row execute function public.tg_work_closed_clears_notes();
