-- 4085 (kr/160, January changes 10 and 33): quick booking for Admins at RKS and Kinetic. Booking party, POL, POD, FPOD and sell make the booking; staff are told and fill in the rest.
-- The sell is typed per TEU, before the containers are known, so it is kept here and goes into the booking's rates once the containers are entered (a 40' is two TEUs).
set local lock_timeout = '5s';
do $$ begin if exists (select 1 from public._functions_before where migration = 4085) then raise exception '4085 has already been run'; end if; end $$;

create table public.quick_bookings (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), ff_shipment_id uuid unique references public.ff_shipments(id) on delete cascade, booking_id uuid unique references public.bookings(id) on delete cascade,
  party_id uuid not null, ocean numeric not null check (ocean > 0), incentive numeric not null default 0 check (incentive >= 0), made_by uuid not null, made_by_name text, made_at timestamptz not null default now(), form_key uuid,
  carried text[] not null default '{}', check (num_nonnulls(ff_shipment_id, booking_id) = 1), unique (tenant_id, made_by, form_key));
alter table public.quick_bookings enable row level security;
revoke all on public.quick_bookings from public, anon, authenticated;
comment on table public.quick_bookings is 'Bookings made by quick booking, with the ocean freight and incentive typed in USD per TEU. carried = container types whose rates were filled from it. Read and written through functions only.';

-- what staff still have to fill in; null when the booking was cleared and used again for someone else
create function public._quick_missing(p_ff uuid, p_booking uuid) returns text[] language sql stable security definer set search_path = 'public' as $f$
  select array_remove(array[
      case when btrim(coalesce(s.line_name, '')) = '' then 'Shipping line' end,
      case when not exists (select 1 from public.rks_booking_box_types(s.id) b where b.n > 0 and public.ops_teu_factor(b.size_type) > 0) then 'Containers' end,
      case when btrim(coalesce(s.commodity, '')) = '' then 'Commodity' end,
      case when btrim(coalesce(s.shipper, '')) = '' then 'Shipper' end, case when btrim(coalesce(s.consignee, '')) = '' then 'Consignee' end,
      case when coalesce(s.mbl_freight_terms, '') not in ('Prepaid', 'Collect') then 'MBL freight terms' end, case when coalesce(s.hbl_freight_terms, '') not in ('Prepaid', 'Collect') then 'HBL freight terms' end,
      case when btrim(coalesce(s.vessel_name, '')) = '' then 'Vessel' end], null)
    from public.ff_shipments s where s.id = p_ff
  union all
  select array_remove(array[
      case when btrim(coalesce(b.shipping_line, '')) = '' then 'Shipping line' end,
      case when not exists (select 1 from public._nv_boxes(b.id) x where x.n > 0 and public.ops_teu_factor(x.box_type) > 0) then 'Containers' end,
      case when btrim(coalesce(b.commodity, '')) = '' then 'Commodity' end,
      case when btrim(coalesce(b.shipper, '')) = '' then 'Shipper' end, case when btrim(coalesce(b.consignee, '')) = '' then 'Consignee' end,
      case when btrim(coalesce(b.freight_terms, '')) = '' then 'Freight terms' end, case when btrim(coalesce(b.vessel_name, '')) = '' then 'Vessel' end], null)
    from public.bookings b where b.id = p_booking $f$;

create function public.quick_booking(p jsonb) returns table (id uuid, nv boolean, ref text, again boolean) language plpgsql security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_nv boolean := coalesce((p ->> 'nv')::boolean, false); v_key uuid := (p ->> 'key')::uuid; v_ocean numeric := round(nullif(p ->> 'ocean', '')::numeric, 2); v_inc numeric := coalesce(round(nullif(p ->> 'incentive', '')::numeric, 2), 0);
  c public.parties%rowtype; v_name text; pl record; pd record; pf record; v_dir text; v_cross boolean := false; v_over jsonb; v_id uuid; v_ref text; v_me text; v_line uuid; v_line_name text; m record; v_same boolean := (select t.company_kind = 'rks' from public.tenants t where t.id = v_t);
