-- 001  Kinetic settings, money gates and document numbering
-- DRAFT for review. Written against the live schema as read on 10 Dec 2026.
-- Dry-run on a local copy only (see test/). Nothing here has been applied to Supabase.
--
-- Rule for every Kinetic draft: behaviour that differs from RKS is switched on by a
-- row in kl_settings for the Kinetic tenant only, so RKS and other tenants are untouched.

-- ---------------------------------------------------------------------------
-- 1. Settings (the decisions settled on 11 Dec 2026 live here, so changing one is a data change)
--    Decision 4 (empty repositioning) has no setting: it is not a booking type (see 003).
--    Decision 10 (HD = 20GP) is in the type mapping (002, 009).
-- ---------------------------------------------------------------------------
create table if not exists public.kl_settings (
  tenant_id  uuid not null default public.auth_tenant_id(),
  key        text not null,
  value      jsonb not null,
  note       text,
  pending_decision boolean not null default false,   -- true = assumed default not yet confirmed
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, key)
);
alter table public.kl_settings enable row level security;
drop policy if exists "kl settings read" on public.kl_settings;
create policy "kl settings read" on public.kl_settings for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "kl settings write" on public.kl_settings;
create policy "kl settings write" on public.kl_settings for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

create or replace function public.kl_setting(p_key text) returns jsonb
language sql stable security definer set search_path to 'public' as
$$ select s.value from public.kl_settings s where s.tenant_id = public.auth_tenant_id() and s.key = p_key $$;

create or replace function public.kl_on() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select coalesce((public.kl_setting('kinetic_rules'))::boolean, false) $$;

-- Seed for the Kinetic tenant. All decision rows are settled (pending_decision = false).
insert into public.kl_settings (tenant_id, key, value, note, pending_decision) values
 ('346b813c-572d-487a-ba55-e800f04753fd','kinetic_rules','true','Switches on the Kinetic NVOCC rules in these drafts', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','commission_basis','"per_agreement"','Decision 1 (11 Dec): basis and scope are set on each agency agreement; no global default', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','import_dnd_start','"discharge"','Decision 2 (11 Dec): import detention clock starts at discharge', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','import_slabs_from','"standard_free_days"','Decision 2 (11 Dec): import slabs count from discharge on the tariff standard free days; extra customer free days do not restart the slabs (14 free days -> billing starts at the 2nd week rate). Export: slabs after the box free days', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','hbl_issuer','"mumbai_only"','Decision 3 (11 Dec): Mumbai issues every HBL; an agent change is a request approved as a new HBL version', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','house_igm_filer','"surveyor"','Decision 5 (11 Dec): the surveyor files the house IGM; the ERP builds the file; Kinetic records IGM no., date, item no.', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','quotes_in_erp','false','Decision 6 (11 Dec): quotes stay outside the ERP for now', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','credit_limits','false','Decision 7 (11 Dec): no credit limits (parties.credit_limit_* stays unused for Kinetic)', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','fx_mode','"per_invoice"','Decision 8 (default, not answered): FX typed on each invoice', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','hbl_equals_booking_no','false','Decision 9 (11 Dec): HBL keeps its own KLMTD series (live nvocc_bl counter), not the booking number', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','csc_missing_blocks','false','Pickup blocks a box with no CSC expiry. Set true once CSC dates are loaded (none loaded on 10 Dec)', false)
