-- 4098 (kr/183, siddharth, 2 Jan 2027: "every nvocc booking should have a saved locals the user can put in the local charges invoice/freight+locals invoice"). Kinetic NVOCC only.
-- Every NVOCC booking has its list of local charges: the standard ones until somebody saves it, and from then its own. The list is what an invoice of the booking is filled from and checked against.
-- Standard = the reefer tariff (4002) for the 40' reefers of an export from Nhava Sheva, with what was changed for the booking there; for every other container the local charges of the port (3600).
-- A charge is ticked when it applies to this booking. Admins set the rates; the people who make invoices may only tick charges on and off. Every save is a new row, nothing is changed or deleted.
-- A reefer list is never put on an invoice by itself: "hold" tells the screen to wait for the button. Issued invoices are not compared with a list saved after them.
-- After 4097. Undo: 4098_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4098) then raise exception '4098 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4097) then raise exception 'Run 4097 first. Nothing was changed.'; end if;
end $g$;
insert into public._functions_before (migration, signature, body) values (4098, '(done)', 'select 1');
create function pg_temp.swap(s text, a text, b text, n int default 1) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> n then raise exception '4098: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4098, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

create table public.booking_locals (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), booking_id uuid not null references public.bookings(id) on delete cascade,
  rows jsonb not null check (jsonb_typeof(rows) = 'array'), version int not null, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp(),
  unique (booking_id, version));
alter table public.booking_locals enable row level security;
revoke all on public.booking_locals from public, anon, authenticated; -- only through the functions below

-- a row: {key, name, item_id, per: container|bl|shipment, type_id (one container type; null = each container), type, currency, amount (null = at actuals), on}
create function public._bk_local_row(t uuid, r jsonb) returns jsonb language plpgsql stable set search_path = public as $f$
declare v_name text := btrim(regexp_replace(coalesce(r ->> 'name', ''), '\s+', ' ', 'g')); v_amt numeric; v_type uuid := nullif(r ->> 'type_id', '')::uuid; v_cur text := coalesce(nullif(r ->> 'currency', ''), 'INR'); v_per text := coalesce(nullif(r ->> 'per', ''), 'shipment');
begin
  if length(v_name) not between 1 and 120 then raise exception 'A charge has no name.' using errcode = 'check_violation'; end if;
  if v_name ~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M' then raise exception 'Ocean freight is the sell of the booking. It is not a local charge.' using errcode = 'check_violation'; end if;
  if coalesce(r ->> 'amount', '') <> '' then
    if (r ->> 'amount') !~ '^\d{1,9}(\.\d{1,2})?$' then raise exception '%: % is not an amount.', v_name, r ->> 'amount' using errcode = 'check_violation'; end if;
    v_amt := (r ->> 'amount')::numeric;
  end if;
  if v_cur !~ '^[A-Z]{3}$' then raise exception '%: % is not a currency.', v_name, v_cur using errcode = 'check_violation'; end if;
  if v_per not in ('container', 'bl', 'shipment') then raise exception '%: per container, per BL or per shipment.', v_name using errcode = 'check_violation'; end if;
  if v_per <> 'container' then v_type := null; end if;
  if v_type is not null and not exists (select 1 from container_types c where c.id = v_type and c.tenant_id = t) then raise exception '%: that container type does not exist.', v_name using errcode = 'check_violation'; end if;
  return jsonb_build_object('key', coalesce(nullif(r ->> 'key', ''), 'x' || substr(md5(random()::text), 1, 8)), 'name', v_name, 'item_id', (select i.id from invoice_items i where i.id = nullif(r ->> 'item_id', '')::uuid and i.tenant_id = t),
    'per', v_per, 'type_id', v_type, 'type', (select c.name from container_types c where c.id = v_type), 'currency', v_cur, 'amount', v_amt, 'on', coalesce((r ->> 'on')::boolean, false));
end $f$;