begin
  if auth.uid() is null or v_t is null or public._portal_fenced() or not public._rks_pay_rules(v_t) or not coalesce(public.is_company_admin(v_t), false) then raise exception 'Quick booking is for Admins.' using errcode = 'insufficient_privilege'; end if;
  if v_nv and not public.kl_tenant(v_t) then raise exception 'Not available for this company.' using errcode = 'insufficient_privilege'; end if;
  if v_key is null then raise exception 'Reload the page and try again.' using errcode = 'check_violation'; end if;
  -- pressed twice, or sent again after a dropped line: the same booking
  perform pg_advisory_xact_lock(hashtextextended('quick_booking:' || v_key::text, 0));
  select q.ff_shipment_id, q.booking_id into m from public.quick_bookings q where q.tenant_id = v_t and q.made_by = auth.uid() and q.form_key = v_key;
  if found then
    return query select s.id, false, s.ref, true from public.ff_shipments s where s.id = m.ff_shipment_id union all select b.id, true, b.booking_ref, true from public.bookings b where b.id = m.booking_id; return;
  end if;
  select * into c from public.parties y where y.id = nullif(p ->> 'party', '')::uuid and y.tenant_id = v_t;
  if c.id is null then raise exception 'Choose the booking party.' using errcode = 'check_violation'; end if;
  v_name := coalesce(nullif(btrim(c.display_name), ''), c.legal_name);
  if lower(coalesce(c.status, '')) = 'blacklisted' then raise exception '% is blacklisted. A blacklisted customer cannot get a new booking.', v_name using errcode = 'restrict_violation'; end if;
  select s.id, s.name, nullif(btrim(s.country), '') country into pl from public.sea_ports s where s.id = nullif(p ->> 'pol', '')::uuid and s.tenant_id = v_t;
  select s.id, s.name, nullif(btrim(s.country), '') country into pd from public.sea_ports s where s.id = nullif(p ->> 'pod', '')::uuid and s.tenant_id = v_t;
  select s.id, s.name into pf from public.sea_ports s where s.id = nullif(p ->> 'fpod', '')::uuid and s.tenant_id = v_t;
  if pl.id is null then raise exception 'Choose the POL.' using errcode = 'check_violation'; end if;
  if pd.id is null then raise exception 'Choose the POD.' using errcode = 'check_violation'; end if;
  if nullif(p ->> 'fpod', '') is not null and pf.id is null then raise exception 'Choose the FPOD from the list.' using errcode = 'check_violation'; end if;
  if pl.id = pd.id then raise exception 'The POL and the POD cannot be the same.' using errcode = 'check_violation'; end if;
  if pf.id = pl.id then raise exception 'The FPOD cannot be the POL.' using errcode = 'check_violation'; end if;
  if coalesce(v_ocean, 0) <= 0 then raise exception 'Type the ocean freight per TEU.' using errcode = 'check_violation'; end if;
  if v_inc < 0 then raise exception 'The incentive cannot be less than zero.' using errcode = 'check_violation'; end if;
  -- Import or Export is read from the ports
  if pl.country is null or pd.country is null then raise exception 'The country of % is not in the ports master. Add it there first.', case when pl.country is null then pl.name else pd.name end using errcode = 'check_violation'; end if;
  v_dir := case when pl.country ~* '^(india|in|ind)$' and pd.country ~* '^(india|in|ind)$' then 'both' when pd.country ~* '^(india|in|ind)$' then 'Import' when pl.country ~* '^(india|in|ind)$' then 'Export' else 'none' end;
  if v_dir = 'both' then raise exception 'Both ports are in India. Use New booking for this one.' using errcode = 'check_violation'; end if;
  if v_dir = 'none' and not v_nv then raise exception 'One of the two ports must be in India.' using errcode = 'check_violation'; end if;
  if v_dir = 'none' then v_dir := 'Export'; v_cross := true; end if;
  select y.name into v_me from public.profiles y where y.id = auth.uid();
  -- the line a quote was for (change 33); a name the master does not have exactly once is left for staff
  select min(l.id::text)::uuid, min(l.name) into v_line, v_line_name from public.lines l where not v_nv and l.tenant_id = v_t and l.active and lower(btrim(l.name)) = lower(btrim(p ->> 'line')) having count(*) = 1;
  if v_nv then
    v_ref := public.allocate_booking_ref();
    insert into public.bookings (tenant_id, booking_ref, module, direction, cross_trade, booking_party_id, booking_party_name, booking_date, pol, pod, final_place_of_discharge, shipper, consignee, notify_party, principal, vessel_name, voyage_no, commodity, container_type, container_details, costing_later, hazmat_status)
    values (v_t, v_ref, 'nvocc', v_dir, v_cross, c.id::text, v_name, (now() at time zone 'Asia/Kolkata')::date, pl.name, pd.name, coalesce(pf.name, ''), '', '', '', '', '', '', '', '', '[]', true, 'Non-Haz') returning bookings.id into v_id;
  else
    v_over := public.customer_overdue(c.id);
    perform set_config('app.allow_incomplete_booking', '1', true); -- five fields only: the commodity, containers and freight terms are filled in by staff
    insert into public.ff_shipments (tenant_id, mode, booking_type, customer_id, customer_name, booking_party_id, shipper, shipper_party_id, consignee, consignee_party_id, origin, origin_port_id, port_of_loading, port_of_loading_id, destination, destination_port_id, fpod, fpod_port_id, line_id, line_name, hazmat_status, overdue_at_creation)
    values (v_t, 'Sea FCL', v_dir, c.id, v_name, c.id, case when v_same and v_dir = 'Export' then v_name end, case when v_same and v_dir = 'Export' then c.id end, case when v_same and v_dir = 'Import' then v_name end, case when v_same and v_dir = 'Import' then c.id end,
            pl.name, pl.id, pl.name, pl.id, pd.name, pd.id, pf.name, pf.id, v_line, v_line_name, 'Non-Haz', case when (v_over ->> 'count')::int > 0 then v_over - 'amount' - 'invoices' || jsonb_build_object('at', now()) end) returning ff_shipments.id, ff_shipments.ref into v_id, v_ref;
    perform set_config('app.allow_incomplete_booking', '', true);
  end if;
  insert into public.quick_bookings (tenant_id, ff_shipment_id, booking_id, party_id, ocean, incentive, made_by, made_by_name, form_key) values (v_t, case when not v_nv then v_id end, case when v_nv then v_id end, c.id, v_ocean, v_inc, auth.uid(), v_me, v_key);
  -- staff who may make a booking are told; no rate in the message
  for m in select x.user_id, x.role::text r from public.memberships x where x.tenant_id = v_t and x.role <> 'admin' loop
    if public.access_new(v_t, m.user_id, m.r, 'bookings.new.use') or (public.kl_tenant(v_t) and public.access_new(v_t, m.user_id, m.r, case when v_nv then 'kbookings.nvocc_new.use' else 'kbookings.ff_new.use' end)) then
      perform public.notify_user(v_t, m.user_id, 'booking_update', format('Quick booking %s: fill in the details', v_ref), format('%s, %s to %s. Still to fill in: %s.', v_name, pl.name, coalesce(pf.name, pd.name), array_to_string(public._quick_missing(case when not v_nv then v_id end, case when v_nv then v_id end), ', ')),
        case when v_nv then '/nvocc/' || v_ref else '/freight/' || v_id end);
    end if;
  end loop;
  return query select v_id, v_nv, v_ref, false;
