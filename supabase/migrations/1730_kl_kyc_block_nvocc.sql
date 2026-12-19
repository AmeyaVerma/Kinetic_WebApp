-- 1730 (19 Dec 2026, Siddharth, change 5 of the 11 approved at 6:58 AM IST): the KYC block on the Kinetic NVOCC side.
-- His approved spec (same as 1510): "blocks new booking, proforma, tax invoice, any doc (CRO, BL draft, arrival notice, DO letter)
--   for Partial/None; greyed button with reason; customers/bill-to only, not vendors; running bookings get red banner, not stopped;
--   Admin override per party w/ reason, 30 days, auto-expires; override list on Admin home."
-- 1510 (applied) built the shared core: kyc_overrides, the per-company switch (company_settings.kyc_block_on, OFF for Kinetic),
-- party_kyc_gate_row / kyc_block_raise / kyc_block_enforced, the readers and the Admin functions. Invoices on a Kinetic booking are
-- already guarded there (guard_kyc_invoice). This file only adds what the NVOCC side needs and reuses every 1510 function.
-- Kinetic only: every trigger here returns at once unless kl_tenant(tenant) is true (Kinetic's kinetic_rules switch). RKS and Fedrex
-- never reach the checks. Nothing is blocked while Kinetic's KYC switch is off (it stays off; this file does not touch it).
-- Choices made where the spec is silent (docs/SIDD_NOTES_KL_KYC_BLOCK.md):
--   * Customer = bookings.booking_party_id (a text column; only a party id counts, a free-text name is never blocked).
--   * Documents = the ones Kinetic issues from the ERP: a CRO (cro_documents, status Issued), a new BL draft or a BL issued (bls),
--     a DO from the DO desk (kl_delivery_orders), and every generated document version (document_versions: CRO, onboard,
--     arrival notice, DO, off loading letter, BL PDF).
--     Uploaded files (booking_documents) are not blocked, the same as 1510 leaves uploads alone.
--   * "Running": a booking made before the switch was turned on, or made under an override (bookings.kyc_override_id, new here),
--     keeps its documents and invoices with a red banner. Same rule as ff_kyc_running in 1510.
--   * guard_kyc_invoice (1510) is replaced with the same text except one line: an invoice on a Kinetic booking now asks
--     kl_booking_kyc_running(), so a booking made under an override keeps its invoices after the override ends, as freight jobs do.
-- A. column.  B. internal readers.  C. triggers.  D. reader for the screens.  E. invoice guard (one line changed).
-- Undo: 1730_undo.sql.  Proof: 1730_proof.sql (rolled back).

-- A ---------------------------------------------------------------------------------------------------------------------------
alter table public.bookings add column if not exists kyc_override_id uuid;

-- B ---------------------------------------------------------------------------------------------------------------------------
-- The booking's customer as a party id (booking_party_id is text; a typed name is not a party). Internal.
create or replace function public.kl_booking_kyc_party(p_booking uuid)
returns uuid
language sql stable security definer set search_path to 'public' as $$
  select case when b.booking_party_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then b.booking_party_id::uuid end
    from public.bookings b where b.id = p_booking
$$;
revoke all on function public.kl_booking_kyc_party(uuid) from public, anon, authenticated;

-- A booking that keeps running (made before the switch, or made under an override). Internal. Mirrors ff_kyc_running (1510).
create or replace function public.kl_booking_kyc_running(p_booking uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select b.kyc_override_id is not null
        or cs.since is null
        or b.created_at < cs.since
      from public.bookings b
      left join lateral (select c.kyc_block_since since from public.company_settings c where c.tenant_id = b.tenant_id
                          order by c.updated_at desc nulls last limit 1) cs on true
     where b.id = p_booking), false)
$$;
revoke all on function public.kl_booking_kyc_running(uuid) from public, anon, authenticated;

-- C ---------------------------------------------------------------------------------------------------------------------------
-- New NVOCC booking, or the customer changed on one. Same shape as guard_kyc_booking (1510) on ff_shipments.
create or replace function public.kl_guard_kyc_booking()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_party uuid; g record;
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if new.module is distinct from 'nvocc' then return new; end if;
  if tg_op = 'UPDATE' and new.booking_party_id is not distinct from old.booking_party_id then return new; end if;
  v_party := case when new.booking_party_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                  then new.booking_party_id::uuid end;
  if v_party is null then return new; end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  perform public.kyc_block_raise(v_party, case when tg_op = 'INSERT' then 'A new booking' else 'Changing the customer' end);
  select * into g from public.party_kyc_gate_row(v_party);
  -- made under an override: it keeps running after the override ends
  new.kyc_override_id := case when g.status in ('Partial', 'None') then g.override_id else null end;
  return new;
end $$;
drop trigger if exists ab_kl_guard_kyc_booking on public.bookings;
create trigger ab_kl_guard_kyc_booking before insert or update of booking_party_id on public.bookings
  for each row execute function public.kl_guard_kyc_booking();

