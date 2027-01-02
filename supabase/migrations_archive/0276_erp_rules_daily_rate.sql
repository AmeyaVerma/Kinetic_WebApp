-- 0276 (ERP rules, 8 Dec 2026): the daily exchange rate on Home, for Admin and for people an Admin ticks.
--  A. New Sensitive item "home_fx_rate" (Home > Daily exchange rate on Home). Default: Admin only (no role default, no follow). Admin ticks others in Users & Roles.
--  B. fx_rates: who uploaded the proof and when (proof_uploaded_by, proof_uploaded_at), stamped by a trigger whenever the proof file changes. The proof file column itself (proof_path) has existed since 0233.
--  C. RKS: rate rows and the proof files are readable only by Admin, Finance (who enter them) and people holding the item. Kinetic keeps its rules.
--     R2 profit-in-USD is unaffected: usd_rate_on() and fx_rate_on() are security definer and read the rate as before.
--  D. home_fx_rate(): what the Home card shows. Returns nothing to anyone without the tick. Today is Indian time.
-- Nothing here changes a row of live data.
begin;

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
commit;
