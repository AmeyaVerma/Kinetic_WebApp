-- A second run stops here and changes nothing; 3601_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3601 and signature = '(done)') then raise exception '3601 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3601 · Local charges: what the page and the customer's tab read and save (Admins; see 3600 for the rights)
--
-- * lc_ports_list, lc_port_set, lc_ports_add_used: the ports we serve. "Add ports used by our bookings" takes, for freight, the port where we bill locals
--   (POL of an export, POD of an import), and for NVOCC both ends, as on the approved mockup. A port written on a booking that is not in the sea port
--   master is named back, never added by guess.
-- * lc_sheet: one port, one direction, one day, standard or one customer. lc_history: every row ever saved, with who and when.
-- * lc_save: only what changed is written. A stamp of what the person had open refuses the save when somebody else saved meanwhile. lc_save_many: the Excel
--   file, all or nothing. lc_editing_mark: "is being changed by ... now".
-- * lc_agreement_diffs: Kinetic only, Admins only: the agent agreement of that port against the local charge of the same name.
-- Undo: 3601_undo.sql

create or replace function public._lc_stamp(p_ten uuid, p_port uuid, p_dir text, p_party uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select count(*) || '/' || coalesce(max(r.created_at)::text, '') from public.lc_rates r
   where r.tenant_id = p_ten and r.port_id = p_port and r.direction = p_dir and r.party_id is not distinct from p_party $$;

/* a charge as [{type, amount}] for the screen */
create or replace function public.lc_sheet(p_port uuid, p_dir text, p_date date default null, p_party uuid default null) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view(); v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date); v_port public.sea_ports%rowtype; v_rows jsonb; v_types jsonb; v_cust jsonb; v_from date; v_next date; v_until date; v_last jsonb;
begin
  if p_dir not in ('Export', 'Import') then raise exception 'Choose Export or Import.' using errcode = 'restrict_violation'; end if;
  select * into v_port from public.sea_ports where id = p_port and tenant_id = v_ten;
  if not found then raise exception 'That port is not in the sea port master.' using errcode = 'no_data_found'; end if;
  if p_party is not null and not exists (select 1 from public.parties where id = p_party and tenant_id = v_ten) then raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  with x as (select * from public._lc_resolve(v_ten, p_party, p_port, p_dir, null, v_day))
  select coalesce(jsonb_agg(z.j order by z.s, z.n), '[]') into v_rows from (
    select min(x.sort) s, min(x.name) n, jsonb_build_object('charge_id', x.charge_id, 'name', min(x.name), 'item_id', min(x.item_id::text), 'sac', min(x.sac), 'gst', min(x.gst), 'per', min(x.per),
             'currency', coalesce(min(x.currency) filter (where x.own), min(x.currency)), -- his own rate and the standard one beside it may be in two currencies: type_cur says it per type
             'type_cur', coalesce(jsonb_object_agg(x.type_id, x.currency) filter (where x.type_id is not null), '{}'), 'amount', max(x.amount) filter (where x.type_id is null), 'amounts', coalesce(jsonb_object_agg(x.type_id, x.amount) filter (where x.type_id is not null), '{}'),
             'own', bool_or(x.own), 'own_types', coalesce(jsonb_agg(x.type_id) filter (where x.own and x.type_id is not null), '[]'), 'own_from', max(x.valid_from) filter (where x.own), 'own_to', max(x.valid_to) filter (where x.own),
             'std_amount', max(x.std_amount) filter (where x.type_id is null), 'std_currency', min(x.std_currency),
             'std_amounts', coalesce(jsonb_object_agg(x.type_id, x.std_amount) filter (where x.type_id is not null and x.std_amount is not null), '{}')) j
      from x group by x.charge_id) z;
  -- every type that has a rate on that day (the others are added with "+ Container type")
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.category <> 'Dry', c.size_ft, c.name), '[]') into v_types from public.container_types c
   where c.tenant_id = v_ten and c.id in (select r.type_id from public._lc_resolve(v_ten, p_party, p_port, p_dir, null, v_day) r where r.type_id is not null);
  select max(r.valid_from) filter (where r.valid_from <= v_day), min(r.valid_from) filter (where r.valid_from > v_day) into v_from, v_next
    from public.lc_rates r where r.tenant_id = v_ten and r.port_id = p_port and r.direction = p_dir and r.party_id is not distinct from p_party and r.replaced_at is null;
  -- the last day before anything on this sheet changes, standard or his own: a PDF never promises a rate longer than that
  select min(r.valid_from) - 1 into v_until from public.lc_rates r where r.tenant_id = v_ten and r.port_id = p_port and r.direction = p_dir and (r.party_id is null or r.party_id = p_party) and r.replaced_at is null and r.valid_from > v_day;
  select jsonb_build_object('by', r.created_by_name, 'at', r.created_at) into v_last from public.lc_rates r
   where r.tenant_id = v_ten and r.port_id = p_port and r.direction = p_dir and r.party_id is not distinct from p_party order by r.created_at desc limit 1;
  if p_party is null then
    select coalesce(jsonb_agg(jsonb_build_object('party_id', q.party_id, 'name', q.nm, 'charges', q.ch, 'from', q.f, 'to', q.t, 'later', q.later) order by q.nm), '[]') into v_cust from (
      select r.party_id, coalesce(nullif(p.display_name, ''), p.legal_name) nm, string_agg(distinct coalesce(i.name, c.name), ', ') ch, min(r.valid_from) f, max(r.valid_to) t, bool_and(r.valid_from > v_day) later
        from (select distinct on (a.party_id, a.charge_id) a.* from public.lc_rates a where a.tenant_id = v_ten and a.port_id = p_port and a.direction = p_dir and a.party_id is not null and a.replaced_at is null
               order by a.party_id, a.charge_id, a.valid_from <= v_day desc, case when a.valid_from <= v_day then a.valid_from end desc, a.valid_from) r
        join public.parties p on p.id = r.party_id join public.lc_charges c on c.id = r.charge_id left join public.invoice_items i on i.id = public._lc_item(v_ten, c.item_id, c.name)
       where not r.removed and (r.valid_to is null or r.valid_to >= v_day) group by r.party_id, p.display_name, p.legal_name) q;
  end if;
  return jsonb_build_object('port', jsonb_build_object('id', v_port.id, 'name', v_port.name, 'code', v_port.code), 'dir', p_dir, 'date', v_day, 'types', v_types, 'rows', v_rows, 'from', v_from, 'next', v_next, 'until', v_until,
    'customers', coalesce(v_cust, '[]'), 'stamp', public._lc_stamp(v_ten, p_port, p_dir, p_party), 'last', v_last, 'can_edit', public.is_admin());
