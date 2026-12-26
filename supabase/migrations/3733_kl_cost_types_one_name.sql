-- A second run stops here and changes nothing; 3733_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3733 and signature = '(done)') then raise exception '3733 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3733 (joining round two): the profit rule and the checks read the cost types of the vendor invoices by the names 3660 and 3661 gave them.
-- 1. A bill split over several bookings says what it is for in kl_port_invoices.cost_type. The profit rule looked for a column "kind", so a split haulage or slot bill
--    counted as port charges, and the same cost typed on the booking counted a second time.
-- 2. "No slot cost" (Buy, sell or freight terms missing; the weekly check) also sees a slot invoice, on the booking or split over several. One rule, _kl_slot_cost_in.
-- 3. "No port invoice" (the weekly check) sees a terminal invoice, which was called local before 3660.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap(3733, 'public._kl_nv_money(uuid,uuid)', $a$case when to_jsonb(p) ->> 'kind' is null then 'port' else public._kl_cost_part(to_jsonb(p) ->> 'kind') end p$a$, $b$case when p.cost_type in ('port', 'other') then p.cost_type else public._kl_cost_part(p.cost_type) end p$b$);

create function public._kl_slot_cost_in(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select exists (select 1 from public.kl_booking_slot_costs k where k.booking_id = p_booking and k.rate > 0)
      or exists (select 1 from public.booking_charges c where c.booking_id = p_booking and c.type = 'buy' and public._kl_cost_part(c.charge_name) = 'slot' and c.amount > 0)
      or exists (select 1 from public.sales_purchase_docs d where d.booking_id = p_booking and d.kind in ('slot', 'freight') and d.confirmed_at is not null and d.removed_at is null)
      or exists (select 1 from public.kl_port_invoice_lines l join public.kl_port_invoices i on i.id = l.port_invoice_id and i.removed_at is null and i.cost_type = 'slot' where l.booking_id = p_booking)
$function$;
revoke all on function public._kl_slot_cost_in(uuid) from public, anon, authenticated;
select pg_temp.swap(3733, 'public.rks_rates_missing()', $a$exists (select 1 from public.kl_booking_slot_costs k where k.booking_id = b.id and k.rate > 0) or exists (select 1 from public.booking_charges c where c.booking_id = b.id and c.type = 'buy' and public._kl_cost_part(c.charge_name) = 'slot' and c.amount > 0)
                   or exists (select 1 from public.sales_purchase_docs d where d.booking_id = b.id and d.tenant_id = v_t and d.kind in ('slot', 'freight') and d.confirmed_at is not null and d.removed_at is null) b$a$, $b$public._kl_slot_cost_in(b.id) b$b$);
select pg_temp.swap(3733, 'public._kl_chk_money(uuid,date)', $a$not exists (select 1 from public.kl_booking_slot_costs c where c.booking_id = s.id) and not exists (select 1 from public.booking_charges c where c.booking_id = s.id and c.type = 'buy')$a$, $b$not public._kl_slot_cost_in(s.id)$b$);
select pg_temp.swap(3733, 'public._kl_chk_money(uuid,date)', $a$i.removed_at is null where l.booking_id = s.id)$a$, $b$i.removed_at is null and i.cost_type in ('port', 'terminal') where l.booking_id = s.id)$b$);
select pg_temp.swap(3733, 'public._kl_chk_money(uuid,date)', $a$d.removed_at is null and d.kind = 'local')$a$, $b$d.removed_at is null and d.kind in ('local', 'terminal'))$b$);

insert into public._functions_before (migration, signature, body) values (3733, '(done)', 'select 1');
notify pgrst, 'reload schema';
