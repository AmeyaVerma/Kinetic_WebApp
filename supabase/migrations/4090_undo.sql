-- Undo of 4090 (kr/167). The timeline goes; what was typed on it is kept in _data_before_4090_undo_timeline.
set local lock_timeout = '5s';
do $$ begin if not exists (select 1 from public._functions_before where migration = 4090) then raise exception '4090 has not been run'; end if; end $$;
drop trigger zzz_timeline on public.ff_shipments; drop trigger zzz_timeline on public.bookings;
drop function public.timeline_changes(uuid, uuid), public.booking_timeline(uuid, uuid), public.timeline_reason(uuid, text), public.timeline_add(uuid, uuid, text, date, text), public.timeline_remove(uuid);
drop function public._tl_ff(), public._tl_nv(), public._tl_record(jsonb, jsonb, boolean, timestamptz, uuid, boolean), public._tl_state(jsonb, boolean), public._tl_entries(uuid), public._tl_gate(uuid, uuid, boolean);
drop table if exists public._data_before_4090_undo_timeline;
create table public._data_before_4090_undo_timeline as select * from public.booking_timeline;
revoke all on public._data_before_4090_undo_timeline from public, anon, authenticated;
alter table public._data_before_4090_undo_timeline enable row level security;
drop table public.booking_timeline;
delete from public._functions_before where migration = 4090;
notify pgrst, 'reload schema';
