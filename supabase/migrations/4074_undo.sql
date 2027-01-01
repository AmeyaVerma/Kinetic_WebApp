-- Undo of 4074. The list of corrections is kept in public._data_before_4074; a BL that was opened again stays a draft until it is issued.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4074) then raise exception '4074 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4074 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop trigger ae_kl_sob_is_etd on public.bookings;
drop trigger kl_bl_correction_decided on public.approvals;
drop trigger kl_draft_confirmed on public.kl_portal_docs;
drop function public.tg_kl_sob_is_etd(), public.tg_kl_bl_correction_decided(), public.tg_kl_draft_confirmed(), public.kl_bl_final_state(uuid), public.kl_bl_undo(uuid, text, text, boolean), public.kl_bl_correct_ask(uuid, text, boolean), public._kl_bl_open_again(uuid), public._kl_bl_untick(uuid, text[]),
  public._kl_bl_move_problem(public.bls, boolean, text), public.kl_bl_fee_state(uuid, uuid), public._kl_bl_fee_left(uuid, uuid), public._kl_bl_fee_charged(uuid, uuid), public._is_bl_amend_line(text), public._kl_bl_final(uuid), public._kl_bl_complete(uuid), public._kl_bl_final_text(), public._kl_bl_twice(uuid, uuid, jsonb), public._kl_bl_boxes(uuid, jsonb);
create table if not exists public._data_before_4074 as select *, now() kept_at from public.kl_bl_corrections with no data; -- a second undo adds to what the first one kept
insert into public._data_before_4074 select *, now() from public.kl_bl_corrections;
alter table public._data_before_4074 enable row level security;
revoke all on public._data_before_4074 from public, anon, authenticated;
drop table public.kl_bl_corrections;
alter table public.kl_portal_docs drop column confirmed_at;
delete from public._functions_before where migration = 4074;
notify pgrst, 'reload schema';
