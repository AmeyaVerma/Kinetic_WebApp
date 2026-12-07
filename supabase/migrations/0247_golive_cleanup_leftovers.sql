-- 0247 (RKS go-live). 0244 in remove-all mode missed the RKS approvals with no booking and the notifications whose link
-- holds an id (its keep-NITCO filters compared against an empty value). All are test records (28 Nov - 7 Dec 2026).
-- Same method: archive to test_archive, then delete. Applied on Ameya's yes ("delete all data"), 7 Dec 2026.
do $$
declare v_rks uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_a bigint; v_n bigint; v_r bigint;
begin
  insert into test_archive.notification_reads select * from public.notification_reads x
   where to_jsonb(x)->>'notification_id' in (select id::text from public.notifications where tenant_id = v_rks);
  insert into test_archive.notifications select * from public.notifications where tenant_id = v_rks;
  insert into test_archive.approvals select * from public.approvals where tenant_id = v_rks;
  perform set_config('app.go_live_clear', '1', true);
  delete from public.notification_reads x where to_jsonb(x)->>'notification_id' in (select id::text from public.notifications where tenant_id = v_rks);
  get diagnostics v_r = row_count;
  delete from public.notifications where tenant_id = v_rks;
  get diagnostics v_n = row_count;
  delete from public.approvals where tenant_id = v_rks;
  get diagnostics v_a = row_count;
  perform set_config('app.go_live_clear', '', true);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_role, new_data)
    values (v_rks, 'golive_test_cleanup', null, 'DELETE', 'admin', jsonb_build_object('migration', '0247', 'archived_to', 'test_archive',
            'counts', jsonb_build_object('approvals', v_a, 'notifications', v_n, 'notification_reads', v_r)));
end $$;