end $f$;

-- the kept sell goes into the rates of each container type once the containers are there; a rate an Admin has typed or changed is never touched
create function public._quick_carry(p_ff uuid, p_booking uuid) returns void language plpgsql security definer set search_path = 'public' as $f$
declare q public.quick_bookings%rowtype; b record; r public.ff_agent_rates%rowtype; v_f int; v_n int; v_line public.booking_charges%rowtype; v_was numeric; v_each numeric; v_item record;
begin
  select * into q from public.quick_bookings x where (x.ff_shipment_id = p_ff or x.booking_id = p_booking) for update;
  if not found then return; end if;
  if p_ff is not null then
    if not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.booking_party_id = q.party_id and s.closed_at is null and s.deleted_at is null) then return; end if;
    -- a type staff took off again, its rate still as it came from here
    for r in select a.* from public.ff_agent_rates a where a.ff_shipment_id = p_ff and a.container_type = any (q.carried) and a.buy_rate = 0 and a.rebate_rate = 0 and (a.sell_rate, a.incentive_rate) = ((q.ocean + q.incentive) * public.ops_teu_factor(a.container_type), q.incentive * public.ops_teu_factor(a.container_type))
        and not exists (select 1 from public.rks_booking_box_types(p_ff) t where t.size_type = a.container_type and t.n > 0) loop
      delete from public.ff_agent_rates a where a.id = r.id; q.carried := array_remove(q.carried, r.container_type);
    end loop;
    for b in select t.size_type, t.n, public.ops_teu_factor(t.size_type) f from public.rks_booking_box_types(p_ff) t where t.n > 0 loop
      if b.f = 0 then continue; end if;
      if b.size_type = any (q.carried) then
        update public.ff_agent_rates a set saved_qty = b.n where a.ff_shipment_id = p_ff and a.container_type = b.size_type and a.buy_rate = 0 and a.saved_qty is distinct from b.n and (a.sell_rate, a.incentive_rate) = ((q.ocean + q.incentive) * b.f, q.incentive * b.f);
        continue;
      end if;
      insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, incentive_rate, saved_qty, check_split) values (q.tenant_id, p_ff, b.size_type, 'USD', (q.ocean + q.incentive) * b.f, 0, 0, q.incentive * b.f, b.n, false) on conflict (ff_shipment_id, container_type) do nothing;
      if found then update public.ff_agent_rates_audit u set changed_by = q.made_by, new_value = u.new_value || ' (quick booking)' where u.ff_shipment_id = p_ff and u.container_type = b.size_type and u.field = 'Added' and u.changed_at = now(); end if; -- the Admin's rate, not the one who entered the container
      q.carried := q.carried || b.size_type;
    end loop;
  else
    if not exists (select 1 from public.bookings s where s.id = p_booking and s.booking_party_id = q.party_id::text) or public._book_closed_on(p_booking) is not null then return; end if;
    -- one ocean freight for every container of an NVOCC booking: 20' and 40' together are left for an Admin to type
    select min(public.ops_teu_factor(t.box_type)), count(distinct public.ops_teu_factor(t.box_type)) into v_f, v_n from public._nv_boxes(p_booking) t where t.n > 0;
    if v_n is distinct from 1 or v_f = 0 then return; end if;
    v_each := (q.ocean + q.incentive) * v_f; v_was := nullif(q.carried[1], '')::numeric;
    if v_was = v_each then return; end if;
    select * into v_line from public.booking_charges h where h.booking_id = p_booking and h.type = 'sell' and h.charge_name ~* '(ocean|sea) ?freight' order by h.id limit 1;
    if v_line.id is not null and (v_was is null or v_line.per_box is distinct from v_was) then return; end if;
    if v_line.id is null and v_was is not null then return; end if;
    if v_line.id is not null then update public.booking_charges h set per_box = v_each where h.id = v_line.id;
    else
      select i.id, i.name into v_item from public.invoice_items i where i.tenant_id = q.tenant_id and i.active and i.name in ('OCEAN FREIGHT CHARGES', 'OCEAN FREIGHT') order by i.name desc limit 1;
      if v_item.id is null then return; end if;
      insert into public.booking_charges (tenant_id, booking_id, charge_code_id, item_id, charge_name, type, amount, per_box, currency) values (q.tenant_id, p_booking, v_item.id::text, v_item.id, v_item.name, 'sell', 0, v_each, 'USD');
    end if;
    if q.incentive > 0 then
      update public.booking_rate_parts x set incentive_rate = q.incentive * v_f, updated_at = clock_timestamp(), updated_by = q.made_by where x.booking_id = p_booking;
      if not found then insert into public.booking_rate_parts (tenant_id, booking_id, incentive_rate, rebate_rate, ancillary, ancillary_cur, updated_by) values (q.tenant_id, p_booking, q.incentive * v_f, 0, 0, 'USD', q.made_by); end if;
    end if;
    q.carried := array[v_each::text];
  end if;
  update public.quick_bookings x set carried = q.carried where x.id = q.id and x.carried is distinct from q.carried;
