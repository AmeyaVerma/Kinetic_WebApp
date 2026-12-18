-- 1000  Kinetic NVOCC (P1): settings, money gates and document numbering. Kinetic only.
-- Adapted from Siddharth's pack draft sql/001 (kinetic-handoff branch) against main as of 12 Dec 2026.
-- NOT applied anywhere. Proof: 1000_proof.sql (rolled back).
--
-- Every new behaviour is switched on by kl_settings.kinetic_rules for the Kinetic tenant only, so RKS and Fedrex
-- are untouched. Re-runnable.
--
-- What main already does, so this file does NOT redo it:
--   * NVOCC booking numbers: allocate_booking_ref() (0085) gives KLNVO + FY + 6 digits from the 'nvocc_booking' counter.
--     The trigger below only fills a booking that arrives with no number (safety net), from the same counter.
--   * KLF numbers: assign_ff_ref() (0251) from company_settings.ff_booking_series = 'KLF', counter 'ff_shipment'.
--   * Invoice, proforma, credit and debit note numbers: allocate_invoice_number() (0309) with KLINV / KLPF / KLCN / KLDN per FY.
--     So the pack's seed rows for KLF / KLPF / KLCN / KLDN are left out (next_document_number makes a row on first use).
--   * BL numbers: the app formats them from company_settings.bl_series (KLMTD, 0084) and the 'nvocc_bl' counter.
--     The House BL trigger below only fills a House BL inserted with no number.

-- 1. Settings --------------------------------------------------------------------------------
create table if not exists public.kl_settings (
  tenant_id        uuid not null default public.auth_tenant_id() references public.tenants(id) on delete cascade,
  key              text not null,
  value            jsonb not null,
  note             text,
  pending_decision boolean not null default false,   -- true = assumed default not yet confirmed by Siddharth
  updated_by       text,
  updated_at       timestamptz not null default now(),
  primary key (tenant_id, key)
);
alter table public.kl_settings enable row level security;
revoke all on public.kl_settings from anon;
grant select, insert, update, delete on public.kl_settings to authenticated;
drop policy if exists "kl settings read" on public.kl_settings;
create policy "kl settings read" on public.kl_settings for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_staff()));
drop policy if exists "kl settings write" on public.kl_settings;
create policy "kl settings write" on public.kl_settings for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

create or replace function public.kl_setting(p_key text) returns jsonb
language sql stable security definer set search_path to 'public' as
$$ select s.value from public.kl_settings s where s.tenant_id = public.auth_tenant_id() and s.key = p_key $$;

