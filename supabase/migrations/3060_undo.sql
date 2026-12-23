-- Undo 3060: the check finds nothing, so sending and approving work as before.
create or replace function public.invoice_check(p_invoice uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$ select '{"faults":[],"ok":[],"skipped":[]}'::jsonb $$;
