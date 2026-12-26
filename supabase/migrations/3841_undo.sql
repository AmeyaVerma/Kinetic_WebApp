-- Undo 3841 (after undoing 3850 and 3844 to 3842, before 3840). Moves already sent, their files and the gate EIRs made from them stay.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop policy if exists "agent eir files insert" on storage.objects;
drop policy if exists "agent eir files staff read" on storage.objects;
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3841 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function if exists public.kl_agent_boxes(), public.kl_agent_moves(), public.kl_agent_doc_file(uuid), public.kl_agent_move_send(uuid, text, text, timestamptz, text, text, jsonb, text), public._kl_agent_file(jsonb, text, boolean), public.kl_agent_eir_folder_mine(text),
  public._kl_agent_box_note(uuid), public._kl_agent_box_rows(), public._kl_eir_new_files(uuid, jsonb);
delete from public._functions_before where migration = 3841;
notify pgrst, 'reload schema';
