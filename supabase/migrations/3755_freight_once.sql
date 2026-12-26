-- A second run stops here and changes nothing; 3755_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3755 and signature = '(done)') then raise exception '3755 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3755 (last check, 26 Dec): the check before approval says it when a Local invoice bills ocean freight, and when the ocean freight of the booking is on another live
-- sales invoice already (at Kinetic: of the same customer, because there each customer has a freight invoice). Every company. As with everything this check finds at RKS and Kinetic, the proforma is sent all the same once a reason is written (3314); the page asks for it.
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

select pg_temp.swaps(3755, 'public.invoice_check(uuid)',
  $a$  /* 5. exchange rate:$a$, $b$  /* 4b. 3755: ocean freight on a local invoice, or billed a second time */
  if i.type = 'AR' and i.doc_kind in ('Proforma', 'Tax Invoice') and coalesce(i.ff_shipment_id, i.booking_id) is not null and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr) then
    if i.bill_type in ('local', 'additional_local') then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Invoice type', 'text', 'This is a local invoice, but it bills ocean freight. Take the line out, or choose Freight invoice.'); end if;
    select string_agg(coalesce(nullif(trim(x.invoice_no), ''), x.erp_ref), ', ' order by x.created_at) into v_list from public.invoices x
     where x.tenant_id = i.tenant_id and x.type = 'AR' and x.id <> i.id and x.doc_kind in ('Proforma', 'Tax Invoice') and x.deleted_at is null and x.cancelled_at is null and coalesce(x.status, '') not in ('Cancelled', 'Void') and not coalesce(x.is_test, false)
       and (x.ff_shipment_id = i.ff_shipment_id or x.booking_id = i.booking_id) and (not public.kl_tenant(i.tenant_id) or x.party_id = i.party_id) and exists (select 1 from public.invoice_lines l where l.invoice_id = x.id and l.particulars ~* c_fr);
    if v_list is not null then v_f := v_f || jsonb_build_object('level', 'check', 'topic', 'Ocean freight', 'text', format('Ocean freight of this booking is billed already on %s.', v_list)); end if;
  end if;

  /* 5. exchange rate:$b$);

insert into public._functions_before (migration, signature, body) values (3755, '(done)', 'select 1');
notify pgrst, 'reload schema';
