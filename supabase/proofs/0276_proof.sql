-- name: 0276_proof
-- Proof for 0276, rolled back. The migration body runs first, then the checks as Admin (Siddharth), Finance (Sudarshan) and Chitra's role (documentation).

-- A ----------------------------------------------------------------------------------------------------------------------------------
create or replace function public.sensitive_items() returns table (item text, module text, label text, follows text, admin_locked boolean)
language sql immutable as $$
  select * from (values
    ('rates_agent', 'Bookings > Rates', 'Agent sell, buy, rebate', null::text, false),
    ('rates_profit', 'Bookings > Rates', 'Profit figures', null, false),
    ('rates_customer', 'Bookings > Rates', 'Customer-facing rate lines and other Rates content', 'rates', false),
    ('lifecycle_invoice_steps', 'Bookings > Lifecycle', 'Invoice steps (import 19 to 23, export 16 to 20)', 'accounts', false),
    ('invoicing_amounts', 'Invoicing', 'Invoice amounts, payment proof, UTR', 'accounts', false),
    ('agents_agreement', 'Agents', 'Agreement & charges, detention slab rates', null, false),
    ('agents_soa', 'Agents', 'SOA tab', null, true),
    ('settings_invoice_identity', 'Settings', 'Invoice identity (address, LUT, bank, account number, IFSC, terms and conditions)', null, false),
    ('settings_zoho', 'Settings', 'Zoho connection (client ID, client secret, grant code)', null, false),
    ('reports_finance', 'Reports', 'Gross profit, Receivables, Overdue, Open exceptions', null, false),
    ('reports_ops', 'Reports', 'Bookings, Shipments & containers', 'reports', false),
    ('print_identity', 'Settings', 'Printing documents with the company address, LUT, terms and bank details', null, false),
    ('home_fx_rate', 'Home', 'Daily exchange rate on Home', null, false)
  ) v(item, module, label, follows, admin_locked)
$$;

-- B ----------------------------------------------------------------------------------------------------------------------------------
alter table public.fx_rates
  add column if not exists proof_uploaded_by text,
  add column if not exists proof_uploaded_at timestamptz;

create or replace function public.fx_proof_stamp() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if coalesce(trim(new.proof_path), '') = '' then return new; end if;
  if tg_op = 'UPDATE' and new.proof_path is not distinct from old.proof_path then return new; end if;
  select name into v_me from public.profiles where id = auth.uid();
  new.proof_uploaded_by := coalesce(v_me, new.entered_by);
  new.proof_uploaded_at := now();
  return new;
end $$;
drop trigger if exists aa_fx_proof_stamp on public.fx_rates;
create trigger aa_fx_proof_stamp before insert or update on public.fx_rates for each row execute function public.fx_proof_stamp();

-- C ----------------------------------------------------------------------------------------------------------------------------------
drop policy if exists "staff read fx rates" on public.fx_rates;
create policy "staff read fx rates" on public.fx_rates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff())
         and (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) in ('admin', 'finance') or (select public.has_sensitive('home_fx_rate'))));
drop policy if exists "staff read fx rate changes" on public.fx_rate_changes;
create policy "staff read fx rate changes" on public.fx_rate_changes for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff())
         and (not public.is_rks_tenant(tenant_id) or (select public.auth_role()) in ('admin', 'finance') or (select public.has_sensitive('home_fx_rate'))));
drop policy if exists "fx proof files read" on storage.objects;
create policy "fx proof files read" on storage.objects as restrictive for select
  using (bucket_id <> 'ff-doc-files' or (storage.foldername(name))[2] is distinct from 'fx' or not public.is_rks_tenant(public.auth_tenant_id())
         or (select public.auth_role()) in ('admin', 'finance') or (select public.has_sensitive('home_fx_rate')));

-- D ----------------------------------------------------------------------------------------------------------------------------------
-- One row per currency kept in fx_rates. "updated" = a rate dated today (IST) that carries a proof. USD is the headline.
create or replace function public.home_fx_rate() returns jsonb
language plpgsql stable security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_items jsonb; v_usd jsonb;
begin
  if auth.uid() is null or v_ten is null or not public.is_rks_tenant(v_ten) then return null; end if;
  if not public.has_sensitive('home_fx_rate') then return null; end if;
  select coalesce(jsonb_agg(x.j order by (x.j->>'currency') <> 'USD', x.j->>'currency'), '[]'::jsonb) into v_items from (
    select jsonb_build_object(
      'currency', c.currency,
      'rate', t.rate_inr, 'rate_date', t.rate_date,
      'updated', t.rate_date = v_today and coalesce(trim(t.proof_path), '') <> '',
      'has_proof', coalesce(trim(t.proof_path), '') <> '',
      'proof_path', t.proof_path, 'proof_name', t.proof_name,
      'entered_by', coalesce(t.proof_uploaded_by, t.entered_by), 'entered_at', coalesce(t.proof_uploaded_at, t.created_at),
      'today_missing', not exists (select 1 from public.fx_rates z where z.tenant_id = v_ten and z.currency = c.currency and z.rate_date = v_today)
    ) j
    from (select distinct currency from public.fx_rates where tenant_id = v_ten) c
    cross join lateral (select * from public.fx_rates f where f.tenant_id = v_ten and f.currency = c.currency and f.rate_date <= v_today order by f.rate_date desc limit 1) t
  ) x;
  select e into v_usd from jsonb_array_elements(v_items) e where e->>'currency' = 'USD' limit 1;
  return jsonb_build_object('today', v_today, 'usd_updated', coalesce((v_usd->>'updated')::boolean, false), 'items', v_items);