end $f$;

create function public.tg_quick_carry() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_id uuid := case when tg_table_name = 'ff_containers' then case when tg_op = 'DELETE' then to_jsonb(old) ->> 'ff_shipment_id' else to_jsonb(new) ->> 'ff_shipment_id' end else to_jsonb(new) ->> 'id' end::uuid;
begin
  if exists (select 1 from public.quick_bookings q where q.ff_shipment_id = v_id or q.booking_id = v_id) then
    perform public._quick_carry(case when tg_table_name <> 'bookings' then v_id end, case when tg_table_name = 'bookings' then v_id end); end if;
  return null;
end $f$;
create trigger zzz_quick_carry after insert or delete or update of size_type, ff_shipment_id on public.ff_containers for each row execute function public.tg_quick_carry();
create trigger zzz_quick_carry after update of number_of_containers, size_of_container, container_type on public.ff_shipments for each row execute function public.tg_quick_carry();
create trigger zzz_quick_carry after update of container_details, container_qty, container_type on public.bookings for each row execute function public.tg_quick_carry();

-- quick bookings with something still to fill in, for everyone who may make a booking. No rate here; p_id = one booking.
create function public.quick_bookings_open(p_id uuid default null) returns table (id uuid, nv boolean, ref text, customer text, pol text, pod text, made_at timestamptz, made_by text, missing text[]) language plpgsql stable security definer set search_path = 'public' as $f$
declare v_t uuid := public.auth_tenant_id(); v_ff boolean; v_nv boolean;
begin
  if auth.uid() is null or v_t is null or public._portal_fenced() or not public._rks_pay_rules(v_t) then return; end if;
  v_ff := public.acc_gate('bookings.new.use', false) or public.acc_gate('kbookings.ff_new.use', false); v_nv := public.kl_tenant(v_t) and (public.acc_gate('bookings.new.use', false) or public.acc_gate('kbookings.nvocc_new.use', false));
  return query select * from (
    select s.id, false, s.ref, s.customer_name, coalesce(s.port_of_loading, s.origin), coalesce(nullif(btrim(s.fpod), ''), s.destination), q.made_at, q.made_by_name, public._quick_missing(s.id, null) w from public.quick_bookings q join public.ff_shipments s on s.id = q.ff_shipment_id
     where q.tenant_id = v_t and v_ff and s.deleted_at is null and s.closed_at is null and coalesce(s.workflow_status, '') not in ('Cancelled', 'Closed', 'Completed') and s.booking_party_id = q.party_id and (p_id is null or s.id = p_id)
    union all
    select b.id, true, b.booking_ref, b.booking_party_name, b.pol, coalesce(nullif(btrim(b.final_place_of_discharge), ''), b.pod), q.made_at, q.made_by_name, public._quick_missing(null, b.id) from public.quick_bookings q join public.bookings b on b.id = q.booking_id
     where q.tenant_id = v_t and v_nv and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and b.booking_party_id = q.party_id::text and (p_id is null or b.id = p_id)) z
   where cardinality(z.w) > 0 order by 7;
