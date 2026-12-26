-- A second run stops here and changes nothing; 3699_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3699 and signature = '(done)') then raise exception '3699 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3699 The booking switches of round two go on at Kinetic, last, when the database parts above are in. Each one can be set back to false by itself in kl_settings: the old screen and answer are back.
do $d$ declare v_n int; begin
  update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3699', updated_at = now() from public.tenants t
   where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key in ('booking_top', 'nv_booking_top', 'nv_glance', 'pass_to', 'next_move', 'alerts_by_job', 'booking_lists', 'sailing_dates', 'nv_history', 'hide_records', 'booking_small', 'hold_reasons', 'invoicing_tab_tick', 'done_motion');
  get diagnostics v_n = row_count;
  if v_n <> 14 then raise exception '3699: % switches found, not 14. Run 3620 first.', v_n; end if;
end $d$;

insert into public._functions_before (migration, signature, body) values (3699, '(done)', 'select 1');
notify pgrst, 'reload schema';
