-- A second run stops here and changes nothing; 3762_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3762 and signature = '(done)') then raise exception '3762 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3762 (health check, 26 Dec): invoice money.
--  1. A dollar invoice could be saved with the exchange rate 1, so its dollars counted as rupees in every report (Kinetic NVOCC). The rate is asked for; 1 is refused. What is already saved
--     is not changed here.
--  2. The Sales register took every credit note off twice: from its tax invoice and again on its own row. The invoice row shows the invoice as it was raised; the balance still counts the note.
--  3. The receipts of an NVOCC invoice (amount, TDS, UTR) could be read by staff who may not see its amounts. The same rule as on invoices.
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % does not read as expected (part %, found % times). Nothing was changed.', p_mig, p_fn, (i + 1) / 2, n; end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

select pg_temp.swaps(3762, 'public.save_invoice(jsonb)',
$a$      if v_rate is null or v_rate <= 0 then raise exception 'A % invoice needs$a$, $a$      if v_rate is null or v_rate <= 0 or (v_cur = 'USD' and v_rate <= 1) then raise exception 'A % invoice needs$a$,
$a$    if ex <= 0 then raise exception 'Line %: type the exchange rate$a$, $a$    if ex <= 0 or (v_rks and lc = 'USD' and ex <= 1) then raise exception 'Line %: type the exchange rate$a$);

select pg_temp.swaps(3762, 'public.fin_staff_ar(text,date,date)',
$a$when erp.doc_kind = 'Tax Invoice' then erp.gt + public._note_adjust(erp.id) else erp.gt end as tot,$a$, $a$else erp.gt end as tot, case when erp.doc_kind = 'Tax Invoice' then public._note_adjust(erp.id) else 0 end as notes,$a$,
$a$greatest(round(e.tot - e.cash$a$, $a$greatest(round(e.tot + e.notes - e.cash$a$);

create or replace function public._kl_receipt_hidden(p_inv uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.invoices i where i.id = p_inv and i.booking_id is not null and public.kl_nvocc_booking(i.booking_id)) $$;
revoke all on function public._kl_receipt_hidden(uuid) from public, anon;
grant execute on function public._kl_receipt_hidden(uuid) to authenticated;
drop policy if exists "kl nvocc receipt amounts" on public.invoice_receipts;
create policy "kl nvocc receipt amounts" on public.invoice_receipts as restrictive for select to authenticated
  using ((select public.kl_sees_amounts()) or not public.kl_tenant(tenant_id) or not public._kl_receipt_hidden(invoice_id));

insert into public._functions_before (migration, signature, body) values (3762, '(done)', 'select 1');
notify pgrst, 'reload schema';