end $function$;

do $$
declare f text;
begin
  foreach f in array array['fx_proof_stamp()', 'home_fx_rate()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

do $t$
declare out text := ''; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; r jsonb; n int;
  kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}';
  chi text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}';
  chiid uuid := '0137b53c-1264-43df-82ca-938a564fc977';
begin
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  r := public.home_fx_rate(); out := out || chr(10) || '1 admin, nothing today: usd_updated=' || (r->>'usd_updated') || ' item=' || (r->'items'->0)::text;
  -- Finance stand-in: Sudarshan has not accepted the data-use notice (his login is shut out), so Chitra's login is made Finance inside this rolled-back test
  reset role; update public.memberships set role = 'finance' where user_id = chiid and tenant_id = t; update public.profiles set role = 'finance' where id = chiid;
  set local role authenticated; perform set_config('request.jwt.claims', chi, true);
  out := out || chr(10) || '2 as finance: auth_role=' || coalesce(public.auth_role(), 'NULL');
  r := public.home_fx_rate(); out := out || chr(10) || '2a finance without the tick: home_fx_rate=' || coalesce(r::text, 'NULL');
  insert into public.fx_rates (rate_date, currency, rate_inr, proof_path, proof_name) values ((now() at time zone 'Asia/Kolkata')::date, 'USD', 90.5, t || '/fx/test.pdf', 'test.pdf');
  select count(*) into n from public.fx_rates; out := out || chr(10) || '2b finance reads fx_rates rows (to enter them): ' || n;
  begin insert into public.fx_rates (rate_date, currency, rate_inr) values (current_date, 'AED', 24); out := out || chr(10) || '2b2 finance entry without proof: ALLOWED (wrong)';
  exception when others then out := out || chr(10) || '2b2 finance entry without proof refused: ' || sqlerrm; end;
  perform set_config('request.jwt.claims', kam, true);
  r := public.home_fx_rate(); out := out || chr(10) || '2c admin after entry: usd_updated=' || (r->>'usd_updated') || ' item=' || (r->'items'->0)::text;
  reset role; perform set_config('request.jwt.claims', '', true);
  insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr) values (t, (now() at time zone 'Asia/Kolkata')::date, 'EUR', 98);
  update public.memberships set role = 'documentation' where user_id = chiid and tenant_id = t; update public.profiles set role = 'documentation' where id = chiid;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  r := public.home_fx_rate(); out := out || chr(10) || '3 EUR today without proof: ' || (select e::text from jsonb_array_elements(r->'items') e where e->>'currency'='EUR');
  perform set_config('request.jwt.claims', chi, true);
  out := out || chr(10) || '4 as Chitra: auth_role=' || coalesce(public.auth_role(), 'NULL');
  r := public.home_fx_rate(); out := out || chr(10) || '4a Chitra home_fx_rate=' || coalesce(r::text, 'NULL');
  select count(*) into n from public.fx_rates; out := out || chr(10) || '4b Chitra fx_rates rows visible=' || n;
  select count(*) into n from public.fx_rate_changes; out := out || chr(10) || '4c Chitra fx_rate_changes rows visible=' || n;
  begin insert into public.fx_rates (rate_date, currency, rate_inr, proof_path) values (current_date, 'AED', 24, 'x'); out := out || chr(10) || '4d Chitra insert: ALLOWED (wrong)';
  exception when others then out := out || chr(10) || '4d Chitra insert refused: ' || sqlerrm; end;
  r := (select to_jsonb(u) from public.usd_rate_on(current_date) u); out := out || chr(10) || '4e R2 profit reads USD rate as Chitra (usd_rate_on): ' || coalesce(r::text, 'NULL');
  perform set_config('request.jwt.claims', kam, true);
  perform public.set_sensitive_access(chiid, 'home_fx_rate', true, false);
  perform set_config('request.jwt.claims', chi, true);
  r := public.home_fx_rate(); out := out || chr(10) || '5a ticked employee: usd_updated=' || coalesce(r->>'usd_updated', 'NULL');
  select count(*) into n from public.fx_rates; out := out || chr(10) || '5b ticked employee fx_rates rows visible=' || n;
  begin insert into public.fx_rates (rate_date, currency, rate_inr, proof_path) values (current_date, 'AED', 24, 'x'); out := out || chr(10) || '5c ticked employee insert: ALLOWED (wrong)';
  exception when others then out := out || chr(10) || '5c ticked employee still cannot enter a rate: ' || sqlerrm; end;
  perform set_config('request.jwt.claims', kam, true);
  out := out || chr(10) || '6a item in sensitive_items: ' || (select count(*) from public.sensitive_items() where item = 'home_fx_rate');
  reset role;
  out := out || chr(10) || '6b other admins (Rohit, Seema, Ameya) keep it: ' || (select string_agg(public.sensitive_effective(t, p.id, 'admin', 'home_fx_rate', true)::text, ',') from public.profiles p where p.id in ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579','75e73303-a118-4169-a636-e74549d5e03e','03fa248f-d9df-4be8-b43b-8e43d22c40e2'));
  out := out || chr(10) || '7 stamped: ' || (select proof_uploaded_by || ' @ ' || (proof_uploaded_at is not null)::text from public.fx_rates where rate_inr = 90.5);
  raise exception 'PROOF_RESULT:%', out;
end $t$;
