-- 0944 proof: run after 0944. Changes nothing (ROLLBACK at the end).
BEGIN;
-- 1. the trigger function exists and runs as its owner
select proname, prosecdef from pg_proc where proname = 'tg_work_closed_clears_notes';
-- 2. the trigger is on work_items
select tgname, tgrelid::regclass from pg_trigger where tgname = 'zz_work_closed_clears_notes';
-- 3. signed-in users cannot call the trigger function directly (expect false)
select has_function_privilege('authenticated', 'public.tg_work_closed_clears_notes()', 'execute') as authenticated_can_call;
-- 4. how many "need you" work notices are still unread for work that is already Done or Cancelled (after 0944 new closes leave 0;
--    old ones from before stay until read)
select count(*) as stale_unread_work_notices
  from public.notifications n
  join public.work_items w on w.assignee = n.user_id and w.tenant_id = n.tenant_id and n.title = 'New work: ' || w.what
 where n.type = 'work_assigned' and n.read_at is null and w.status in ('Done', 'Cancelled');
ROLLBACK;
