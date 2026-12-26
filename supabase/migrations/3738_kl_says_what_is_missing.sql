-- A second run stops here and changes nothing; 3738_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3738 and signature = '(done)') then raise exception '3738 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3738 Kinetic says what is really missing (test of the join, 26 Dec). RKS and Fedrex keep every answer: each change asks for Kinetic first.
--   1. A proforma that is paid in full is no longer called "not fully paid" when a booking cannot close: the Tax Invoice is what is missing, and it says so. Freight and NVOCC.
--   2. The check of a proforma compares the ocean freight with the sell rate on an NVOCC booking too, or says that none is entered. It was silent.
--   3. The release type of a freight import can be set. Kinetic's import steps have no step for the release BL, so every press was refused.
--   4. The same UTR a second time on the same invoice asks for a reason. One transfer may still pay several invoices without a word.
--   5. Ticking the step Close shipment closes a Kinetic freight booking. It only marked the lifecycle, so the booking went on asking for work and stood on the list to close.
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

-- 1. what a booking waits for before closing
create or replace function public._kl_paid_proforma(p_invoice uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce(bool_or(i.doc_kind = 'Proforma' and coalesce(i.grand_total, i.total_inr, 0) > 0 and public._invoice_balance(i.id) <= 0), false) from public.invoices i where i.id = p_invoice and public.kl_tenant(i.tenant_id)
$function$;
revoke all on function public._kl_paid_proforma(uuid) from public, anon, authenticated;
select pg_temp.swaps(3738, 'public._kl_close_state(uuid)',
  $o$and (i.doc_kind = 'Proforma' or coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0);
  if v is not null then blockers := blockers || ('these invoices are not fully paid: ' || v); end if;$o$,
  $n$and (i.doc_kind = 'Proforma' or coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0) and not public._kl_paid_proforma(i.id);
  if v is not null then blockers := blockers || ('these invoices are not fully paid: ' || v); end if;
  -- 3738: the money is in, only the Tax Invoice is not made
  select string_agg(coalesce(i.erp_ref, i.invoice_no, 'a proforma'), ', ' order by i.created_at) into v from public.invoices i
   where i.booking_id = p_booking and i.type = 'AR' and i.deleted_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.made_in_erp and i.doc_kind = 'Proforma' and public._kl_paid_proforma(i.id);
  if v is not null then blockers := blockers || ('the Tax Invoice is still to be made, the proforma is paid: ' || v); end if;$n$);
select pg_temp.swaps(3738, 'public.rks_close_blockers(uuid)',
  $o$  if v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;$o$,
  $n$  if v_unpaid is not null and public.kl_tenant(s.tenant_id) and not exists (select 1 from public.invoices i where i.ff_shipment_id = p_ff and i.deleted_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and (i.doc_kind in ('Tax Invoice', 'Debit Note') and (coalesce(i.status, '') = 'Draft' or public._invoice_balance(i.id) > 0)
            or i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Proforma' and not public._kl_paid_proforma(i.id))) then -- 3738: all of them are proformas paid in full
    v := v || ('the Tax Invoice is still to be made, the proforma is paid: ' || v_unpaid);
  elsif v_unpaid is not null then v := v || ('these invoices are not fully paid: ' || v_unpaid); end if;$n$);

-- 2. the sell rate of an NVOCC booking. It is typed for the whole booking or per container, so either the rate or the amount of the line may be it
select pg_temp.swaps(3738, 'public.invoice_check(uuid)',
  $o$  /* 5. exchange rate:$o$,
  $n$  if i.ff_shipment_id is null and i.booking_id is not null and public.kl_tenant(i.tenant_id) and exists (select 1 from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr) then -- 3738
    v_sell := public.is_admin() or public.holds_staff(auth.uid(), i.tenant_id, 'rb.invoicing.freight_sell.view');
    select string_agg(distinct coalesce(a.currency, 'USD') || ' ' || trim(to_char(a.amount, 'FM999,999,990.##'), '.'), ' or ') into v_list from public.booking_charges a where a.booking_id = i.booking_id and a.type = 'sell' and a.amount > 0 and a.charge_name ~* c_fr;
    if v_list is null then v_no := v_no || 'Sell rate: none entered on the booking'::text;
    else
      v_k := jsonb_array_length(v_f);
      for r in select coalesce(l.currency, 'INR') cur, l.rate from public.invoice_lines l where l.invoice_id = i.id and l.particulars ~* c_fr
                and not exists (select 1 from public.booking_charges a where a.booking_id = i.booking_id and a.type = 'sell' and a.amount > 0 and a.charge_name ~* c_fr and coalesce(a.currency, 'USD') = coalesce(l.currency, 'INR')
                                 and (abs(a.amount - l.rate) < 0.01 or abs(a.amount - l.rate * coalesce(l.qty, 1)) < 0.01)) loop
        v_f := v_f || jsonb_build_object('level', 'fix', 'topic', 'Sell rate', 'text', case when v_sell then format('Ocean freight is %s %s; the sell rate on the booking is %s.', r.cur, trim(to_char(r.rate, 'FM999,999,990.##'), '.'), v_list) else 'The ocean freight rate is not the one set on the booking. Ask an Admin.' end); end loop;
      if jsonb_array_length(v_f) = v_k then v_ok := v_ok || 'Sell rate'::text; end if;
    end if;
  end if;

  /* 5. exchange rate:$n$);

-- 3. the release type
select pg_temp.swaps(3738, 'public.rks_bl_pending_set_type(uuid,text)',
  $o$  if not exists (select 1 from public.ff_steps_for(p_ff) x where x.code = v_code) then$o$,
  $n$  if not exists (select 1 from public.ff_steps_for(p_ff) x where x.code = v_code) and not (public.kl_tenant(s.tenant_id) and s.booking_type = 'Import' and coalesce(s.mode, '') like 'Sea%') then -- 3738: the list Release BL reads the type itself$n$);

-- 4. a UTR twice on one invoice
select pg_temp.swaps(3738, 'public.check_receipt()',
  $o$  if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then -- 3520: Kinetic too$o$,
  $n$  if tg_op = 'INSERT' and new.amount > 0 and public.kl_tenant(new.tenant_id) and public.feature_on(new.tenant_id, 'payment_checks') and new.mode <> 'Cash' and length(btrim(coalesce(new.reference, ''))) >= 4 -- 3738
     and exists (select 1 from public.invoice_receipts r where r.invoice_id = new.invoice_id and r.voided_at is null and upper(btrim(r.reference)) = upper(btrim(new.reference))) then
    v_ask := v_ask || format('A payment with the reference %s is on this invoice already. Say why it stands here twice. ', btrim(new.reference));
  end if;
  if new.amount > 0 and coalesce(nullif(i.currency, ''), 'INR') = 'INR' then -- 3520: Kinetic too$n$);

-- 5. the Close step and the booking say the same; taking the tick away opens the booking again
create or replace function public.tg_kl_close_ticked() returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare v_on boolean := new.unticked_at is null and not coalesce(new.skipped, false);
begin
  if tg_op = 'UPDATE' and (old.unticked_at is null and not coalesce(old.skipped, false)) = v_on then return null; end if;
  if not public.kl_tenant(new.tenant_id) or not exists (select 1 from public.lifecycle_steps l where l.id = new.step_id and l.is_closing) then return null; end if;
  perform set_config('app.booking_close', '1', true);
  if v_on then update public.ff_shipments set closed_at = now(), closed_by = new.ticked_by_name, reopen_until = null where id = new.ff_shipment_id and closed_at is null;
  elsif tg_op = 'UPDATE' then update public.ff_shipments set closed_at = null, closed_by = null, reopen_until = null where id = new.ff_shipment_id and closed_at is not null; end if;
  perform set_config('app.booking_close', '', true);
  return null;
end $function$;
revoke all on function public.tg_kl_close_ticked() from public, anon, authenticated;
drop trigger if exists zz_kl_close_ticked on public.ff_lifecycle_ticks;
create trigger zz_kl_close_ticked after insert or update on public.ff_lifecycle_ticks for each row execute function public.tg_kl_close_ticked();

insert into public._functions_before (migration, signature, body) values (3738, '(done)', 'select 1');
notify pgrst, 'reload schema';
