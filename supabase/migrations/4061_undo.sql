-- Undo of 4061: the pop-up, card and list go. The uploaded ledger files stay in storage (nobody can open them until 4061 is run again); the list itself is copied to year_ledgers_kept.
set local lock_timeout = '5s';
drop policy if exists "year ledgers read" on storage.objects;
drop policy if exists "year ledgers insert" on storage.objects;
drop function if exists public.year_ledger_list(boolean);
drop function if exists public.year_ledger_one(uuid);
drop function if exists public.year_ledger_asked(uuid[], text);
drop function if exists public.year_ledger_save(uuid, text, text, jsonb, numeric, boolean, numeric, numeric, int);
drop function if exists public.year_ledger_close(uuid, text, boolean);
drop function if exists public.year_ledger_reopen(uuid);
drop function if exists public.year_ledger_file_ok(text, boolean);
drop function if exists public._year_ledger_check(uuid);
drop function if exists public._year_ledger_year(uuid);
drop function if exists public._year_ledger_customers(uuid, date, date);
drop function if exists public._year_ledger_today();
drop function if exists public._year_ledger_may(boolean);
do $k$ begin
  if to_regclass('public.year_ledgers') is not null and exists (select 1 from public.year_ledgers) then
    create table if not exists public.year_ledgers_kept (kept_at timestamptz default now(), row_ jsonb); alter table public.year_ledgers_kept enable row level security; revoke all on public.year_ledgers_kept from public, anon, authenticated;
    insert into public.year_ledgers_kept (row_) select to_jsonb(l) from public.year_ledgers l;
  end if; end $k$;
drop table if exists public.year_ledgers;
delete from public._functions_before where migration = 4061;
notify pgrst, 'reload schema';
