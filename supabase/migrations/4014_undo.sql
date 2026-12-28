-- Undo 4014: TDS papers are taken as before, without the check and without the format. The list of what was checked is kept when it holds something.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4014 and signature = '(done)') then raise exception '4014 is not there. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4014 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger ae_tds_letter_only on public.ff_doc_files; drop trigger ae_tds_letter_only on public.booking_documents; drop trigger ae_tds_letter_only on public.invoices;
drop function public.tds_letter_check(text, text, text, text, uuid, uuid, uuid, text, jsonb), public.tds_format(uuid, uuid, uuid, text), public.tg_tds_letter_only(), public._tds_letter_passed(uuid, text), public._tds_scan_on(uuid),
  public._tds_letter_marks(uuid, uuid, uuid, uuid, uuid), public._tds_letter_name(text), public._tds_letter_verdict(text, jsonb, jsonb), public._tds_fold(text), public._tds_letter_invoices(uuid, uuid, uuid, uuid, uuid);
drop policy "tds letter checks read" on public.tds_letter_checks;
do $t$ begin if not exists (select 1 from public.tds_letter_checks) then drop table public.tds_letter_checks; end if; end $t$;
delete from public._functions_before where migration = 4014;
notify pgrst, 'reload schema';