-- the list a booking starts with
create function public._bk_locals_start(t uuid, p_booking uuid) returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare f record; b record; r record; v_rows jsonb := '[]'; v_notes text[] := '{}'; v_ref uuid[]; v_n int := 0; s lc_sheets%rowtype; v_ch jsonb; v_party uuid; v_agent uuid := _lc_agent(t, null, p_booking); v_port text; v_miss text[] := '{}';
  -- the charge of the tariff -> the invoice item it is billed as, where the master has the same one
  v_item constant jsonb := '{"thc":"LOCAL TERMINAL HANDLING CHARGES","bl-5":"BL FEES","bl-6":"BL FEES","seal":"SEAL CHARGES","muc":"MUC Charges","toll":"Toll Charges","reefer-doc":"REEFER DOCUMENTATION CHARGES","seaway":"SEAWAY BL CHARGES (GST)","surrender":"SURRENDER BL","late-7":"LATE BL CHARGES","late-10":"LATE BL CHARGES","late-11":"LATE BL CHARGES","amend":"BL Amendment Charges","switch":"Switch BL Fees","plugin":"Plug-in and Monitoring","ssr":"SSR CHARGES"}';
begin
  select * into f from _lc_facts(t, null, p_booking);
  if not coalesce(f.ok, false) then return jsonb_build_object('from', 'none', 'hold', false, 'rows', v_rows, 'notes', jsonb_build_array('The booking does not say Import or Export.')); end if;
  select x.booking_party_id into v_party from bookings x where x.id = p_booking and x.tenant_id = t;
  select p.name into v_port from sea_ports p where p.id = f.port_id;
  if f.dir = 'Export' and (f.port_text ~* 'nhava\s*sheva|jawaharlal\s*nehru|\mjnpt\M|innsa' or v_port ~* 'nhava\s*sheva|jawaharlal\s*nehru') then
    select array_agg(x.type_id), coalesce(sum(x.n), 0) into v_ref, v_n from _lc_boxes(t, null, p_booking) x join container_types c on c.id = x.type_id where c.size_ft = 40 and c.category = 'Reefer';
  end if;
  if v_n > 0 then
    select * into s from lc_sheets where tenant_id = t and code = 'nsa-export-40rf' order by version desc limit 1;
    select q.changes into v_ch from lc_sheet_bookings q where q.tenant_id = t and q.code = 'nsa-export-40rf' and q.booking_id = p_booking order by q.version desc limit 1;
    for r in select x.r, x.n from jsonb_array_elements(s.rows) with ordinality x(r, n) order by x.n loop
      -- the BL fee goes by the number of containers: only the one that fits
      continue when (r.r ->> 'from')::int > v_n or (r.r ->> 'to')::int < v_n;
      r.r := r.r || coalesce(v_ch -> (r.r ->> 'key'), '{}');
      for b in select u.id from unnest(case when r.r ->> 'per' = 'container' then v_ref else array[null::uuid] end) u(id) loop
        v_rows := v_rows || _bk_local_row(t, jsonb_build_object('key', (r.r ->> 'key') || case when cardinality(v_ref) > 1 and b.id is not null then '-' || left(b.id::text, 4) else '' end,
          'name', regexp_replace(r.r ->> 'name', ', \d+ (to \d+|or more) containers$', ''), 'item_id', _lc_item(t, null, coalesce(v_item ->> (r.r ->> 'key'), r.r ->> 'name')),
          'per', r.r ->> 'per', 'type_id', b.id, 'currency', r.r ->> 'currency', 'amount', r.r ->> 'amount', 'on', coalesce((r.r ->> 'main')::boolean, false)));
      end loop;
    end loop;
  end if;
  -- every other container type: the local charges of the port, the customer's or agent's own first
  if f.port_id is not null and (v_n = 0 or exists (select 1 from _lc_boxes(t, null, p_booking) x where x.type_id is not null and not x.type_id = any (v_ref))) then
    for r in select q.*, c.name type from _lc_resolve(t, v_party, f.port_id, f.dir, null, f.day, v_agent) q left join container_types c on c.id = q.type_id
              where case when q.per = 'container' then exists (select 1 from _lc_boxes(t, null, p_booking) x where x.type_id = q.type_id and not x.type_id = any (coalesce(v_ref, '{}'))) else v_n = 0 end
              order by q.sort, q.name, c.size_ft, c.name loop
      continue when r.amount = 0;
      v_rows := v_rows || _bk_local_row(t, jsonb_build_object('key', left(r.charge_id::text, 8) || coalesce('-' || left(r.type_id::text, 4), ''), 'name', r.name, 'item_id', r.item_id, 'per', r.per, 'type_id', r.type_id, 'currency', r.currency, 'amount', round(r.amount, 2)::text, 'on', r.name !~* 'when it applies'));
    end loop;
    select coalesce(array_agg(c.name order by c.name), '{}') into v_miss from _lc_boxes(t, null, p_booking) x join container_types c on c.id = x.type_id where not x.type_id = any (coalesce(v_ref, '{}')) and not exists (select 1 from jsonb_array_elements(v_rows) z where z ->> 'type_id' = x.type_id::text);
  end if;
  if f.port_id is null then v_notes := v_notes || case when nullif(btrim(f.port_text), '') is null then format('The booking has no %s yet.', case f.dir when 'Export' then 'POL' else 'POD' end) else initcap(f.port_text) || ' is not in the sea port master.' end;
  elsif jsonb_array_length(v_rows) = 0 then v_notes := v_notes || format('No standard local charges at %s, %s yet.', v_port, lower(f.dir));
  elsif cardinality(v_miss) > 0 then v_notes := v_notes || format('No standard charge per container for %s at %s.', array_to_string(v_miss, ', '), v_port); end if;
  return jsonb_build_object('from', case when v_n > 0 then 'reefer' when jsonb_array_length(v_rows) > 0 then 'port' else 'none' end, 'hold', v_n > 0, 'rows', v_rows, 'notes', to_jsonb(v_notes), 'remarks', case when v_n > 0 then s.remarks else '[]' end, 'port', v_port, 'dir', f.dir);
