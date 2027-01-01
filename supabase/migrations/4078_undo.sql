-- Undo of 4078. Put the website back first. Who took an SOA back and why stays readable in public._data_before_4078.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4078) then raise exception '4078 has not been run. Nothing was changed.'; end if;
  for r in select body from public._functions_before where migration = 4078 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
drop function public.my_draft_deletable(uuid), public._own_draft_no(uuid), public.kl_settlement_take_back(uuid, text);
create table if not exists public._data_before_4078 (id uuid, kept jsonb, kept_at timestamptz default now());
alter table public._data_before_4078 enable row level security;
revoke all on public._data_before_4078 from public, anon, authenticated;
insert into public._data_before_4078 (id, kept) select id, jsonb_build_object('ref', ref, 'at', taken_back_at, 'by', taken_back_by, 'reason', taken_back_reason) from public.kl_settlements where taken_back_at is not null;
alter table public.kl_settlements drop column taken_back_at, drop column taken_back_by, drop column taken_back_reason;
delete from public._functions_before where migration = 4078;
notify pgrst, 'reload schema';
