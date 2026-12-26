-- A second run stops here and changes nothing; 3756_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3756 and signature = '(done)') then raise exception '3756 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3756 (last check, 26 Dec): a remark about local charges (3602) does not hold a proforma back.
--   "Last time this customer paid less" is for the eye only, and the page asks no reason for it, but sending was refused until a reason was written (3314), so there was no way on.
--   Now only a rate under the agreed one without its own reason still asks for one. The page goes by the same words (src/lib/invoiceReason.ts). RKS and Kinetic.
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

select pg_temp.swaps(3756, 'public.rks_invoice_approval_send(uuid,text,text)',
  $a$where z ->> 'topic' <> 'Zoho') then$a$, $b$where z ->> 'topic' <> 'Zoho' and (z ->> 'topic' <> 'Local charges' or z ->> 'text' ~ 'No reason is written\.$')) then$b$);

insert into public._functions_before (migration, signature, body) values (3756, '(done)', 'select 1');
notify pgrst, 'reload schema';
