-- Undo 1380. Stops the mirror, removes the sister-company proof read rule, removes the rows the merge copied and puts Kinetic's
-- aligned rows back as they were (from public._fx_merge_1380). Rates saved after 1380 stay in both companies (they are real entries).
-- The one-line "app.fx_mirror" check added to guard_fx_rate / fx_proof_stamp / fx_entered_by_stamp is harmless once the trigger is gone.
drop trigger if exists zz_fx_mirror_sister on public.fx_rates;
drop function if exists public.fx_mirror_sister();
drop policy if exists "fx proof files read sister company" on storage.objects;
do $$
begin
  if to_regclass('public._fx_merge_1380') is null then return; end if;
  perform set_config('app.fx_mirror', 'on', true);
  delete from public.fx_rates where id in (select row_id from public._fx_merge_1380 where kind = 'copied' and tbl = 'fx_rates');
  delete from public.fx_rate_changes where id in (select row_id from public._fx_merge_1380 where kind = 'copied' and tbl = 'fx_rate_changes');
  update public.fx_rates k set proof_path = b.proof_path, proof_name = b.proof_name, source = b.source, entered_by = b.entered_by,
         entered_by_user = b.entered_by_user, proof_uploaded_by = b.proof_uploaded_by, proof_uploaded_at = b.proof_uploaded_at, created_at = b.created_at
    from public._fx_merge_1380 m, jsonb_populate_record(null::public.fx_rates, m.before) b
   where m.kind = 'aligned' and m.row_id = k.id;
  drop table public._fx_merge_1380;
end $$;
drop function if exists public.fx_sister_tenant(uuid);
