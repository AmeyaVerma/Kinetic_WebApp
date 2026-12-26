set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3602 loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3602;
drop function if exists public._lc_check_texts(uuid), public.lc_reason_set(uuid, text), public.lc_check_lines(uuid, uuid, uuid, uuid, jsonb), public._lc_check(uuid, uuid, uuid, uuid, uuid, jsonb),
  public.lc_for_invoice(uuid, uuid, uuid, date, uuid, jsonb), public._lc_billed(uuid, uuid, uuid, uuid, uuid), public._lc_line_type(uuid, text, uuid), public._lc_boxes(uuid, uuid, uuid), public._lc_facts(uuid, uuid, uuid), public._lc_may_bill();
drop trigger if exists lc_rate_reasons_audit on public.lc_rate_reasons; -- the reasons given stay in the table
drop function if exists public.tg_lc_reason_audit();
