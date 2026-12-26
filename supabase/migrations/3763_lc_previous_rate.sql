-- A second run stops here and changes nothing; 3763_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3763 and signature = '(done)') then raise exception '3763 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3763 A temporary customer rate that ends goes back to the customer's rate of before (Siddharth, 27 Dec: "there are no standard rates"). RKS and Kinetic.
-- Before: the newest row won even after its last day, so the customer's rate of before never came back and only the port's own rate, if any, was left.
-- Now a row past its last day is passed over by the one rate finder, by the list of customers with own rates, and by the comparison when a sheet is saved.
-- A rate that an Admin ended ("removed") stays ended. No row is changed: older bookings keep the rate of their own date.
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

select pg_temp.swaps(3763, '_lc_resolve(uuid,uuid,uuid,text,uuid,date)',
  $a$r.valid_from <= p_date and (r.party_id is null or r.party_id = p_party)$a$, $b$r.valid_from <= p_date and (r.valid_to is null or r.valid_to >= p_date) and (r.party_id is null or r.party_id = p_party)$b$);
select pg_temp.swaps(3763, 'lc_sheet(uuid,text,date,uuid)',
  $a$and a.party_id is not null and a.replaced_at is null$a$, $b$and a.party_id is not null and a.replaced_at is null and (a.valid_to is null or a.valid_to >= v_day)$b$);
select pg_temp.swaps(3763, 'lc_save(jsonb)',
  $a$x.replaced_at is null and x.valid_from <= v_from$a$, $b$x.replaced_at is null and x.valid_from <= v_from and (x.valid_to is null or x.valid_to >= v_from)$b$);
insert into public._functions_before (migration, signature, body) values (3763, '(done)', 'select 1');