end $f$;

-- the sell typed on a quick booking that is not in the rates yet; Admins only
create function public.quick_sell(p_id uuid) returns table (ocean numeric, incentive numeric, made_by text, made_at timestamptz) language sql stable security definer set search_path = 'public' as $f$
  select q.ocean, q.incentive, q.made_by_name, q.made_at from public.quick_bookings q
   where (q.ff_shipment_id = p_id or q.booking_id = p_id) and q.tenant_id = public.auth_tenant_id() and public.is_company_admin(q.tenant_id) and not public._portal_fenced() and q.carried = '{}'
     and not exists (select 1 from public.ff_agent_rates a where a.ff_shipment_id = p_id and a.sell_rate > 0) and not exists (select 1 from public.booking_charges h where h.booking_id = p_id and h.type = 'sell' and h.charge_name ~* '(ocean|sea) ?freight')
     and (exists (select 1 from public.ff_shipments s where s.id = p_id and s.booking_party_id = q.party_id) or exists (select 1 from public.bookings b where b.id = p_id and b.booking_party_id = q.party_id::text)) $f$;

revoke all on function public._quick_missing(uuid, uuid), public.quick_booking(jsonb), public._quick_carry(uuid, uuid), public.tg_quick_carry(), public.quick_bookings_open(uuid), public.quick_sell(uuid) from public, anon, authenticated;
grant execute on function public.quick_booking(jsonb), public.quick_bookings_open(uuid), public.quick_sell(uuid) to authenticated;
insert into public._functions_before (migration, signature, body, kept_at) values (4085, '(done)', 'select 1', now());
notify pgrst, 'reload schema';
