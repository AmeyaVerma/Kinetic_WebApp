-- Undo 3720. Run it after 3721_undo.sql. Signing is the PIN again. What was signed stays: the columns, the files and the wall in front of them are kept, and no session can read them.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zz_kl_bl_signoff_issued on public.bls;
drop function if exists public.kl_bl_signatures(uuid), public.kl_bl_signed_take(uuid, boolean), public._kl_bl_may_see(), public._kl_bl_sign_keep(uuid, uuid, uuid, jsonb), public.kl_bl_sign_check(uuid, uuid), public.kl_bl_sign_start(uuid),
  public.tg_kl_bl_signoff_issued(), public._kl_bl_sign_facts(uuid);
do $u$ declare r record; begin -- the stamp as it was: a BL that is approved and not issued yet is approved again
  for r in select body from public._functions_before where migration = 3720 and signature <> '(done)' loop execute r.body; end loop; end $u$;
delete from public.kl_settings where key = 'bl_auto_sign';
delete from public._functions_before where migration = 3720;
notify pgrst, 'reload schema';