end $f$;

-- the list as it is now: saved, or the start
create function public._bk_locals(t uuid, p_booking uuid, p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare s booking_locals%rowtype; v jsonb := _bk_locals_start(t, p_booking);
begin
  select * into s from booking_locals x where x.tenant_id = t and x.booking_id = p_booking and (p_before is null or x.created_at <= p_before) order by x.version desc limit 1;
  if found then return v || jsonb_build_object('saved', true, 'rows', s.rows, 'version', s.version, 'by', s.created_by_name, 'at', s.created_at, 'notes', '[]'::jsonb); end if;
  return v || jsonb_build_object('saved', false, 'version', 0);
end $f$;
-- is the list what an invoice of this booking goes by? Saved, or a reefer tariff; otherwise the local charges of the port work as before
create function public._bk_locals_on(t uuid, p_booking uuid, p_before timestamptz default null) returns boolean language sql stable security definer set search_path = public as $f$
  select p_booking is not null and exists (select 1 from tenants x where x.id = t and x.portal_code = 'kinetic')
     and (exists (select 1 from booking_locals l where l.tenant_id = t and l.booking_id = p_booking and (p_before is null or l.created_at <= p_before)) or p_before is null and _bk_locals_start(t, p_booking) ->> 'from' = 'reefer') $f$;

-- the same columns as _lc_resolve, so the check of an invoice's lines reads either
create function public._bk_locals_agreed(t uuid, p_booking uuid, p_before timestamptz)
returns table (charge_id uuid, name text, item_id uuid, sac text, gst numeric, per text, currency text, type_id uuid, amount numeric, own boolean, valid_from date, valid_to date, sort int, std_amount numeric, std_currency text, by_agent boolean) language sql stable security definer set search_path = public as $f$
  select null::uuid, r ->> 'name', i.id, nullif(btrim(i.sac_hsn), ''), i.gst_rate, r ->> 'per', r ->> 'currency', case when r ->> 'per' = 'container' then coalesce((r ->> 'type_id')::uuid, x.type_id) end, (r ->> 'amount')::numeric, true, null::date, null::date, n::int, null::numeric, null::text, false
    from jsonb_array_elements(_bk_locals(t, p_booking, p_before) -> 'rows') with ordinality z(r, n)
    left join lateral (select b.type_id from _lc_boxes(t, null, p_booking) b where b.type_id is not null) x on r ->> 'per' = 'container' and r ->> 'type_id' is null
    left join invoice_items i on i.id = _lc_item(t, (r ->> 'item_id')::uuid, r ->> 'name')
   where r ->> 'amount' is not null $f$;

-- the ticked charges as invoice lines, less what the booking's invoices bill already
create function public._bk_locals_fill(t uuid, p_booking uuid, p_date date, p_invoice uuid, p_have jsonb) returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare v jsonb := _bk_locals(t, p_booking); f record; r record; b record; h record; v_lines jsonb := '[]'; v_notes text[] := '{}'; v_boxes jsonb; v_only uuid; v_billed jsonb; v_lump text; v_left numeric; v_uom text; v_what text; v_fx numeric; v_type uuid; i invoice_items%rowtype; v_loose text[] := '{}';
begin
  select * into f from _lc_facts(t, null, p_booking);
  select coalesce(jsonb_agg(jsonb_build_object('type_id', x.type_id, 'type', coalesce(c.name, x.written), 'n', x.n) order by c.size_ft, c.name), '[]'), case when count(*) = 1 then min(x.type_id::text)::uuid end into v_boxes, v_only
    from _lc_boxes(t, null, p_booking) x left join container_types c on c.id = x.type_id;
  select coalesce(jsonb_agg(to_jsonb(q)), '[]') into v_billed from (
    select x.tight, x.item_id, x.type_id, x.k, x.qty, x.amt, x.cur, x.no, x.raw from _lc_billed(t, null, p_booking, p_invoice, v_only) x
    union all
    select _lc_key(z ->> 'name'), nullif(z ->> 'item_id', '')::uuid, y.type_id, y.k, coalesce((z ->> 'qty')::numeric, 0), coalesce((z ->> 'qty')::numeric, 0) * coalesce((z ->> 'rate')::numeric, 0), z ->> 'currency', null, z ->> 'name'
      from jsonb_array_elements(coalesce(p_have, '[]')) z cross join lateral _lc_line_type(t, z ->> 'uom', v_only) y) q;
  select string_agg(distinct z ->> 'no', ', ') into v_lump from jsonb_array_elements(v_billed) z where z ->> 'raw' ~* '^\s*LOCAL CHARGES' and z ->> 'no' is not null;
  if v_lump is not null then
    v_notes := v_notes || format('%s already bills the local charges of this booking as one amount. Nothing is filled, so nothing is charged twice.', v_lump);
  else
    for r in select z.r, z.n from jsonb_array_elements(v -> 'rows') with ordinality z(r, n) where (z.r ->> 'on')::boolean order by z.n loop
      v_what := r.r ->> 'name';
      if r.r ->> 'amount' is null then v_notes := v_notes || format('%s is at actuals. Add it with its amount.', v_what); continue; end if;
      continue when (r.r ->> 'amount')::numeric = 0;
      select * into i from invoice_items where id = _lc_item(t, (r.r ->> 'item_id')::uuid, v_what);
      if i.id is null then v_loose := v_loose || v_what; end if;
      v_type := (r.r ->> 'type_id')::uuid;
      if r.r ->> 'per' = 'container' and not exists (select 1 from jsonb_array_elements(v_boxes) z where v_type is null or z ->> 'type_id' = v_type::text) then
        v_notes := v_notes || case when v_type is null then format('%s: the booking has no containers yet.', v_what) else format('%s is for %s, which the booking does not have. Not filled.', v_what, r.r ->> 'type') end; continue; end if;
      for b in select (z ->> 'type_id')::uuid type_id, z ->> 'type' type, (z ->> 'n')::int n from jsonb_array_elements(case when r.r ->> 'per' = 'container' then v_boxes else jsonb_build_array(jsonb_build_object('type_id', null, 'type', null, 'n', case r.r ->> 'per' when 'bl' then f.bls else 1 end)) end) z
                where v_type is null or (z ->> 'type_id')::uuid = v_type loop
        v_uom := case r.r ->> 'per' when 'container' then b.type when 'bl' then 'BL' else 'SHPT' end;
        -- the same charge: by its name, or by the invoice item when the line is not another charge of the list
        select coalesce(sum((z ->> 'qty')::numeric), 0) q, coalesce(sum((z ->> 'amt')::numeric) filter (where z ->> 'cur' = r.r ->> 'currency'), 0) a, string_agg(distinct z ->> 'no', ', ') no into h from jsonb_array_elements(v_billed) z
         where (z ->> 'tight' = _lc_key(v_what) or i.id is not null and z ->> 'item_id' = i.id::text and not exists (select 1 from jsonb_array_elements(v -> 'rows') o where o ->> 'name' <> v_what and _lc_key(o ->> 'name') = z ->> 'tight'))
           and (r.r ->> 'per' <> 'container' or z ->> 'k' <> 'type' or z ->> 'type_id' is not distinct from b.type_id::text);
        v_left := greatest(b.n - h.q, 0);
        if v_left > 0 and h.q > 0 and h.a >= b.n * (r.r ->> 'amount')::numeric - 1 then v_left := 0; end if; -- billed as one amount
        if h.q > 0 and h.no is not null then v_notes := v_notes || case when v_left = 0 then format('%s is already on %s, so it is not filled again.', v_what, h.no) else format('%s: %s of %s already on %s. Only the rest is filled.', v_what, trim_scale(h.q), b.n, h.no) end; end if;
        continue when v_left = 0;
        v_fx := case when r.r ->> 'currency' = 'INR' then 1 else fx_rate_on(r.r ->> 'currency', coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date)) end;
        if v_fx is null then v_notes := v_notes || format('No %s rate in the ERP for this day. Type the exchange rate on %s.', r.r ->> 'currency', v_what); end if;
        v_lines := v_lines || jsonb_build_object('charge_id', null, 'item_id', i.id, 'name', v_what, 'sac', nullif(btrim(i.sac_hsn), ''), 'gst', coalesce(i.gst_rate, 18), 'qty', v_left, 'uom', v_uom, 'currency', r.r ->> 'currency', 'rate', (r.r ->> 'amount')::numeric, 'own', true, 'agent', false, 'ex_rate', coalesce(v_fx, 0));
      end loop;
    end loop;
    if jsonb_array_length(v_lines) = 0 and cardinality(v_notes) = 0 then v_notes := v_notes || 'No charge is ticked in the saved locals of this booking.'::text; end if;
    if cardinality(v_loose) > 0 then v_notes := v_notes || format('Not linked to an Invoice item yet: %s.', array_to_string(array(select distinct unnest(v_loose)), ', ')); end if;
  end if;
  return jsonb_build_object('lines', v_lines, 'notes', to_jsonb(v_notes), 'port', v -> 'port', 'dir', f.dir, 'day', f.day, 'day_kind', f.day_kind, 'boxes', v_boxes, 'bls', f.bls, 'saved', v -> 'saved', 'hold', v -> 'hold', 'by', v -> 'by', 'at', v -> 'at', 'list', true);