end $$;

create or replace function public.lc_ports_list() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'code', p.code, 'country', p.country, 'export', x.e, 'import', x.i) order by p.name) from public.lc_ports l join public.sea_ports p on p.id = l.port_id
    cross join lateral (select count(distinct r.charge_id) filter (where r.direction = 'Export') e, count(distinct r.charge_id) filter (where r.direction = 'Import') i from
      (select distinct on (z.direction, z.charge_id) z.* from public.lc_rates z where z.tenant_id = v_ten and z.port_id = p.id and z.party_id is null and z.replaced_at is null
         and z.valid_from <= (now() at time zone 'Asia/Kolkata')::date order by z.direction, z.charge_id, z.valid_from desc) r where not r.removed) x
    where l.tenant_id = v_ten and l.active), '[]');
end $$;

create or replace function public.lc_port_set(p_port uuid, p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_edit();
begin
  if not exists (select 1 from public.sea_ports where id = p_port and tenant_id = v_ten and pending_by is null) then raise exception 'That port is not in the sea port master.' using errcode = 'no_data_found'; end if;
  insert into public.lc_ports (tenant_id, port_id, active) values (v_ten, p_port, p_on) on conflict (tenant_id, port_id) do update set active = excluded.active where lc_ports.active is distinct from excluded.active;
end $$;

create or replace function public._lc_ports_used(p_ten uuid) returns table (port_id uuid, written text, n int) language sql stable security definer set search_path to 'public' as $$
  with u as (
    select case when s.booking_type = 'Export' then coalesce(s.port_of_loading_id, s.origin_port_id) else s.destination_port_id end id,
           case when s.booking_type = 'Export' then coalesce(nullif(btrim(s.port_of_loading), ''), s.origin) else s.destination end t
      from public.ff_shipments s where s.tenant_id = p_ten and s.deleted_at is null and s.cancelled_at is null and not coalesce(s.is_test, false) and coalesce(s.mode, 'Sea FCL') like 'Sea%'
    union all
    select case when e.k = 1 then v.pol_port_id else v.pod_port_id end, case when e.k = 1 then b.pol else b.pod end
      from public.bookings b left join public.vessel_voyages v on v.id = b.voyage_id cross join (values (1), (2)) e(k)
     where b.tenant_id = p_ten and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not coalesce(b.is_test, false))
  select z.id, case when z.id is null then z.t end, count(*)::int from (select public._lc_port_own(p_ten, u.id, u.t) id, upper(nullif(btrim(u.t), '')) t from u) z
   where z.id is not null or z.t is not null group by 1, 2 $$;
create or replace function public.lc_ports_add_used() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_edit(); v_new text[]; v_unknown text[];
begin
  with a as (insert into public.lc_ports (tenant_id, port_id) select distinct v_ten, u.port_id from public._lc_ports_used(v_ten) u join public.sea_ports p on p.id = u.port_id and p.pending_by is null where u.port_id is not null
             on conflict (tenant_id, port_id) do nothing returning port_id)
  select array_agg(p.name order by p.name) into v_new from a join public.sea_ports p on p.id = a.port_id;
  select array_agg(initcap(u.written) order by u.written) into v_unknown from public._lc_ports_used(v_ten) u where u.port_id is null;
  return jsonb_build_object('added', to_jsonb(coalesce(v_new, '{}')), 'unknown', to_jsonb(coalesce(v_unknown, '{}')));
end $$;

/* p: {port_id, direction, party_id, valid_from, valid_to, stamp, rows: [{charge_id, item_id, name, sac, gst, per, currency, amount, amounts, sort, removed}]}; returns how many rows were written */
create or replace function public.lc_save(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_ten uuid := public._lc_edit(); v_port uuid := nullif(p ->> 'port_id', '')::uuid; v_dir text := p ->> 'direction'; v_party uuid := nullif(p ->> 'party_id', '')::uuid;
  v_from date := nullif(p ->> 'valid_from', '')::date; v_to date := nullif(p ->> 'valid_to', '')::date; v_me text; r jsonb; k record; v_ch uuid; v_item uuid; v_name text; v_per text; v_cur text; v_amt numeric; v_amts jsonb;
  v_rem boolean; o public.lc_rates%rowtype; i int := 0; n int := 0; v_who text; v_seen uuid[] := '{}'; v_sort int; v_gst numeric;
begin
  if v_dir is null or v_dir not in ('Export', 'Import') then raise exception 'Choose Export or Import.' using errcode = 'restrict_violation'; end if;
  if v_port is null or not exists (select 1 from public.lc_ports where tenant_id = v_ten and port_id = v_port and active) then raise exception 'Add this port to the ports we serve first.' using errcode = 'restrict_violation'; end if;
  if v_party is not null and not exists (select 1 from public.parties where id = v_party and tenant_id = v_ten and merged_into is null) then raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  if v_from is null then raise exception 'Choose the date these rates start.' using errcode = 'restrict_violation'; end if;
  if v_to is not null and v_party is null then raise exception 'Standard rates run until they are changed. An end date is for a customer''s own rates.' using errcode = 'restrict_violation'; end if;
  if v_to < v_from then raise exception 'The end date is before the start date.' using errcode = 'restrict_violation'; end if;
  if jsonb_typeof(p -> 'rows') is distinct from 'array' then raise exception 'Nothing to save.' using errcode = 'restrict_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('lc:' || v_ten || v_port || v_dir || coalesce(v_party::text, ''), 0));
  if p ? 'stamp' and p ->> 'stamp' is distinct from public._lc_stamp(v_ten, v_port, v_dir, v_party) then
    select x.created_by_name || ' at ' || to_char(x.created_at at time zone 'Asia/Kolkata', 'HH24:MI, DD/MM/YYYY') into v_who from public.lc_rates x
     where x.tenant_id = v_ten and x.port_id = v_port and x.direction = v_dir and x.party_id is not distinct from v_party order by x.created_at desc limit 1;
    raise exception 'These rates were saved by % after you opened them. Yours are not saved. Open them again to see the change.', coalesce(v_who, 'somebody else') using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  for r in select * from jsonb_array_elements(p -> 'rows') loop
    i := i + 1; v_item := null;
    v_name := btrim(regexp_replace(coalesce(r ->> 'name', ''), '\s+', ' ', 'g')); v_ch := nullif(r ->> 'charge_id', '')::uuid; v_rem := coalesce((r ->> 'removed')::boolean, false);
    if v_ch is not null then
      select coalesce((select x.name from public.invoice_items x where x.id = c.item_id), c.name) into v_name from public.lc_charges c where c.id = v_ch and c.tenant_id = v_ten;
      if not found then raise exception 'Row %: that charge does not exist.', i using errcode = 'no_data_found'; end if;
    else
      if v_name = '' then raise exception 'Row %: choose the charge.', i using errcode = 'restrict_violation'; end if;
      if v_name ~* '\m(OCEAN|SEA|AIR) ?FREIGHT\M' then raise exception '% is freight, not a local charge. Freight sell is on the booking.', v_name using errcode = 'restrict_violation'; end if;
      v_item := public._lc_item(v_ten, nullif(r ->> 'item_id', '')::uuid, v_name);
      if v_item is null and public.is_rks_tenant(v_ten) then
        raise exception '"%" is not in the Invoice items list. Pick the charge from the list, or add it to the list first.', v_name using errcode = 'restrict_violation'; end if;
      if v_item is not null then select x.name into v_name from public.invoice_items x where x.id = v_item; end if;
      v_gst := coalesce(nullif(r ->> 'gst', '')::numeric, 18);
      if v_gst < 0 or v_gst > 100 then raise exception '%: GST %% must be from 0 to 100.', v_name using errcode = 'restrict_violation'; end if;
      select c.id into v_ch from public.lc_charges c where c.tenant_id = v_ten and (c.item_id = v_item or public._bl_tight(c.name) = public._bl_tight(v_name) or (v_item is null and c.item_id is null and public._lc_key(c.name) = public._lc_key(v_name))) order by c.item_id = v_item desc nulls last limit 1;
      if v_ch is null then insert into public.lc_charges (tenant_id, name, item_id, sac, gst_rate) values (v_ten, v_name, v_item, nullif(btrim(r ->> 'sac'), ''), v_gst) returning id into v_ch;
      elsif v_item is not null then update public.lc_charges set item_id = v_item where id = v_ch and item_id is null; end if;
    end if;
    if v_ch = any (v_seen) then raise exception '% is on the list twice.', v_name using errcode = 'restrict_violation'; end if;
    v_seen := v_seen || v_ch;
    v_per := lower(coalesce(nullif(r ->> 'per', ''), 'container')); v_cur := upper(coalesce(nullif(r ->> 'currency', ''), 'INR')); v_amts := '{}'; v_amt := null;
    if v_per not in ('container', 'bl', 'shipment') then raise exception '%: choose per container, per BL or per shipment.', v_name using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from public.currencies where tenant_id = v_ten and code = v_cur and active) then raise exception '%: currency % is not switched on for this company.', v_name, v_cur using errcode = 'restrict_violation'; end if;
    if not v_rem then
      if v_per = 'container' then
        for k in select key, value from jsonb_each_text(coalesce(r -> 'amounts', '{}')) where nullif(btrim(value), '') is not null loop
          if not exists (select 1 from public.container_types c where c.id = k.key::uuid and c.tenant_id = v_ten) then raise exception '%: that container type is not in the list.', v_name using errcode = 'no_data_found'; end if;
          v_amts := v_amts || jsonb_build_object(k.key, round(k.value::numeric, 2));
        end loop;
      else v_amt := round(nullif(btrim(r ->> 'amount'), '')::numeric, 2); end if;
      if v_amts = '{}' and v_amt is null then
        if v_party is null then raise exception '%: type a rate, or remove the charge.', v_name using errcode = 'restrict_violation'; end if;
        v_rem := true; -- no rate of his own left: back to the standard one
      end if;
      if coalesce(v_amt, 0) < 0 or coalesce(v_amt, 0) >= 1e9 or exists (select 1 from jsonb_each_text(v_amts) z where z.value::numeric < 0 or z.value::numeric >= 1e9) then raise exception '%: a rate cannot be below zero.', v_name using errcode = 'restrict_violation'; end if;
      if v_party is null and (v_amt = 0 or exists (select 1 from jsonb_each_text(v_amts) z where z.value::numeric = 0)) then raise exception '%: 0 is not a rate. Leave it empty where there is no charge.', v_name using errcode = 'restrict_violation'; end if;
    end if;
    -- what stands on that day already
    select * into o from public.lc_rates x where x.tenant_id = v_ten and x.port_id = v_port and x.direction = v_dir and x.party_id is not distinct from v_party and x.charge_id = v_ch and x.replaced_at is null and x.valid_from <= v_from
     order by x.valid_from desc limit 1;
    v_sort := coalesce(nullif(r ->> 'sort', '')::int, o.sort, (select coalesce(max(x.sort), 0) + 1 from public.lc_rates x where x.tenant_id = v_ten and x.port_id = v_port and x.direction = v_dir
      and x.party_id is not distinct from v_party and x.replaced_at is null)); -- a new charge goes to the end
    if o.id is null and v_rem then continue; end if;
    if o.id is not null and o.removed = v_rem and (v_rem or (o.per = v_per and o.currency = v_cur and o.amount is not distinct from v_amt and o.amounts = v_amts and o.valid_to is not distinct from v_to
         and (v_party is not null or not (r ? 'sort') or o.sort = v_sort))) then continue; end if;
    if o.valid_from = v_from then update public.lc_rates set replaced_at = clock_timestamp() where id = o.id; end if;
    insert into public.lc_rates (tenant_id, port_id, direction, party_id, charge_id, per, currency, amount, amounts, sort, valid_from, valid_to, removed, created_by_name)
    values (v_ten, v_port, v_dir, v_party, v_ch, v_per, v_cur, case when v_rem then null else v_amt end, case when v_rem then '{}' else v_amts end, v_sort, v_from, v_to, v_rem, v_me);
    n := n + 1;
  end loop;
  delete from public.lc_editing where user_id = auth.uid() and tenant_id = v_ten;
  return jsonb_build_object('saved', n, 'next', (select min(x.valid_from) from public.lc_rates x where x.tenant_id = v_ten and x.port_id = v_port and x.direction = v_dir and x.party_id is not distinct from v_party and x.replaced_at is null
                                                    and x.valid_from > v_from and x.charge_id = any (v_seen)));
end $$;

create or replace function public.lc_save_many(p jsonb) returns int language plpgsql security definer set search_path to 'public' as $$
declare r jsonb; n int := 0;
begin
  perform public._lc_edit();
  for r in select * from jsonb_array_elements(p) loop n := n + (public.lc_save(r) ->> 'saved')::int; end loop;
  return n;
end $$;

create or replace function public.lc_history(p_port uuid, p_dir text, p_party uuid default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view();
begin
  return coalesce((select jsonb_agg(z.j order by date_trunc('second', z.c) desc, z.s) from (
    select r.created_at c, r.sort s, jsonb_build_object('id', r.id, 'name', coalesce(i.name, c.name), 'per', r.per, 'currency', r.currency, 'amount', r.amount, 'removed', r.removed, 'from', r.valid_from, 'to', r.valid_to, 'by', r.created_by_name, 'at', r.created_at,
             'replaced', r.replaced_at is not null, 'amounts', (select coalesce(jsonb_agg(jsonb_build_object('type', t.name, 'amount', a.value::numeric) order by t.category <> 'Dry', t.size_ft, t.name), '[]') from jsonb_each_text(r.amounts) a join public.container_types t on t.id = a.key::uuid)) j
      from public.lc_rates r join public.lc_charges c on c.id = r.charge_id left join public.invoice_items i on i.id = c.item_id
     where r.tenant_id = v_ten and r.port_id = p_port and r.direction = p_dir and r.party_id is not distinct from p_party order by r.created_at desc limit 400) z), '[]');
end $$;

/* says who else has the same sheet open for editing; marks it as mine otherwise */
create or replace function public.lc_editing_mark(p_port uuid, p_dir text, p_party uuid default null, p_done boolean default false) returns text language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_edit(); v_s text := v_ten || '/' || p_port || '/' || p_dir || '/' || coalesce(p_party::text, ''); o public.lc_editing%rowtype;
begin
  if p_done then delete from public.lc_editing where scope = v_s and user_id = auth.uid(); return null; end if;
  select * into o from public.lc_editing where scope = v_s for update;
  if found and o.user_id <> auth.uid() and o.at > now() - interval '3 minutes' then return o.name; end if;
  insert into public.lc_editing (scope, tenant_id, user_id, name, at) values (v_s, v_ten, auth.uid(), (select name from public.profiles where id = auth.uid()), now())
    on conflict (scope) do update set user_id = excluded.user_id, name = excluded.name, at = excluded.at;
  return null;
end $$;

/* a customer's own rates, all ports: which ports to open on his tab */
create or replace function public.lc_customer(p_party uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view(); p public.parties%rowtype;
begin
  select * into p from public.parties where id = p_party and tenant_id = v_ten;
  if not found then raise exception 'That customer does not exist.' using errcode = 'no_data_found'; end if;
  return jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.display_name, ''), p.legal_name), 'email', p.email, 'phone', p.phone,
    'own', (select coalesce(jsonb_agg(distinct jsonb_build_object('port_id', r.port_id, 'dir', r.direction)), '[]') from public.lc_rates r where r.tenant_id = v_ten and r.party_id = p_party and r.replaced_at is null and not r.removed
              and (r.valid_to is null or r.valid_to >= (now() at time zone 'Asia/Kolkata')::date)),
    'used', (select coalesce(jsonb_agg(jsonb_build_object('port_id', u.id, 'dir', u.d, 'n', u.n) order by u.n desc), '[]') from (
       select z.id, z.d, count(*) n from (
         select public._lc_port_own(v_ten, case when s.booking_type = 'Export' then coalesce(s.port_of_loading_id, s.origin_port_id) else s.destination_port_id end, case when s.booking_type = 'Export' then coalesce(s.port_of_loading, s.origin) else s.destination end) id, s.booking_type d from public.ff_shipments s where s.tenant_id = v_ten and s.booking_party_id = p_party and s.deleted_at is null
         union all select public._lc_port(v_ten, case when b.direction = 'Export' then b.pol else b.pod end), b.direction from public.bookings b where b.tenant_id = v_ten and b.booking_party_id = p_party::text) z
        where z.id is not null and z.d in ('Export', 'Import') group by 1, 2) u));
