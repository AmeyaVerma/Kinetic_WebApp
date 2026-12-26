-- Undo 3500. The approvals already given stay in kl_bl_signoffs; nothing is deleted.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists zy_kl_bl_sign_guard on public.bls;
drop trigger if exists aa_kl_bl_lock on public.bls;
drop trigger if exists aa_kl_bl_containers_lock on public.bl_containers;
drop trigger if exists kl_bl_sign_decided on public.approvals;
drop function if exists public.tg_kl_bl_sign_guard(), public.tg_kl_bl_lock(), public.tg_kl_bl_containers_lock(), public.tg_kl_bl_sign_decided(), public.kl_bl_send_for_approval(uuid, text),
  public._kl_bl_sob_problem(uuid, jsonb), public._kl_bl_sob(uuid, jsonb), public._kl_bl_stamp(uuid, text, jsonb), public._kl_bl_needs_sign(text);
update public.access_catalogue set retired = true where key like 'appr.type.bl\_draft\_to\_real.%';
delete from public._functions_before where migration = 3500 and signature = '(done)';