on conflict (tenant_id, key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Money gates. Two levels only, used by every Kinetic policy and RPC.
--    kl_sees_profit(): Admin only. No tick can grant it (matches K20 "Admin rows can't be unticked").
--      Covers sell, buy, rebate, profit, agency agreements, commission, SOA, lease rates, per diem.
--    kl_sees_amounts(): Admin, or a user given the tick kl.amounts.view (the Accounts preset).
--      Covers invoice amounts, D&D amounts, M&R estimate amounts. Never profit.
-- ---------------------------------------------------------------------------
create or replace function public.kl_sees_profit() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() $$;

create or replace function public.kl_sees_amounts() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('kl.amounts.view') $$;

-- ---------------------------------------------------------------------------
-- 3. Numbering. Format: PREFIX + FY(4) + 6 digits, e.g. KLNVO2627000214.
--    Prefixes come from company_settings (live: KLNVO, KLMTD, KLINV, KLF, KLPF, KLCN, KLDN).
--    Series names in document_sequences: bookings keep the live 'nvocc_booking' row;
--    everything else uses the prefix as the series name (live already has KLINV@2627).
-- ---------------------------------------------------------------------------
create or replace function public.kl_doc_no(p_prefix text, p_fy text, p_n integer) returns text
language sql immutable as
$$ select p_prefix || p_fy || lpad(p_n::text, 6, '0') $$;

create or replace function public.kl_next_no(p_prefix text) returns text
language plpgsql volatile security definer set search_path to 'public' as $$
declare
  v_fy text := public.fy_code();
  v_series text;
begin
  if p_prefix not in ('KLNVO','KLINV','KLF','KLPF','KLCN','KLDN','KLMTD') then
    raise exception 'unknown Kinetic prefix %', p_prefix using errcode = '22023';
  end if;
  v_series := case p_prefix when 'KLNVO' then 'nvocc_booking' when 'KLMTD' then 'nvocc_bl' else p_prefix end;
  return public.kl_doc_no(p_prefix, v_fy, public.next_document_number(v_series, v_fy));
end $$;
revoke all on function public.kl_next_no(text) from public;
grant execute on function public.kl_next_no(text) to authenticated;

-- Start rows so the first number of each new series in FY 26-27 is 000001.
insert into public.document_sequences (tenant_id, series, fy_code, last_value)
select '346b813c-572d-487a-ba55-e800f04753fd', s, '2627', 0
from unnest(array['KLF','KLPF','KLCN','KLDN']) s
on conflict (tenant_id, series, fy_code) do nothing;

-- Booking number: filled on insert when the app leaves it blank (Kinetic NVOCC only).
create or replace function public.kl_bookings_number() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(new.booking_ref, '') = '' and new.module = 'nvocc'
     and coalesce((select (s.value)::boolean from public.kl_settings s where s.tenant_id = new.tenant_id and s.key = 'kinetic_rules'), false) then
    new.booking_ref := public.kl_next_no('KLNVO');
  end if;
  return new;
end $$;
drop trigger if exists kl_bookings_number on public.bookings;
create trigger kl_bookings_number before insert on public.bookings
  for each row execute function public.kl_bookings_number();

-- House BL number (decision 9): its own KLMTD series from the live nvocc_bl counter, given only when the
-- row has no number yet, so a number the live app already set is kept. hbl_equals_booking_no = true would
-- switch back to HBL no. = booking no. Master BLs keep the carrier's number.
create or replace function public.kl_bls_house_number() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.role = 'House'
     and coalesce((select (s.value)::boolean from public.kl_settings s where s.tenant_id = new.tenant_id and s.key = 'kinetic_rules'), false) then
    if coalesce((select (s.value)::boolean from public.kl_settings s where s.tenant_id = new.tenant_id and s.key = 'hbl_equals_booking_no'), false) then
      new.bl_number := (select b.booking_ref from public.bookings b where b.id = new.booking_id);
    elsif coalesce(new.bl_number, '') = '' then
      new.bl_number := public.kl_next_no('KLMTD');
    end if;
  end if;
  return new;
end $$;
drop trigger if exists kl_bls_house_number on public.bls;
create trigger kl_bls_house_number before insert or update of booking_id, role, bl_number on public.bls
  for each row execute function public.kl_bls_house_number();

-- Go-live reset (run once, by hand, only after Siddharth says go-live; also clear is_test rows first):
-- update public.document_sequences set last_value = 0
--  where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and fy_code = public.fy_code()
--    and series in ('nvocc_booking','nvocc_bl','KLINV','KLF','KLPF','KLCN','KLDN');
-- and record it in go_live_settings.counters_reset_* as the live app already does for RKS.
