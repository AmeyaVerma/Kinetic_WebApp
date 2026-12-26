-- Undo 3843 (after undoing 3850 and 3844): no SOA from agents, and the old statement functions answer agents again. The record of the files that agents sent, and our answers, is lost; the files stay in storage.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop policy if exists "agent soa insert" on storage.objects;
drop policy if exists "agent soa admin insert" on storage.objects;
drop policy if exists "agent soa admin read" on storage.objects;
drop policy if exists "agent soa admin only" on storage.objects;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3843 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_agent_soas(), public.kl_agent_soa_send(uuid, date, text, text, text), public.kl_agent_soas_staff(text), public.kl_agent_soa_decide(uuid, boolean, text, text, text), public.kl_agent_soa_path_mine(text), public._kl_agent_file_need(text), public._kl_agent_soa_need();
drop table if exists public.kl_agent_soa_files;
delete from public._functions_before where migration = 3843;
notify pgrst, 'reload schema';
