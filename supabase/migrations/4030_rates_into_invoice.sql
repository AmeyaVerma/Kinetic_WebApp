-- 4030 · RKS and Kinetic freight: "Start from approved rates" fills the invoice from the sell rate typed on the booking (28 Dec)
-- rks_approved_sell_lines read only the older rate list, which nobody fills any more, so the button found nothing. Now the sell rates per container come first.
-- Sell only. Who may call it, and the wait for the "Rates set" step, are as before: Admins of the company, nobody else at RKS and Kinetic. Undo: 4030_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4030 and signature = '(done)') then raise exception '4030 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
insert into public._functions_before (migration, signature, body) values (4030, 'public.rks_approved_sell_lines(uuid)', pg_get_functiondef('public.rks_approved_sell_lines(uuid)'::regprocedure));
CREATE OR REPLACE FUNCTION public.rks_approved_sell_lines(p_ff uuid)
 RETURNS TABLE(item_name text, sac_hsn text, quantity numeric, unit text, currency text, sell_rate numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) then return; end if;
  if not (public.is_company_admin(v_t) or public.holds_staff(auth.uid(), v_t, 'acc.invoice.create.use')) then
    raise exception 'Not allowed.' using errcode = 'insufficient_privilege';
  end if;
  -- 1630: on RKS, sell rates are for Admins only
  if public.ff_rules_tenant(v_t) and not public.is_company_admin(v_t) then
    raise exception 'Sell rates are for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  -- 1018: only a booking whose list still has the "Rates set" step waits for it
  if exists (select 1 from public.ff_steps_raw(p_ff) x where x.code in ('imp_rates_set', 'exp_rates_set'))
     and not exists (select 1 from public.ff_lifecycle_ticks k join public.lifecycle_steps st on st.id = k.step_id
                      where k.ff_shipment_id = p_ff and k.unticked_at is null and st.code in ('imp_rates_set', 'exp_rates_set')) then
    raise exception 'The rates on this booking are not approved yet.' using errcode = 'restrict_violation';
  end if;
  -- 4030: the sell rate per container typed on the booking (ff_agent_rates), one line per container type, quantity = the boxes of that type; the older rate list only when there is none
  return query
    select 'OCEAN FREIGHT'::text, '996521'::text, coalesce(nullif(b.n, 0), nullif(r.saved_qty, 0), 1)::numeric, r.container_type::text, r.currency::text, r.sell_rate::numeric
      from public.ff_agent_rates r left join public.rks_booking_box_types(p_ff) b on b.size_type = r.container_type
     where r.ff_shipment_id = p_ff and r.tenant_id = v_t and coalesce(r.sell_rate, 0) > 0 and public.ff_rules_tenant(v_t) order by r.container_type;
  if found then return; end if; -- never both lists: the same freight would stand twice on the invoice
  return query select l.item_name, l.sac_hsn, l.quantity, l.unit, l.currency, l.sell_rate
                 from public.ff_rate_lines l where l.ff_shipment_id = p_ff and l.tenant_id = v_t order by l.created_at;
end $function$;
insert into public._functions_before (migration, signature, body) values (4030, '(done)', 'select 1');
notify pgrst, 'reload schema';
