-- Undo of 4075. Put the website back first. The removed repairs stay readable in public._data_before_4075; the reasons on CROs above the booking are kept there too.
set local lock_timeout = '5s';
do $u$ declare r record; begin
  if not exists (select 1 from public._functions_before where migration = 4075) then raise exception '4075 has not been run. Nothing was changed.'; end if;
  drop function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer, text);
  for r in select body from public._functions_before where migration = 4075 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
revoke all on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer) from public, anon;
grant execute on function public.kl_issue_cro(uuid, text, integer, uuid, date, text, integer) to authenticated, service_role;
drop trigger guard_box_status_by_hand on public.containers;
drop function public.guard_box_status_by_hand(), public.kl_mnr_remove(uuid, text), public.kl_mnr_removed_list();
create table if not exists public._data_before_4075 (what text, id uuid, kept jsonb, kept_at timestamptz default now());
alter table public._data_before_4075 enable row level security;
revoke all on public._data_before_4075 from public, anon, authenticated;
insert into public._data_before_4075 (what, id, kept) select 'repair', id, to_jsonb(r) from public.kl_mnr_removed r union all select 'cro', id, jsonb_build_object('cro_no', cro_no, 'reason', over_reason) from public.cro_documents where over_reason is not null;
drop table public.kl_mnr_removed;
alter table public.cro_documents drop column over_reason;
delete from public._functions_before where migration = 4075;
notify pgrst, 'reload schema';
