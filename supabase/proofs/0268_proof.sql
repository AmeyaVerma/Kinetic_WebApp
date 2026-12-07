-- name: r2_proof_0268_rolled_back
-- synthetic data first (rolled back with everything)
insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type)
select s.tenant_id, s.id, 'TEST'||g, t from public.ff_shipments s, (values ('7492f114-680a-48f3-a6ed-e95487d7ab92'::uuid, 1, $q$20'$q$),('7492f114-680a-48f3-a6ed-e95487d7ab92'::uuid, 2, $q$20'$q$),('7492f114-680a-48f3-a6ed-e95487d7ab92'::uuid, 3, $q$40'$q$),
 ('e6e273e4-0f79-4e8c-91fc-c0f091ac3a65'::uuid, 11, $q$20'$q$),('e6e273e4-0f79-4e8c-91fc-c0f091ac3a65'::uuid, 12, $q$20'$q$),('e6e273e4-0f79-4e8c-91fc-c0f091ac3a65'::uuid, 13, $q$40' OT$q$),('e6e273e4-0f79-4e8c-91fc-c0f091ac3a65'::uuid, 14, $q$40' OT$q$),('e6e273e4-0f79-4e8c-91fc-c0f091ac3a65'::uuid, 15, $q$40' ref$q$)) v(sid, g, t) where s.id = v.sid;
with l1 as (insert into public.ff_rate_lines (tenant_id, ff_shipment_id, item_name, quantity, unit, currency, sell_rate) select tenant_id, id, 'Ocean freight', 2, $q$20'$q$, 'USD', 100 from public.ff_shipments where id = '7492f114-680a-48f3-a6ed-e95487d7ab92' returning id, tenant_id),
 l2 as (insert into public.ff_rate_lines (tenant_id, ff_shipment_id, item_name, quantity, unit, currency, sell_rate) select tenant_id, id, 'Lump sum', 1, 'NOS', 'USD', 300 from public.ff_shipments where id = '7492f114-680a-48f3-a6ed-e95487d7ab92' returning id, tenant_id)
insert into public.ff_rate_costs (rate_line_id, tenant_id, buy_rate, rebate_rate) select id, tenant_id, 70, 10 from l1 union all select id, tenant_id, 150, 30 from l2;
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2','0137b53c-1264-43df-82ca-938a564fc977','03fa248f-d9df-4be8-b43b-8e43d22c40e2');
-- 0268 (R2, 8 Dec 2026): agent sell, buy and rebate per container type, hidden from everyone without the Sensitive item "rates_agent". Spec section 10.
--  * ff_agent_rates: one row per container type on a booking (rows and quantities are read live from Container info, never typed).
--  * Reads and writes follow rates_agent (View / Edit). Staff requests return no rows: the figures are not in any list, search, CSV, PDF, Reports, DSR or mail
--    because none of those read this table (and the table is not joined to ff_shipments).
--  * Writes go through save_agent_rates() only (conflict warning, History rows, the "check split" flag cleared on edit).
--  * History of changes (ff_agent_rates_audit) is readable with rates_agent only, so Admin only by default.
--  * Data migration: any sell, buy and rebate already saved on a booking's rate lines (ff_rate_lines + ff_rate_costs) is copied into the per-type rows
--    BEFORE the screens stop showing the old Buy / Rebate columns. A total that covers several types is split by container count and flagged "check split".
--    The old tables are left untouched (nothing is deleted).

create table if not exists public.ff_agent_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_type text not null,
  currency text not null default 'USD' check (currency in ('USD', 'INR')),
  sell_rate numeric not null default 0 check (sell_rate >= 0),
  buy_rate numeric not null default 0 check (buy_rate >= 0),
  rebate_rate numeric not null default 0 check (rebate_rate >= 0),
  -- how many containers of this type there were when the rates were last saved: a later change in Container info shows old and new totals
  saved_qty integer not null default 0,
  check_split boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (ff_shipment_id, container_type)
);
create index if not exists ff_agent_rates_ship on public.ff_agent_rates (ff_shipment_id);
alter table public.ff_agent_rates enable row level security;
revoke all on public.ff_agent_rates from anon, authenticated;
grant select on public.ff_agent_rates to authenticated;
drop policy if exists "agent rates read" on public.ff_agent_rates;
create policy "agent rates read" on public.ff_agent_rates for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent')));
-- no insert / update / delete rule: rows are written by save_agent_rates() only

create table if not exists public.ff_agent_rates_audit (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid,
  container_type text,
  field text not null,
  old_value text,
  new_value text,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
alter table public.ff_agent_rates_audit enable row level security;
revoke all on public.ff_agent_rates_audit from anon, authenticated;
grant select on public.ff_agent_rates_audit to authenticated;
drop policy if exists "agent rates audit read" on public.ff_agent_rates_audit;
create policy "agent rates audit read" on public.ff_agent_rates_audit for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.has_sensitive('rates_agent')));

create or replace function public.audit_agent_rates() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values
      (new.tenant_id, new.ff_shipment_id, new.container_type, 'Added', null, new.currency || ' sell ' || new.sell_rate || ', buy ' || new.buy_rate || ', rebate ' || new.rebate_rate);
  elsif tg_op = 'DELETE' then
    insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values
      (old.tenant_id, old.ff_shipment_id, old.container_type, 'Removed', old.currency || ' sell ' || old.sell_rate || ', buy ' || old.buy_rate || ', rebate ' || old.rebate_rate, null);
  else
    if new.sell_rate is distinct from old.sell_rate then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Sell per unit', old.sell_rate::text, new.sell_rate::text); end if;
    if new.buy_rate is distinct from old.buy_rate then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Buy per unit', old.buy_rate::text, new.buy_rate::text); end if;
    if new.rebate_rate is distinct from old.rebate_rate then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Rebate per unit', old.rebate_rate::text, new.rebate_rate::text); end if;
    if new.currency is distinct from old.currency then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Currency', old.currency, new.currency); end if;
    if new.saved_qty is distinct from old.saved_qty then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Containers accepted', old.saved_qty::text, new.saved_qty::text); end if;
    if old.check_split and not new.check_split then insert into public.ff_agent_rates_audit (tenant_id, ff_shipment_id, container_type, field, old_value, new_value) values (new.tenant_id, new.ff_shipment_id, new.container_type, 'Check split', 'flagged', 'cleared'); end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists ff_agent_rates_audit_trg on public.ff_agent_rates;
create trigger ff_agent_rates_audit_trg after insert or update or delete on public.ff_agent_rates for each row execute function public.audit_agent_rates();

-- The date a booking "started": the booking request received date (today the Key-dates value; lifecycle step 1 takes over in R5a), else the creation date.
create or replace function public.booking_request_date(p_ship uuid) returns date
language sql stable security definer set search_path to 'public' as $$
  select coalesce(s.dsr_booking_request_sent, (s.created_at at time zone 'Asia/Kolkata')::date)
    from public.ff_shipments s where s.id = p_ship and s.tenant_id = public.auth_tenant_id()
$$;

-- RKS daily USD rate for a date: that day, else the latest earlier day, else the earliest later day. exact = it was that very day.
create or replace function public.usd_rate_on(p_date date) returns table (rate numeric, rate_date date, exact boolean)
language sql stable security definer set search_path to 'public' as $$
  select x.rate_inr, x.rate_date, x.rate_date = p_date from (
    (select f.rate_inr, f.rate_date from public.fx_rates f where f.tenant_id = public.auth_tenant_id() and f.currency = 'USD' and f.rate_inr > 0 and f.rate_date <= p_date order by f.rate_date desc limit 1)
    union all
    (select f.rate_inr, f.rate_date from public.fx_rates f where f.tenant_id = public.auth_tenant_id() and f.currency = 'USD' and f.rate_inr > 0 and f.rate_date > p_date order by f.rate_date asc limit 1)
  ) x
  order by (x.rate_date <= p_date) desc, abs(x.rate_date - p_date) limit 1
$$;

-- What the Rates tab needs besides the rows: the booking's start date, the USD rate for it, the live container counts by type,
-- and a version stamp for the conflict warning. Counts are not sensitive; the version only goes to people who may see the rates.
create or replace function public.agent_rates_context(p_ship uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_d date; v_fx record; v_types jsonb; v_ver text;
begin
  if not exists (select 1 from public.ff_shipments s where s.id = p_ship and s.tenant_id = v_t) then return null; end if;
  v_d := public.booking_request_date(p_ship);
  select * into v_fx from public.usd_rate_on(v_d);
  select coalesce(jsonb_agg(jsonb_build_object('type', t, 'qty', n) order by t), '[]'::jsonb) into v_types
    from (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type is not null and c.size_type <> '' group by c.size_type) q;
  if public.has_sensitive('rates_agent') then
    select max(r.updated_at)::text into v_ver from public.ff_agent_rates r where r.ff_shipment_id = p_ship;
  end if;
  return jsonb_build_object('request_date', v_d, 'fx_rate', v_fx.rate, 'fx_date', v_fx.rate_date, 'fx_exact', v_fx.exact, 'types', v_types, 'version', v_ver);
end $$;

-- Saves every row of a booking's Agent rates in one go. p_rows = [{container_type, currency, sell_rate, buy_rate, rebate_rate}].
-- p_expected = the version the screen loaded: if someone saved since, nothing is written (no silent overwrite).
create or replace function public.save_agent_rates(p_ship uuid, p_rows jsonb, p_expected text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r jsonb; v_type text; v_cur text; v_old record; v_qty int; v_new boolean;
begin
  if not public.has_sensitive('rates_agent', true) then raise exception 'You cannot change the agent rates.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments s where s.id = p_ship and s.tenant_id = v_t and public.is_rks_tenant(s.tenant_id)) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  select max(updated_at)::text into v_cur from public.ff_agent_rates where ff_shipment_id = p_ship;
  if v_cur is distinct from p_expected then raise exception 'Someone saved these agent rates since you opened them. Reload the booking and apply your change again.' using errcode = 'serialization_failure'; end if;
  delete from public.ff_agent_rates where ff_shipment_id = p_ship and container_type not in (select x->>'container_type' from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) x);
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_type := nullif(trim(r->>'container_type'), '');
    if v_type is null then continue; end if;
    if coalesce(r->>'currency', 'USD') not in ('USD', 'INR') then raise exception 'Currency must be USD or INR.' using errcode = 'check_violation'; end if;
    select count(*) into v_qty from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = v_type;
    select * into v_old from public.ff_agent_rates where ff_shipment_id = p_ship and container_type = v_type;
    v_new := not found;
    insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split)
    values (v_t, p_ship, v_type, coalesce(r->>'currency', 'USD'), coalesce((r->>'sell_rate')::numeric, 0), coalesce((r->>'buy_rate')::numeric, 0), coalesce((r->>'rebate_rate')::numeric, 0), v_qty, false)
    on conflict (ff_shipment_id, container_type) do update
      set currency = excluded.currency, sell_rate = excluded.sell_rate, buy_rate = excluded.buy_rate, rebate_rate = excluded.rebate_rate,
          saved_qty = excluded.saved_qty,
          check_split = case when (ff_agent_rates.currency, ff_agent_rates.sell_rate, ff_agent_rates.buy_rate, ff_agent_rates.rebate_rate)
                               is distinct from (excluded.currency, excluded.sell_rate, excluded.buy_rate, excluded.rebate_rate) then false else ff_agent_rates.check_split end,
          updated_at = case when (ff_agent_rates.currency, ff_agent_rates.sell_rate, ff_agent_rates.buy_rate, ff_agent_rates.rebate_rate, ff_agent_rates.saved_qty, ff_agent_rates.check_split)
                              is distinct from (excluded.currency, excluded.sell_rate, excluded.buy_rate, excluded.rebate_rate, excluded.saved_qty, false) then now() else ff_agent_rates.updated_at end;
  end loop;
end $$;

-- DATA MIGRATION: old Sell / Buy / Rebate on rate lines -> per container type. Rows of a line whose Unit is a container type of the booking go straight in
-- (per-unit figures add up when several lines share a type). A line whose Unit is anything else (NOS, SET ...) is a total: it is split by container count and flagged.
do $$
declare l record; c record; v_n int; v_tot int; v_pu numeric; v_sell numeric; v_buy numeric; v_reb numeric; v_skipped int := 0; v_moved int := 0;
begin
  for l in
    select rl.id, rl.tenant_id, rl.ff_shipment_id, rl.quantity, rl.unit, rl.currency, rl.sell_rate, coalesce(rc.buy_rate, 0) buy_rate, coalesce(rc.rebate_rate, 0) rebate_rate
      from public.ff_rate_lines rl
      join public.ff_shipments s on s.id = rl.ff_shipment_id and public.is_rks_tenant(s.tenant_id)
      left join public.ff_rate_costs rc on rc.rate_line_id = rl.id
     where rl.sell_rate > 0 or coalesce(rc.buy_rate, 0) > 0 or coalesce(rc.rebate_rate, 0) > 0
  loop
    select count(*) into v_tot from public.ff_containers where ff_shipment_id = l.ff_shipment_id and size_type is not null and size_type <> '';
    if v_tot = 0 then v_skipped := v_skipped + 1; continue; end if;
    if exists (select 1 from public.ff_containers where ff_shipment_id = l.ff_shipment_id and size_type = l.unit) then
      -- per-unit line for a type on the booking
      insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split)
      values (l.tenant_id, l.ff_shipment_id, l.unit, l.currency, l.sell_rate, l.buy_rate, l.rebate_rate, (select count(*) from public.ff_containers where ff_shipment_id = l.ff_shipment_id and size_type = l.unit), false)
      on conflict (ff_shipment_id, container_type) do update
        set sell_rate = ff_agent_rates.sell_rate + excluded.sell_rate, buy_rate = ff_agent_rates.buy_rate + excluded.buy_rate, rebate_rate = ff_agent_rates.rebate_rate + excluded.rebate_rate,
            check_split = ff_agent_rates.check_split or ff_agent_rates.currency <> excluded.currency;
      v_moved := v_moved + 1;
    else
      -- one total for several types: split by container count, flagged for Admin
      v_sell := l.quantity * l.sell_rate / v_tot; v_buy := l.quantity * l.buy_rate / v_tot; v_reb := l.quantity * l.rebate_rate / v_tot;
      for c in select size_type t, count(*) n from public.ff_containers where ff_shipment_id = l.ff_shipment_id and size_type is not null and size_type <> '' group by size_type loop
        insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split)
        values (l.tenant_id, l.ff_shipment_id, c.t, l.currency, round(v_sell, 2), round(v_buy, 2), round(v_reb, 2), c.n, true)
        on conflict (ff_shipment_id, container_type) do update
          set sell_rate = ff_agent_rates.sell_rate + excluded.sell_rate, buy_rate = ff_agent_rates.buy_rate + excluded.buy_rate, rebate_rate = ff_agent_rates.rebate_rate + excluded.rebate_rate, check_split = true;
      end loop;
      v_moved := v_moved + 1;
    end if;
  end loop;
  raise notice 'agent rates migration: % old rate lines moved, % skipped (booking has no containers)', v_moved, v_skipped;
