-- Undo 3040: stop learning and stop using what was learned. The tables stay (what was learned is kept, switched off).
select cron.unschedule('bl-learn-daily');
drop trigger if exists zz_bl_reads_learned on public.bl_auto_reads;
create or replace function public._bl_fill_learned(p_tenant uuid, p_slot text, p_read jsonb) returns jsonb language sql stable security definer set search_path to 'public' as $$ select p_read $$;
