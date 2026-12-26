-- A second run stops here and changes nothing; 3734_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3734 and signature = '(done)') then raise exception '3734 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3734 (the owner, 26 Dec: "no we do not"): a cross trade gets no local invoice from us, so nothing asks for one.
--  1. The one release rule of the BL and the DO: no 'local' row on a cross trade. The payment step, the booking top, What is left, the next move, My work, the weekly check,
--     the morning summary, the DO desk, the BL maker and the portal read this rule. Freight stays as it is by its terms, and an invoice that was made anyway still has to be paid.
--  2. Bookings to invoice, what is still to come in, and the profit of Finance follow the same mark.
--  3. A cross trade whose freight the agent collects has nothing to invoice here: closing by itself no longer waits for an invoice.
--  4. The mark goes with the ports: a cross trade cannot get a port in India. The person is told instead of a wrong mark staying in silence.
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

select pg_temp.swaps(3734, 'public._kl_release_rows(uuid)',
  'x.direction = ''Import'' imp,', 'x.direction = ''Import'' imp, coalesce(x.cross_trade, false) cross_trade,',
  $a$'The local invoice is not made yet. It has to be made and paid.' end, null, '{}' from b$a$, $b$'The local invoice is not made yet. It has to be made and paid.' end, null, '{}' from b where not b.cross_trade$b$);
select pg_temp.swaps(3734, 'public._kl_unbilled(uuid)',
  'select x.id, x.direction, coalesce(case', 'select x.id, x.direction, coalesce(x.cross_trade, false) cross_trade, coalesce(case',
  $a$when b.ours and not coalesce(i.fr, false) and not coalesce(i.lo, false) then 'both'$a$, $b$when b.ours and not coalesce(i.fr, false) and not coalesce(i.lo, false) and not b.cross_trade then 'both'$b$,
  '(b.ours and not coalesce(i.fr, false) or not coalesce(i.lo, false))', '(b.ours and not coalesce(i.fr, false) or not coalesce(i.lo, false) and not b.cross_trade)');
select pg_temp.swaps(3734, 'public._kl_nv_funds(uuid)',
  'public._kl_nv_day(x) dd', 'public._kl_nv_day(x) dd, coalesce(x.cross_trade, false) cross_trade',
  'case when not coalesce(i.lo, false) then coalesce(s.lo, 0) else 0 end', 'case when not coalesce(i.lo, false) and not b.cross_trade then coalesce(s.lo, 0) else 0 end');
select pg_temp.swaps(3734, 'public._kl_nv_profit_all(uuid,uuid)',
  'x.direction dir,', 'x.direction dir, coalesce(x.cross_trade, false) cross_trade,',
  $a$case when not x.old and not x.ilo and not (x.pol_out and x.pod_out) then 'Local invoice' end$a$, $b$case when not x.old and not x.ilo and not (x.pol_out and x.pod_out) and not x.cross_trade then 'Local invoice' end$b$);
select pg_temp.swaps(3734, 'public._kl_close_state(uuid)',
  $a$and i.doc_kind <> 'Credit Note') then waits := waits || 'no invoice was made on it'::text; end if;$a$,
  $b$and i.doc_kind <> 'Credit Note')
     and exists (select 1 from public._kl_release_rows(p_booking) r where r.key in ('terms', 'freight', 'local')) then waits := waits || 'no invoice was made on it'::text; end if;$b$);
select pg_temp.swaps(3734, 'public.bk_k6_rules()', $a$    -- Cross trade bookings (neither end in India) skip the India-end check
$a$, $b$    if coalesce(new.cross_trade, false) and (v_o or v_d) and public.kl_tenant(new.tenant_id) then
      raise exception 'This booking is a cross trade, and % is in India. A cross trade has both ports outside India and no local invoice from us. For an export or import, make a new booking of that type.', case when v_o then 'the port of loading' else 'the port of destination' end using errcode = 'restrict_violation'; end if;
    -- Cross trade bookings (neither end in India) skip the India-end check
$b$);

insert into public._functions_before (migration, signature, body) values (3734, '(done)', 'select 1');
notify pgrst, 'reload schema';