-- Documents issued from the ERP on an NVOCC booking: a CRO, a new BL (draft) or a BL issued, a DO from the DO desk, and every
-- generated document version. One function for the four tables; each names what was refused.
create or replace function public.kl_guard_kyc_doc()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_party uuid; v_what text;
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_table_name = 'cro_documents' then
    if new.status is distinct from 'Issued' or new.voided_at is not null then return new; end if;
    if tg_op = 'UPDATE' and old.status is not distinct from 'Issued' then return new; end if;
    v_what := 'Issuing the CRO';
  elsif tg_table_name = 'bls' then
    if tg_op = 'UPDATE' and not (new.status = 'Issued' and old.status is distinct from 'Issued') then return new; end if;
    v_what := case when tg_op = 'INSERT' then 'A new BL' else 'Issuing the BL' end;
  elsif tg_table_name = 'kl_delivery_orders' then
    if new.voided_at is not null then return new; end if;
    v_what := 'Issuing the DO';
  else
    v_what := 'Issuing this document';
  end if;
  if new.booking_id is null then return new; end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  if public.kl_booking_kyc_running(new.booking_id) then return new; end if;
  v_party := public.kl_booking_kyc_party(new.booking_id);
  if v_party is null then return new; end if;
  perform public.kyc_block_raise(v_party, v_what);
  return new;
end $$;
-- ab_ so it runs before the other issue gates and the person sees the KYC reason first
drop trigger if exists ab_kl_guard_kyc_doc on public.document_versions;
create trigger ab_kl_guard_kyc_doc before insert on public.document_versions
  for each row execute function public.kl_guard_kyc_doc();
drop trigger if exists ab_kl_guard_kyc_cro on public.cro_documents;
create trigger ab_kl_guard_kyc_cro before insert or update of status on public.cro_documents
  for each row execute function public.kl_guard_kyc_doc();
drop trigger if exists ab_kl_guard_kyc_bl on public.bls;
create trigger ab_kl_guard_kyc_bl before insert or update of status on public.bls
  for each row execute function public.kl_guard_kyc_doc();
drop trigger if exists ab_kl_guard_kyc_do on public.kl_delivery_orders;
create trigger ab_kl_guard_kyc_do before insert on public.kl_delivery_orders
  for each row execute function public.kl_guard_kyc_doc();

-- D ---------------------------------------------------------------------------------------------------------------------------
-- One NVOCC booking: is its customer blocked, and does this booking keep running (red banner) or are its documents and invoices
-- blocked. Same answer shape as ff_kyc_gate (1510), so the screens use the same banner and lines. Any staff of the booking's company.
create or replace function public.kl_booking_kyc_gate(p_booking uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v_party uuid; g record; v_running boolean;
begin
  if not public.is_staff() then return null; end if;
  select id, tenant_id into b from public.bookings where id = p_booking and tenant_id = public.auth_tenant_id();
  if b.id is null then return null; end if;
  v_party := public.kl_booking_kyc_party(p_booking);
  if v_party is null then return null; end if;
  select * into g from public.party_kyc_gate_row(v_party);
  if g.party_id is null then return null; end if;
  v_running := public.kl_booking_kyc_running(p_booking);
  return jsonb_build_object(
    'partyId', g.party_id, 'partyName', g.party_name, 'status', g.status, 'missing', to_jsonb(g.missing),
    'enforced', g.enforced, 'running', v_running,
    'overrideUntil', g.override_until, 'overrideReason', g.override_reason, 'overrideBy', g.override_by,
    'banner', g.enforced and g.status in ('Partial', 'None') and (v_running or g.override_id is not null),
    'blocked', g.blocked and not v_running);
end $$;
revoke all on function public.kl_booking_kyc_gate(uuid) from public, anon;
grant execute on function public.kl_booking_kyc_gate(uuid) to authenticated;

-- E ---------------------------------------------------------------------------------------------------------------------------
-- 1510's invoice guard, word for word, except the booking line: an invoice on a Kinetic booking asks kl_booking_kyc_running(), which
-- adds "made under an override" to "made before the switch". Freight jobs (ff_shipment_id) are unchanged.
create or replace function public.guard_kyc_invoice()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not coalesce(new.made_in_erp, false) or new.party_id is null or new.deleted_at is not null then return new; end if;
  if new.type is distinct from 'AR' or new.doc_kind not in ('Proforma', 'Tax Invoice') then return new; end if;
  if tg_op = 'UPDATE' then
    if not (new.party_id is distinct from old.party_id
            or (new.doc_kind = 'Tax Invoice' and old.doc_kind is distinct from 'Tax Invoice')) then return new; end if;
  end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  if new.ff_shipment_id is not null and public.ff_kyc_running(new.ff_shipment_id) then return new; end if;
  if new.ff_shipment_id is null and new.booking_id is not null and public.kl_booking_kyc_running(new.booking_id) then return new; end if;
  perform public.kyc_block_raise(new.party_id, case when new.doc_kind = 'Tax Invoice' then 'The tax invoice' else 'The proforma' end);
  return new;
end $$;
