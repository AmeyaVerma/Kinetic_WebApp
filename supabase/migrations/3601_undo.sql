set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop function if exists public.lc_agreement_diffs(uuid, text, date), public.lc_customer(uuid), public.lc_editing_mark(uuid, text, uuid, boolean), public.lc_history(uuid, text, uuid), public.lc_save_many(jsonb), public.lc_save(jsonb),
  public.lc_ports_add_used(), public._lc_ports_used(uuid), public.lc_port_set(uuid, boolean), public.lc_ports_list(), public.lc_sheet(uuid, text, date, uuid), public._lc_stamp(uuid, uuid, text, uuid);
delete from public._functions_before where migration = 3601 and signature = '(done)';
