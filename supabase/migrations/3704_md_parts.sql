-- A second run stops here and changes nothing; 3704_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3704 and signature = '(done)') then raise exception '3704 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3704 Which extra parts a person's MD view shows (E4: S7), beside memberships.simple_view. Empty = the parts everybody on that view gets (sales, waiting for your yes, rates, customers).
--   agents = agents and SOA; nvocc = what is going on in NVOCC; freight = what is going on in forwarding.
-- A choice of screens only, set by an Admin on Permissions like simple_view; it gives and takes no right.
alter table public.memberships add column if not exists md_parts text[] not null default '{}'
  constraint memberships_md_parts_known check (md_parts <@ array['agents', 'nvocc', 'freight']);
comment on column public.memberships.md_parts is 'Extra parts of this person''s MD view in this company: agents, nvocc, freight (SQL 3704). Screens only, never a right.';

insert into public._functions_before (migration, signature, body) values (3704, '(done)', 'select 1');
notify pgrst, 'reload schema';
