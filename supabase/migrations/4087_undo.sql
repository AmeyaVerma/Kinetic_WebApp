-- Undo of 4087 (kr/162). Enquiries are for Admins only again. A loss with one of the two new reasons is kept in _data_before_4087_undo_reasons and becomes "customer dropped it", with the reason in its note.
set local lock_timeout = '5s';
do $$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4087) then raise exception '4087 has not been run'; end if;
  drop policy "enquiries staff read" on public.enquiries; drop policy "enquiries staff add" on public.enquiries; drop policy "enquiries staff change" on public.enquiries;
  for r in select * from public._functions_before where migration = 4087 and signature <> '(done)' loop execute r.body; end loop;
end $$;
drop function public.enquiries_open();
create table if not exists public._data_before_4087_undo_reasons as select id, loss_reason, loss_note from public.enquiries where loss_reason in ('transit_time', 'no_reply');
revoke all on public._data_before_4087_undo_reasons from public, anon, authenticated;
alter table public._data_before_4087_undo_reasons enable row level security;
update public.enquiries set loss_note = concat_ws('. ', case loss_reason when 'no_reply' then 'No reply from us in time' else 'Transit time' end, nullif(loss_note, '')), loss_reason = 'customer_dropped' where loss_reason in ('transit_time', 'no_reply');
alter table public.enquiries drop constraint enquiries_loss_reason_check;
alter table public.enquiries add constraint enquiries_loss_reason_check check (loss_reason in ('rate', 'no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed'));
delete from public._functions_before where migration = 4087;
notify pgrst, 'reload schema';
