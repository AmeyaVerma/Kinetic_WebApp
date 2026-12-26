-- A second run stops here and changes nothing; 3672_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3672 and signature = '(done)') then raise exception '3672 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3672 Credit and debit notes on a Kinetic NVOCC booking follow RKS (D10): no approval before issue, a reason is needed, and where an invoice is settled only by a credit note the House BL and the
-- DO wait for an Admin's yes (3311, 3521, in place since round one). A credit note is never more than what is left on the invoice. Switch: notes_like_rks. RKS and Kinetic freight as before; Fedrex still asks.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[i], 80); end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swap(3672, 'public.create_tax_invoice(uuid)', $a$if not public.ff_rks_invoice(inv.tenant_id, inv.booking_id) -- 0839: no note approval on RKS$a$, $b$if not (public.ff_rks_invoice(inv.tenant_id, inv.booking_id) or public._kl_feature(inv.tenant_id, 'notes_like_rks')) -- 0839: no note approval on RKS; 3672: nor on Kinetic NVOCC$b$);
select pg_temp.swaps(3672, 'public.guard_note_issue()',
  $a$(public.ff_rules_tenant(new.tenant_id) and new.booking_id is null)) then return new;$a$, $b$(public.ff_rules_tenant(new.tenant_id) and new.booking_id is null) or public._kl_feature(new.tenant_id, 'notes_like_rks')) then return new;$b$,
  $a$or public.ff_rks_invoice(new.tenant_id, new.booking_id)) and new.note_approved_at is null$a$, $b$or public.ff_rks_invoice(new.tenant_id, new.booking_id) or public._kl_feature(new.tenant_id, 'notes_like_rks')) and new.note_approved_at is null$b$);

insert into public._functions_before (migration, signature, body) values (3672, '(done)', 'select 1');
notify pgrst, 'reload schema';