end $$;

-- Grants: signed-in people only
do $$
declare f text;
begin
  foreach f in array array['booking_request_date(uuid)', 'usd_rate_on(date)', 'agent_rates_context(uuid)', 'save_agent_rates(uuid,jsonb,text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;


do $proof$
declare out text[] := '{}'; v jsonb; n int; ver text; e text; x numeric;
  b1 uuid := '7492f114-680a-48f3-a6ed-e95487d7ab92'; b2 uuid := 'e6e273e4-0f79-4e8c-91fc-c0f091ac3a65';
  kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}'; chitra text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}'; ameya text := '{"sub":"03fa248f-d9df-4be8-b43b-8e43d22c40e2","role":"authenticated"}';
  r record;
begin
  -- 1 data migration (as postgres)
  for r in select container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty, check_split from public.ff_agent_rates where ff_shipment_id = b1 order by 1 loop
    out := out || format('MIGRATED b1 %s %s sell %s buy %s rebate %s qty %s split %s', r.container_type, r.currency, r.sell_rate, r.buy_rate, r.rebate_rate, r.saved_qty, r.check_split);
  end loop;
  -- 2 Admin (kam)
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  select count(*) into n from public.ff_agent_rates where ff_shipment_id = b1; out := out || 'ADMIN kam sees b1 rows: ' || n;
  v := public.agent_rates_context(b2); ver := v->>'version'; out := out || 'ADMIN context b2: ' || v::text;
  perform public.save_agent_rates(b2, jsonb_build_array(
    jsonb_build_object('container_type', $q$20'$q$, 'currency','USD','sell_rate',200,'buy_rate',150,'rebate_rate',30),
    jsonb_build_object('container_type', $q$40' OT$q$, 'currency','USD','sell_rate',400,'buy_rate',300,'rebate_rate',60),
    jsonb_build_object('container_type', $q$40' ref$q$, 'currency','USD','sell_rate',600,'buy_rate',500,'rebate_rate',80)), ver);
  select sum(r2.rebate_rate * (select count(*) from public.ff_containers c where c.ff_shipment_id = r2.ff_shipment_id and c.size_type = r2.container_type)) into x from public.ff_agent_rates r2 where r2.ff_shipment_id = b2;
  out := out || 'ADMIN example rebate total (expect 260): ' || x;
  select count(*) into n from public.ff_agent_rates_audit where ff_shipment_id = b2; out := out || 'ADMIN history rows for b2 (expect 3 Added): ' || n;
  begin perform public.save_agent_rates(b2, '[]'::jsonb, ver); out := out || 'STALE SAVE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || 'STALE SAVE refused: ' || e; end;
  -- an edit clears check split only on the edited row
  v := public.agent_rates_context(b1); ver := v->>'version';
  perform public.save_agent_rates(b1, jsonb_build_array(
    jsonb_build_object('container_type', $q$20'$q$, 'currency','USD','sell_rate',200,'buy_rate',120,'rebate_rate',20),
    jsonb_build_object('container_type', $q$40'$q$, 'currency','USD','sell_rate',150,'buy_rate',50,'rebate_rate',10)), ver);
  select string_agg(container_type||':'||check_split, ', ' order by container_type) into e from public.ff_agent_rates where ff_shipment_id = b1; out := out || 'ADMIN after edit of 40 only, flags: ' || e;
  -- 3 Chitra
  reset role; set local role authenticated; perform set_config('request.jwt.claims', chitra, true);
  select count(*) into n from public.ff_agent_rates; out := out || 'CHITRA rows visible (expect 0): ' || n;
  select count(*) into n from public.ff_agent_rates_audit; out := out || 'CHITRA history rows visible (expect 0): ' || n;
  v := public.agent_rates_context(b2); out := out || 'CHITRA context version (expect null) : ' || coalesce(v->>'version', 'null') || ' types ' || (v->'types')::text;
  begin perform public.save_agent_rates(b2, '[]'::jsonb, null); out := out || 'CHITRA SAVE WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || 'CHITRA save refused: ' || e; end;
  begin insert into public.ff_agent_rates (ff_shipment_id, container_type) values (b2, 'x'); out := out || 'CHITRA INSERT WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || 'CHITRA direct insert refused: ' || e; end;
  -- 4 second real Admin (ameya) keeps full access
  reset role; set local role authenticated; perform set_config('request.jwt.claims', ameya, true);
  select count(*) into n from public.ff_agent_rates; out := out || 'ADMIN ameya rows visible: ' || n;
  -- 5 fx
  reset role; select rate::text || ' on ' || rate_date || ' exact ' || exact into e from public.usd_rate_on('2026-09-01'); out := out || 'FX for 2026-09-01: ' || coalesce(e, 'none');
  raise exception 'PROOF_RESULT:%', array_to_string(out, E'\n');
end $proof$;