end $$;

/* Kinetic: what the agent agreement of this port says for the same charge (24 Dec gap list; the agreement holds who shares it, this page what the customer pays) */
create or replace function public.lc_agreement_diffs(p_port uuid, p_dir text, p_date date default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public._lc_view(); v_day date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not public.is_admin() or public.is_rks_tenant(v_ten) then return '[]'; end if;
  return coalesce((
    with a as (
      select g.ref, g.agent_id, h.charge_name, h.currency, to_jsonb(h) j from public.kl_agency_agreements g join public.kl_agency_agreement_charges h on h.agreement_id = g.id
       where g.tenant_id = v_ten and g.status = 'active' and g.valid_from <= v_day and (g.valid_to is null or g.valid_to >= v_day) and public._lc_port(v_ten, g.port) = p_port
         and coalesce(to_jsonb(h) ->> 'direction', p_dir) = p_dir),
    z as (
      select a.*, r.name, r.currency rc, r.amount, t.name tn, case when r.per <> 'container' then (a.j ->> 'rate_bl')::numeric when t.size_ft = 20 then (a.j ->> 'rate_20')::numeric when t.size_ft >= 40 then (a.j ->> 'rate_40')::numeric end ar
        from a join public._lc_resolve(v_ten, null, p_port, p_dir, null, v_day) r on public._lc_key(r.name) = public._lc_key(a.charge_name)
        left join public.container_types t on t.id = r.type_id)
    select jsonb_agg(jsonb_build_object('ref', z.ref, 'agent', (select g.name from public.agents g where g.id = z.agent_id), 'charge', z.name, 'type', z.tn, 'ours', z.rc || ' ' || public._inr_text(z.amount), 'theirs', z.currency || ' ' || public._inr_text(z.ar)) order by z.name, z.tn)
      from z where z.ar is not null and (z.rc <> z.currency or abs(z.ar - z.amount) >= 0.01)), '[]');
end $$;

do $$ declare f text; begin
  foreach f in array array['_lc_stamp(uuid,uuid,text,uuid)', '_lc_ports_used(uuid)'] loop execute 'revoke all on function public.' || f || ' from public, anon, authenticated'; end loop;
  foreach f in array array['lc_sheet(uuid,text,date,uuid)', 'lc_ports_list()', 'lc_port_set(uuid,boolean)', 'lc_ports_add_used()', 'lc_save(jsonb)', 'lc_save_many(jsonb)', 'lc_history(uuid,text,uuid)', 'lc_editing_mark(uuid,text,uuid,boolean)',
                           'lc_customer(uuid)', 'lc_agreement_diffs(uuid,text,date)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon'; execute 'grant execute on function public.' || f || ' to authenticated'; end loop;
end $$;

insert into public._functions_before (migration, signature, body) values (3601, '(done)', 'select 1');
