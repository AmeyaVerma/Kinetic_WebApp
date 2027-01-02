-- 4099 (kr/181, siddharth, 2 Jan 2027: "make sure the sell rate is the ocean freight in the invoice, not to be changed by anyone, it should be the same as the final sell always, keep it locked pls"). RKS and Kinetic.
-- 4052 holds a proforma to the sell when it is saved and sent. What was open: the Tax Invoice itself was not compared, and the sell could be changed after the invoice.
-- 1. A Tax Invoice is made only while its ocean freight is the booking's final sell.
-- 2. Once the Tax Invoice stands, that final sell cannot be changed by anyone. A sell that is not the invoice's (an old booking, a slip) can still be put right; a Tax Invoice credited in full locks nothing.
-- 3. A sell changed before that takes the waiting or approved proforma back: it is opened, saved and sent again.
-- The split of the final sell into ocean freight and incentive is not part of the lock: the customer's rate stays the same.
-- After 4098. Undo: 4099_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4099) then raise exception '4099 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4098) then raise exception 'Run 4098 first. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4099, '(done)', 'select 1');
create function pg_temp.swap(s text, a text, b text, n int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> n then raise exception '4099: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4099, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

-- the issued Tax Invoices of a booking and the ocean freight rates on them
create function public._sell_locks(p_ff uuid, p_booking uuid) returns table (currency text, rate numeric, invoice text) language sql stable security definer set search_path = '' as $f$
  select l.currency, l.rate, min(coalesce(i.erp_ref, i.invoice_no)) from public.invoices i join public.invoice_lines l on l.invoice_id = i.id and public._is_ocean_line(l.particulars)
   where (p_ff is not null and i.ff_shipment_id = p_ff or p_ff is null and i.booking_id = p_booking and i.ff_shipment_id is null) and i.doc_kind = 'Tax Invoice' and i.locked_at is not null
     and public._invoice_live_sale(i) and public._freight_sell_on(i.tenant_id) and l.rate > 0 and coalesce(public._cn_left(i.id, null), 1) > 0.5
   group by 1, 2 $f$;
create function public._sell_lock_no(p_ff uuid, p_booking uuid, p_cur text, p_rate numeric) returns text language sql stable security definer set search_path = '' as $f$
  select x.invoice from public._sell_locks(p_ff, p_booking) x where x.currency = coalesce(p_cur, 'USD') and x.rate = p_rate limit 1 $f$;
create function public._sell_lock_say(p_no text, p_cur text, p_rate numeric) returns text language sql immutable set search_path = '' as $f$
  select format('The final sell is locked at %s %s per container: Tax Invoice %s is issued with it, and the ocean freight on the invoice is always the final sell. It can change only after that Tax Invoice is credited in full.', coalesce(p_cur, 'USD'), trim(trailing '.' from to_char(p_rate, 'FM999,999,990.##')), p_no) $f$;
-- for the Rates card: which final sells are locked, and by which Tax Invoice
create function public.sell_lock(p_ff uuid default null, p_booking uuid default null) returns jsonb language plpgsql stable security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); begin
  if auth.uid() is null or not coalesce(public.is_company_admin(v_t), false) then return '[]'; end if;
  if not (exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = v_t) or p_ff is null and exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = v_t)) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'rate', x.rate, 'invoice', x.invoice) order by x.rate) from public._sell_locks(p_ff, p_booking) x), '[]');
end $f$;

-- freight bookings: the rate of a container type
create function public.tg_sell_locked_ff() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_no text; begin
  if coalesce(current_setting('app.sell_unlock', true), '') = '1' or coalesce(old.sell_rate, 0) = 0 then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' then
    if (new.sell_rate, new.currency, new.ff_shipment_id, new.container_type) is not distinct from (old.sell_rate, old.currency, old.ff_shipment_id, old.container_type) then return new; end if;
  elsif coalesce(current_setting('app.ff_flag', true), '') = '1' or not exists (select 1 from public.ff_shipments s where s.id = old.ff_shipment_id)
     or not exists (select 1 from public.rks_booking_box_types(old.ff_shipment_id) b where b.size_type = old.container_type and b.n > 0) then return old; -- a booking taken off, or a type it no longer has
  end if;
  v_no := public._sell_lock_no(old.ff_shipment_id, null, old.currency, old.sell_rate);
  if v_no is not null then raise exception '%', public._sell_lock_say(v_no, old.currency, old.sell_rate) using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $f$;
create trigger ab_sell_locked before update or delete on public.ff_agent_rates for each row execute function public.tg_sell_locked_ff();

