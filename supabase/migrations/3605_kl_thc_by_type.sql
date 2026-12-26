-- A second run stops here and changes nothing; 3605_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3605 and signature = '(done)') then raise exception '3605 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3605 Kinetic: the check before a proforma is sent compares the terminal handling of ALL container types together with the booking.
-- The local charges (3602) put one line per container type on the invoice: 2 x 20GP and 1 x 40RF on a booking of 3. invoice_check compared each line alone with the 3 containers, so every
-- booking of mixed types got two false remarks. Lines of terminal handling with the same name are added up first; every other line is compared as before.
-- Kinetic only; RKS and Fedrex get the same answers as before. Run once. Undo: 3605_undo.sql
do $x$
declare f text; d text;
  a constant text := 'for r in select l.particulars, l.qty from public.invoice_lines l where l.invoice_id = i.id and l.particulars !~* c_fr';
  b constant text := $b$for r in select l.particulars, l.qty from ( -- 3605
              select x.invoice_id, x.particulars, x.uom, x.qty from public.invoice_lines x where x.invoice_id = i.id and not (public.kl_tenant(i.tenant_id) and array['TERMINAL', 'HANDLING'] <@ public._charge_words(x.particulars))
              union all select i.id, x.particulars, null, sum(x.qty) from public.invoice_lines x where x.invoice_id = i.id and public.kl_tenant(i.tenant_id) and array['TERMINAL', 'HANDLING'] <@ public._charge_words(x.particulars)
                and coalesce(x.uom, '') !~* 'KG|CBM|DAY|MT|SHIFT|HOUR' group by x.particulars) l where l.invoice_id = i.id and l.particulars !~* c_fr$b$;
begin
  select p.oid::regprocedure::text into strict f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'invoice_check';
  d := pg_get_functiondef(f::regprocedure);
  if length(d) - length(replace(d, a, '')) <> length(a) then raise exception '3605: invoice_check is not as expected'; end if;
  insert into public._functions_before (migration, signature, body) values (3605, f, d) on conflict do nothing;
  execute replace(d, a, b);
end $x$;

insert into public._functions_before (migration, signature, body) values (3605, '(done)', 'select 1');
