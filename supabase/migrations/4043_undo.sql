-- Undo 4043: no debit note to an agent without a tax invoice. Refused while such a note exists, so nothing made is lost.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4043 and signature = '(done)') then raise exception '4043 is not there. Nothing was changed.'; end if;
  if exists (select 1 from public.agent_debit_notes) then raise exception 'Debit notes to agents exist. Nothing was changed: take the website back only, and keep the database.'; end if;
  for r in select body from public._functions_before where migration = 4043 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.agent_debit_note_cancel(uuid, text), public.agent_debit_note_make(jsonb), public.agent_debit_note_check(text, uuid, date);
drop trigger a_agent_note_line on public.soa_agent_extras;
drop trigger a_agent_note_line on public.kl_settlement_lines;
drop function public.tg_agent_note_line();
alter table public.soa_agent_extras drop column debit_note_id;
alter table public.kl_settlement_lines drop column debit_note_id;
drop table public.agent_debit_notes;
delete from public._functions_before where migration = 4043;
notify pgrst, 'reload schema';