end $f$;

-- what the card of the booking shows
create function public.booking_locals_get(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path = public as $f$
declare t uuid := _lc_sheet_right('see'); v jsonb; bls int;
begin
  if not exists (select 1 from bookings where id = p_booking and tenant_id = t) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  v := _bk_locals(t, p_booking); select x.bls into bls from _lc_facts(t, null, p_booking) x;
  return v || jsonb_build_object('can_rates', is_admin(), 'can_tick', is_admin() or can('acc.invoice.create.use'), 'shut', _bk_locals_shut(p_booking), 'bls', coalesce(bls, 1),
    'boxes', (select coalesce(jsonb_agg(jsonb_build_object('type_id', x.type_id, 'type', coalesce(c.name, x.written), 'n', x.n) order by c.size_ft, c.name), '[]') from _lc_boxes(t, null, p_booking) x left join container_types c on c.id = x.type_id));
end $f$;
create function public._bk_locals_shut(p_booking uuid) returns text language sql stable security definer set search_path = public as $f$
  select case when coalesce(b.cancelled, false) or coalesce(b.voided, false) then 'This booking is cancelled.' when _book_closed_on(b.id) is not null then 'This booking is closed.' end from bookings b where b.id = p_booking $f$;
create function public.booking_locals_save(p_booking uuid, p_rows jsonb, p_version int) returns int language plpgsql security definer set search_path = public as $f$
declare t uuid := _lc_sheet_right('booking'); v jsonb; v_rows jsonb; v_say text; v_by text;
begin
  if not exists (select 1 from bookings where id = p_booking and tenant_id = t) then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  v_say := _bk_locals_shut(p_booking); if v_say is not null then raise exception '% Its local charges stay as they are.', v_say using errcode = 'restrict_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('booking_locals:' || p_booking));
  v := _bk_locals(t, p_booking);
  if (v ->> 'version')::int <> coalesce(p_version, 0) then raise exception '% saved the local charges of this booking while you were typing. Open them again.', coalesce(v ->> 'by', 'Somebody') using errcode = 'serialization_failure'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 60 then raise exception 'There is no charge to save.' using errcode = 'check_violation'; end if;
  if is_admin() then select jsonb_agg(_bk_local_row(t, r) order by n) into v_rows from jsonb_array_elements(p_rows) with ordinality z(r, n);
  else -- staff: the ticks are theirs, everything else stays as an Admin left it
    if jsonb_array_length(v -> 'rows') = 0 then raise exception 'An Admin puts the rates in first.' using errcode = 'insufficient_privilege'; end if;
    select jsonb_agg(r || jsonb_build_object('on', coalesce((select (q ->> 'on')::boolean from jsonb_array_elements(p_rows) q where q ->> 'key' = r ->> 'key' limit 1), (r ->> 'on')::boolean)) order by n) into v_rows from jsonb_array_elements(v -> 'rows') with ordinality z(r, n);
  end if;
  if (select count(distinct r ->> 'key') from jsonb_array_elements(v_rows) r) <> jsonb_array_length(v_rows)
    or (select count(distinct (_lc_key(r ->> 'name'), r ->> 'per', r ->> 'type_id')) from jsonb_array_elements(v_rows) r where (r ->> 'on')::boolean) <> (select count(*) from jsonb_array_elements(v_rows) r where (r ->> 'on')::boolean) then raise exception 'A charge is ticked twice.' using errcode = 'check_violation'; end if;
  select name into v_by from profiles where id = auth.uid();
  insert into booking_locals (tenant_id, booking_id, rows, version, created_by_name) values (t, p_booking, v_rows, coalesce(p_version, 0) + 1, v_by);
  return coalesce(p_version, 0) + 1;
end $f$;

-- an invoice of the booking is filled from the list ...
select pg_temp.swap('public.lc_for_invoice(uuid,uuid,uuid,date,uuid,jsonb)', E'end if; -- 4096\n', E'end if; -- 4096\n  if p_ff is null and public._bk_locals_on(v_ten, p_booking) then return public._bk_locals_fill(v_ten, p_booking, p_date, p_invoice, p_have); end if; -- 4098\n');
-- ... and checked against it
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', 'v_past uuid;', 'v_past uuid; v_saved boolean;');
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', E'v_past is null; end if; -- 4096\n', E'v_past is null; end if; -- 4096\n  v_saved := p_ff is null and public._bk_locals_on(p_ten, p_booking, v_lock); v_set := v_set or v_saved; -- 4098\n');
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', 'from public._lc_resolve(p_ten, p_party, f.port_id, f.dir, null, f.day, v_agent) q where', 'from (select * from public._lc_resolve(p_ten, p_party, f.port_id, f.dir, null, f.day, v_agent) where not v_saved union all select * from public._bk_locals_agreed(p_ten, p_booking, v_lock) where v_saved) q where', 2);
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', '''agent'', c.by_agent);', '''agent'', c.by_agent) || case when v_saved then jsonb_build_object(''saved'', true) else ''{}'' end;');
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', '''No local charge set for this port''', 'case when v_saved then ''Not in the saved locals of this booking'' else ''No local charge set for this port'' end');
-- of two charges billed as the same invoice item (a late BL of 7 or of 10 days) the one with the line's own name
select pg_temp.swap('public._lc_check(uuid,uuid,uuid,uuid,uuid,jsonb)', 'order by q.currency = l.cur desc limit 1', 'order by v_saved and public._lc_key(q.name) = public._lc_key(l.nm) desc, q.currency = l.cur desc limit 1');
select pg_temp.swap('public._lc_check_texts(uuid)', 'case when (r.z ->> ''own'')::boolean then', 'case when (r.z ->> ''saved'')::boolean then ''the locals saved on this booking'' when (r.z ->> ''own'')::boolean then');

revoke all on function public._bk_local_row(uuid, jsonb), public._bk_locals_start(uuid, uuid), public._bk_locals(uuid, uuid, timestamptz), public._bk_locals_on(uuid, uuid, timestamptz), public._bk_locals_agreed(uuid, uuid, timestamptz), public._bk_locals_fill(uuid, uuid, date, uuid, jsonb), public._bk_locals_shut(uuid) from public, anon, authenticated;
revoke all on function public.booking_locals_get(uuid), public.booking_locals_save(uuid, jsonb, int) from public, anon, authenticated;
grant execute on function public.booking_locals_get(uuid), public.booking_locals_save(uuid, jsonb, int) to authenticated;
notify pgrst, 'reload schema';
