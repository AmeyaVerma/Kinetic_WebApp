-- Undo 3842 (after undoing 3850, 3844 and 3843): no TDR. The record of what was sent to agents is lost; the files stay in storage.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop policy if exists "agent tdr read nvocc" on storage.objects;
drop function if exists public.kl_tdr_list(date), public.kl_tdr_send(uuid, jsonb, jsonb, text), public.kl_agent_tdrs(), public._kl_agent_docs(), public._kl_tdr_calls(uuid, date, jsonb), public._kl_tdr_stamp(jsonb, date), public._kl_tdr_rows(uuid, date, jsonb), public._kl_tdr_held(uuid),
  public._kl_box_text(uuid, uuid, text[]), public._kl_agent_gate_only(), public._kl_agent_tell_staff(text, text, text, boolean), public._kl_agent_need();
drop table if exists public.kl_tdr_docs;
drop table if exists public.kl_tdrs;
delete from public._functions_before where migration = 3842;
notify pgrst, 'reload schema';
