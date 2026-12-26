-- A second run stops here and changes nothing; 3604_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3604 and signature = '(done)') then raise exception '3604 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3604 Kinetic: a BL no longer waits for a charge line on the booking (owner, 26 Dec 2026: the old rule goes).
-- booking_issue_problem refused a BL while "Costing later" was ticked or while the booking had no charge line with an amount. Only an Admin can type charge lines, no Kinetic booking has one,
-- and the money is already checked by the release rule (3521: the invoices made and paid, the agent's confirmation). Everything else it asks stays: unpaid invoices, VGM, advance filing,
-- hazardous, reefer and oversize details. The BL screen (kl_bl_checks) and the stop on issuing (guard_bl_issue_gates) both ask this function, so both follow.
-- Kinetic only; RKS and Fedrex get the same answers as before. Run once. Undo: 3604_undo.sql
do $x$
declare f constant text := 'public.booking_issue_problem(uuid,text)'; d text := pg_get_functiondef(f::regprocedure);
  a constant text := '    if b.costing_later then'; b constant text := '    if b.costing_later and not public.kl_tenant(b.tenant_id) then -- 3604';
  c constant text := '    if not exists (select 1 from public.booking_charges c where'; e constant text := '    if not public.kl_tenant(b.tenant_id) and not exists (select 1 from public.booking_charges c where';
begin
  if length(d) - length(replace(d, a, '')) <> length(a) or length(d) - length(replace(d, c, '')) <> length(c) then raise exception '3604: booking_issue_problem is not as expected'; end if;
  insert into public._functions_before (migration, signature, body) values (3604, f, d) on conflict do nothing;
  execute replace(replace(d, a, b), c, e);
end $x$;

insert into public._functions_before (migration, signature, body) values (3604, '(done)', 'select 1');