-- Kinetic rules on for this tenant? (for triggers and policies, which know the row's tenant)
create or replace function public.kl_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as
$$ select coalesce((select (s.value)::text = 'true' from public.kl_settings s where s.tenant_id = p_tenant and s.key = 'kinetic_rules'), false) $$;

-- Kinetic rules on for the signed-in person's company?
create or replace function public.kl_on() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select public.kl_tenant(public.auth_tenant_id()) $$;

revoke all on function public.kl_setting(text) from public, anon;
revoke all on function public.kl_tenant(uuid) from public, anon;
revoke all on function public.kl_on() from public, anon;
grant execute on function public.kl_setting(text), public.kl_tenant(uuid), public.kl_on() to authenticated;

-- The Kinetic tenant's rows (the 11 Dec decisions as data). Tenant id is live Kinetic Line; change it if applied elsewhere.
insert into public.kl_settings (tenant_id, key, value, note, pending_decision) values
 ('346b813c-572d-487a-ba55-e800f04753fd','kinetic_rules','true','Switches on the Kinetic NVOCC rules (files 1000-1049)', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','commission_basis','"per_agreement"','Decision 1: basis and scope are set on each agency agreement', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','import_dnd_start','"discharge"','Decision 2: import detention clock starts at discharge', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','import_slabs_from','"standard_free_days"','Decision 2: import slabs count from discharge on the tariff free days; extra customer free days do not restart the slabs', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','hbl_issuer','"mumbai_only"','Decision 3: Mumbai issues every HBL; an agent change is a request approved as a new HBL version', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','house_igm_filer','"surveyor"','Decision 5: the surveyor files the house IGM; the ERP builds the file', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','quotes_in_erp','false','Decision 6: quotes stay outside the ERP for now', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','credit_limits','false','Decision 7: no credit limits', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','fx_mode','"per_invoice"','Decision 8 (default, not answered): FX typed on each invoice', true),
 ('346b813c-572d-487a-ba55-e800f04753fd','hbl_equals_booking_no','false','Decision 9: HBL keeps its own KLMTD series', false),
 ('346b813c-572d-487a-ba55-e800f04753fd','csc_missing_blocks','false','Pickup blocks a box with no CSC expiry. Turn on once CSC dates are loaded', true),
 ('346b813c-572d-487a-ba55-e800f04753fd','release_before_payment','"admin_approval"','P5: a BL or DO released before payment needs an Admin approval', false)
on conflict (tenant_id, key) do nothing;

-- 2. Money gates (two levels) ----------------------------------------------------------------
--   kl_sees_profit(): Admin only, never a tick. Sell, buy, quoted sell, rebate, profit / GP / margin, commission,
--                     agent share, per diem, lease rate, SOA, credit days, exchange-rate entry, sales owner.
--   kl_sees_amounts(): Admin, or the tick kl.amounts.view (file 1001). Invoice, D&D and M&R amounts. Never profit.
create or replace function public.kl_sees_profit() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() $$;

create or replace function public.kl_sees_amounts() returns boolean
language sql stable security definer set search_path to 'public' as
$$ select public.is_admin() or public.can('kl.amounts.view') $$;

revoke all on function public.kl_sees_profit() from public, anon;
revoke all on function public.kl_sees_amounts() from public, anon;
grant execute on function public.kl_sees_profit(), public.kl_sees_amounts() to authenticated;

-- 3. Numbering -------------------------------------------------------------------------------
-- Format PREFIX + FY(4) + 6 digits, e.g. KLNVO2627000214. Only the two NVOCC series live here.
create or replace function public.kl_doc_no(p_prefix text, p_fy text, p_n integer) returns text
language sql immutable as
$$ select p_prefix || p_fy || lpad(p_n::text, 6, '0') $$;

create or replace function public.kl_next_no(p_prefix text) returns text
language plpgsql volatile security definer set search_path to 'public' as $$
declare v_fy text := public.fy_code(); v_series text;
begin
  if not public.kl_on() then raise exception 'Kinetic numbering is not switched on for this company' using errcode = '42501'; end if;
  v_series := case p_prefix when 'KLNVO' then 'nvocc_booking' when 'KLMTD' then 'nvocc_bl' end;
  if v_series is null then raise exception 'unknown Kinetic prefix %', p_prefix using errcode = '22023'; end if;
  return public.kl_doc_no(p_prefix, v_fy, public.next_document_number(v_series, v_fy));
end $$;
revoke all on function public.kl_next_no(text) from public, anon;
grant execute on function public.kl_next_no(text) to authenticated;

-- Booking number: only when the row arrives blank (the app normally calls allocate_booking_ref()).
create or replace function public.kl_bookings_number() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if coalesce(new.booking_ref, '') = '' and new.module = 'nvocc' and public.kl_tenant(new.tenant_id) and public.auth_tenant_id() = new.tenant_id then
    new.booking_ref := public.kl_next_no('KLNVO');
  end if;
  return new;
end $$;
revoke all on function public.kl_bookings_number() from public, anon, authenticated;
drop trigger if exists kl_bookings_number on public.bookings;
create trigger kl_bookings_number before insert on public.bookings
  for each row execute function public.kl_bookings_number();

-- House BL number (decision 9): own KLMTD series, only when inserted with no number. A number already set is kept.
create or replace function public.kl_bls_house_number() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.role = 'House' and public.kl_tenant(new.tenant_id) and public.auth_tenant_id() = new.tenant_id then
    if coalesce((select (s.value)::text = 'true' from public.kl_settings s where s.tenant_id = new.tenant_id and s.key = 'hbl_equals_booking_no'), false) then
      if coalesce(new.bl_number, '') = '' then new.bl_number := (select b.booking_ref from public.bookings b where b.id = new.booking_id); end if;
    elsif coalesce(new.bl_number, '') = '' then
      new.bl_number := public.kl_next_no('KLMTD');
    end if;
  end if;
  return new;
end $$;
revoke all on function public.kl_bls_house_number() from public, anon, authenticated;
drop trigger if exists kl_bls_house_number on public.bls;
create trigger kl_bls_house_number before insert on public.bls
  for each row execute function public.kl_bls_house_number();

-- Go-live counter reset: NOT run here. Written for Siddharth to decide (after test rows are cleared):
-- update public.document_sequences set last_value = 0
--  where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and fy_code = public.fy_code()
--    and series in ('nvocc_booking','nvocc_bl','KLINV','KLPF','KLCN','KLDN','ff_shipment');