-- Kinetic NVOCC: the ocean freight line, per container. After ab_charge_per_box, which works out the total.
create function public.tg_sell_locked_nv() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_no text; v_n int; v_was numeric; v_cur text; begin
  if coalesce(current_setting('app.sell_unlock', true), '') = '1' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'INSERT' then
    -- a second ocean freight beside the invoiced one would change the sell as well
    if new.type = 'sell' and public._is_ocean_line(new.charge_name) then
      select public._sell_lock_no(null, new.booking_id, c.currency, z.r), c.currency, z.r into v_no, v_cur, v_was from public.booking_charges c
        cross join lateral (select coalesce(c.per_box, round(c.amount / public._nv_box_count(c.booking_id), 2)) r) z
       where c.booking_id = new.booking_id and c.type = 'sell' and c.amount > 0 and public._is_ocean_line(c.charge_name) and public._sell_lock_no(null, new.booking_id, c.currency, z.r) is not null limit 1;
      if v_no is not null then raise exception '%', public._sell_lock_say(v_no, v_cur, v_was) using errcode = 'restrict_violation'; end if;
    end if;
    return new;
  end if;
  if old.type <> 'sell' or coalesce(old.amount, 0) = 0 or not public._is_ocean_line(old.charge_name) then return case when tg_op = 'DELETE' then old else new end; end if;
  v_n := public._nv_box_count(old.booking_id); v_was := coalesce(old.per_box, round(old.amount / v_n, 2));
  if tg_op = 'UPDATE' then
    if new.type = 'sell' and public._is_ocean_line(new.charge_name) and new.booking_id = old.booking_id and new.currency is not distinct from old.currency
       and (new.per_box is not null and new.per_box is not distinct from old.per_box or coalesce(new.per_box, round(new.amount / v_n, 2)) = v_was) then return new; end if;
  elsif not exists (select 1 from public.bookings b where b.id = old.booking_id) then return old; end if;
  v_no := public._sell_lock_no(null, old.booking_id, old.currency, v_was);
  if v_no is not null then raise exception '%', public._sell_lock_say(v_no, old.currency, v_was) using errcode = 'restrict_violation'; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $f$;
create trigger ac_sell_locked before insert or update or delete on public.booking_charges for each row execute function public.tg_sell_locked_nv();

-- a sell changed while its proforma is waiting or approved: the request is closed as changed, as when the proforma itself is changed
create function public.tg_sell_takes_back() returns trigger language plpgsql security definer set search_path = '' as $f$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end; x jsonb := coalesce(n, o); v_ff uuid := (x ->> 'ff_shipment_id')::uuid; v_bk uuid := (x ->> 'booking_id')::uuid; a record; begin
  if tg_table_name = 'booking_charges' and not (x ->> 'type' = 'sell' and public._is_ocean_line(x ->> 'charge_name') or coalesce(o ->> 'type' = 'sell' and public._is_ocean_line(o ->> 'charge_name'), false)) then return null; end if;
  if tg_op = 'UPDATE' and (o ->> 'sell_rate', o ->> 'currency', o ->> 'per_box', o ->> 'amount', o ->> 'charge_name') is not distinct from (n ->> 'sell_rate', n ->> 'currency', n ->> 'per_box', n ->> 'amount', n ->> 'charge_name') then return null; end if;
  for a in select r.id, r.tenant_id, r.sent_by, r.sent_ref, i.id inv from public.invoices i join public.rks_invoice_approvals r on r.invoice_id = i.id and r.status in ('Waiting', 'Approved') and r.finalised_at is null and r.doc_kind = 'Proforma'
            where (i.ff_shipment_id = v_ff or v_ff is null and i.booking_id = v_bk) and i.doc_kind = 'Proforma' and i.locked_at is null and i.deleted_at is null for update of r loop
    begin perform public._freight_sell_check(a.inv); continue; exception when restrict_violation then null; end;
    update public.rks_invoice_approvals set status = 'Changed', closed_at = now() where id = a.id;
    perform public._rks_appr_clear(a.id);
    if a.sent_by is not null and a.sent_by is distinct from auth.uid() then
      perform public.notify_user(a.tenant_id, a.sent_by, 'request_decided', 'Proforma ' || coalesce(a.sent_ref, '') || ': the sell of the booking changed', 'Open the proforma, save it with the new ocean freight and send it for approval again.', '/invoice-approvals?open=' || a.id);
    end if;
  end loop;
  return null;
end $f$;
create trigger zz_sell_takes_back after insert or update or delete on public.ff_agent_rates for each row execute function public.tg_sell_takes_back();
create trigger zz_sell_takes_back after insert or update or delete on public.booking_charges for each row execute function public.tg_sell_takes_back();

select pg_temp.swap('public.create_tax_invoice(uuid)', $a$  select * into cs from public.company_settings where tenant_id = inv.tenant_id;$a$,
$b$  if inv.type = 'AR' and inv.doc_kind = 'Proforma' then perform public._freight_sell_check(inv.id); end if; -- 4099: the ocean freight is the final sell, or there is no Tax Invoice
  select * into cs from public.company_settings where tenant_id = inv.tenant_id;$b$);
-- a quick booking carries its rate to a changed container type; not over an invoiced one, and without stopping the person who changes the containers
select pg_temp.swap('public._quick_carry(uuid,uuid)', $a$    if v_was = v_each then return; end if;$a$, $b$    if v_was = v_each or public._sell_lock_no(null, p_booking, 'USD', v_was) is not null then return; end if; -- 4099$b$);

revoke all on function public._sell_locks(uuid, uuid), public._sell_lock_no(uuid, uuid, text, numeric), public._sell_lock_say(text, text, numeric), public.sell_lock(uuid, uuid), public.tg_sell_locked_ff(), public.tg_sell_locked_nv(), public.tg_sell_takes_back() from public, anon, authenticated;
grant execute on function public.sell_lock(uuid, uuid) to authenticated;
notify pgrst, 'reload schema';
