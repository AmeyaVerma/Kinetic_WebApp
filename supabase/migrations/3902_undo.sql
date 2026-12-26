-- Undo 3902: masters as they were. The new tables go only while they are empty; depots and ports in the lists are switched off and kept.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
drop trigger if exists cfs_party_children on public.cfs_customers;
drop trigger if exists cfs_party_children on public.cfs_vendors;
drop trigger if exists cfs_party_children on public.cfs_parties;
drop function if exists public.cfs_party_children();
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3902 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
do $c$ declare x text; n bigint; begin
  if not exists (select 1 from public.cfs_invoices where branch_id is not null) then alter table public.cfs_invoices drop column if exists branch_id; end if;
  foreach x in array array['cfs_party_docs', 'cfs_party_contacts', 'cfs_party_branches'] loop
    if to_regclass('public.' || x) is null then continue; end if;
    execute format('drop trigger if exists cfs_party_child_guard on public.%I', x);
    execute format('select count(*) from public.%I', x) into n;
    if n = 0 and not (x = 'cfs_party_branches' and exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'cfs_invoices' and column_name = 'branch_id')) then execute format('drop table public.%I', x); end if;
  end loop;
  delete from public.cfs_lookups where kind = 'port' and name in ('NSFT', 'NSICT', 'NSIGT', 'GTI (APM Terminals)', 'BMCT (PSA)');
  if exists (select 1 from public.cfs_lookups where kind in ('depot', 'port')) then update public.cfs_lookups set active = false where kind in ('depot', 'port');
  else alter table public.cfs_lookups drop constraint if exists cfs_lookups_kind_check; alter table public.cfs_lookups add constraint cfs_lookups_kind_check check (kind in ('line', 'size', 'ctype', 'cargo', 'delivery', 'cha')); end if;
end $c$;
drop function if exists public.cfs_party_child_guard();
delete from public._functions_before where migration = 3902;
notify pgrst, 'reload schema';
