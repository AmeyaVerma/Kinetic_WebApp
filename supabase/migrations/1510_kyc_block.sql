-- 1510 (19 Dec 2026, Siddharth, change 5 of the 11 approved at 6:58 AM IST): block on Partial or No KYC. His approved spec:
--   "blocks new booking, proforma, tax invoice, any doc (CRO, BL draft, arrival notice, DO letter) for Partial/None; greyed button
--    with reason; customers/bill-to only, not vendors; running bookings get red banner, not stopped; Admin override per party w/
--    reason, 30 days, auto-expires; override list on Admin home."
-- Reads the status from party_kyc_row() (SQL 1500) so every screen and every block says the same thing.
-- Tenant-scoped: RKS and Kinetic share the tables; each company has its own on/off switch (company_settings.kyc_block_on,
-- default OFF). Nothing is blocked until an Admin turns the switch on in Settings > Company.
-- Choices made where the spec is silent (in docs/SIDD_NOTES_KYC_BLOCK.md):
--   * Customer = the booking party (ff_shipments.booking_party_id). Bill-to = invoices.party_id on sales invoices (type AR).
--   * "Running bookings ... not stopped": a booking made before the switch was turned on, or made while the party had an override,
--     keeps its documents and invoices; screens show a red banner. Bookings made after the switch: documents and invoices blocked.
--   * Documents = anything issued from the ERP (ff_doc_files kind 'issued': arrival notice, freight certificate, DO request,
--     job order, HBL draft). Uploads of papers that come from outside (line MBL, customer SI) are not blocked.
--   * Override: one active per party; a new one replaces the old; ends by itself after 30 days; an Admin can end it early.
-- A. columns + overrides table.  B. internal readers.  C. triggers on bookings, invoices, issued documents.
-- D. staff readers for the screens.  E. Admin: switch and overrides.
-- Undo: 1510_undo.sql.

-- A ---------------------------------------------------------------------------------------------------------------------------
alter table public.company_settings add column if not exists kyc_block_on boolean not null default false;
alter table public.company_settings add column if not exists kyc_block_since timestamptz;
alter table public.company_settings add column if not exists kyc_block_by text;
alter table public.ff_shipments add column if not exists kyc_override_id uuid;

create table if not exists public.kyc_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  party_id uuid not null references public.parties(id) on delete cascade,
  reason text not null check (length(btrim(reason)) >= 3),
  granted_by uuid,
  granted_by_name text,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  ended_by_name text,
  end_note text
);
create index if not exists kyc_overrides_party_idx on public.kyc_overrides (tenant_id, party_id, expires_at desc);
alter table public.kyc_overrides enable row level security;
revoke all on table public.kyc_overrides from anon, authenticated;

-- B ---------------------------------------------------------------------------------------------------------------------------
-- The company's switch. Internal.
create or replace function public.kyc_block_enforced(p_tenant uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select cs.kyc_block_on from public.company_settings cs where cs.tenant_id = p_tenant order by cs.updated_at desc nulls last limit 1), false)
$$;
revoke all on function public.kyc_block_enforced(uuid) from public, anon, authenticated;

-- One party: its KYC status, any live override, and whether it is blocked now. Internal (callers check access).
create or replace function public.party_kyc_gate_row(p_party uuid)
returns table (party_id uuid, tenant_id uuid, party_name text, status text, missing text[], enforced boolean,
               override_id uuid, override_until timestamptz, override_reason text, override_by text, blocked boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare k record; o public.kyc_overrides%rowtype; v_name text; v_on boolean;
begin
  select * into k from public.party_kyc_row(p_party);
  if k.party_id is null then return; end if;
  select coalesce(nullif(btrim(p.display_name), ''), p.legal_name) into v_name from public.parties p where p.id = p_party;
  select * into o from public.kyc_overrides x
   where x.party_id = p_party and x.ended_at is null and x.expires_at > now()
   order by x.expires_at desc limit 1;
  v_on := public.kyc_block_enforced(k.tenant_id);
  return query select k.party_id, k.tenant_id, v_name, k.status, k.missing, v_on,
    o.id, o.expires_at, o.reason, o.granted_by_name,
    (v_on and k.status in ('Partial', 'None') and o.id is null);
end $$;
revoke all on function public.party_kyc_gate_row(uuid) from public, anon, authenticated;

-- A booking that keeps running (made before the switch, or made under an override). Internal.
create or replace function public.ff_kyc_running(p_ff uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce((
    select s.kyc_override_id is not null
        or cs.since is null
        or s.created_at < cs.since
      from public.ff_shipments s
      left join lateral (select c.kyc_block_since since from public.company_settings c where c.tenant_id = s.tenant_id
                          order by c.updated_at desc nulls last limit 1) cs on true
     where s.id = p_ff), false)
$$;
revoke all on function public.ff_kyc_running(uuid) from public, anon, authenticated;

-- The one message every block raises.
create or replace function public.kyc_block_raise(p_party uuid, p_what text)
returns void
language plpgsql stable security definer set search_path to 'public' as $$
declare g record;
begin
  select * into g from public.party_kyc_gate_row(p_party);
  if g.party_id is null or not g.blocked then return; end if;
  raise exception '% is blocked: KYC % for %. Missing: %. Upload the papers on the party''s KYC checklist, or ask an Admin to allow 30 days.',
    p_what, g.status, coalesce(g.party_name, 'this party'), coalesce(nullif(array_to_string(g.missing, ', '), ''), 'papers')
    using errcode = 'restrict_violation';
end $$;
revoke all on function public.kyc_block_raise(uuid, text) from public, anon, authenticated;

-- C ---------------------------------------------------------------------------------------------------------------------------
-- New booking, or the customer changed on a booking.
create or replace function public.guard_kyc_booking()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare g record;
begin
  if new.booking_party_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.booking_party_id is not distinct from old.booking_party_id then return new; end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  perform public.kyc_block_raise(new.booking_party_id, case when tg_op = 'INSERT' then 'A new booking' else 'Changing the customer' end);
  select * into g from public.party_kyc_gate_row(new.booking_party_id);
  -- made under an override: it keeps running after the override ends
  new.kyc_override_id := case when g.status in ('Partial', 'None') then g.override_id else null end;
  return new;
end $$;
drop trigger if exists ab_guard_kyc_booking on public.ff_shipments;
create trigger ab_guard_kyc_booking before insert or update of booking_party_id on public.ff_shipments
  for each row execute function public.guard_kyc_booking();

-- Proforma or tax invoice to a customer (sales side only; purchase bills and vendors are never blocked).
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
  if new.ff_shipment_id is null and new.booking_id is not null and exists (
       select 1 from public.bookings b
         join public.company_settings c on c.tenant_id = b.tenant_id
        where b.id = new.booking_id and (c.kyc_block_since is null or b.created_at < c.kyc_block_since)) then return new; end if;
  perform public.kyc_block_raise(new.party_id, case when new.doc_kind = 'Tax Invoice' then 'The tax invoice' else 'The proforma' end);
  return new;
end $$;
drop trigger if exists ab_guard_kyc_invoice on public.invoices;
create trigger ab_guard_kyc_invoice before insert or update of party_id, doc_kind on public.invoices
  for each row execute function public.guard_kyc_invoice();

-- Documents issued from the ERP on a booking.
create or replace function public.guard_kyc_doc()
returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_party uuid;
begin
  if new.kind is distinct from 'issued' or new.ff_shipment_id is null then return new; end if;
  if not public.kyc_block_enforced(new.tenant_id) then return new; end if;
  if public.ff_kyc_running(new.ff_shipment_id) then return new; end if;
  select booking_party_id into v_party from public.ff_shipments where id = new.ff_shipment_id;
  if v_party is null then return new; end if;
  perform public.kyc_block_raise(v_party, 'Issuing this document');
  return new;
end $$;
drop trigger if exists ab_guard_kyc_doc on public.ff_doc_files;
create trigger ab_guard_kyc_doc before insert on public.ff_doc_files
  for each row execute function public.guard_kyc_doc();

-- D ---------------------------------------------------------------------------------------------------------------------------
-- The company's switch, for any staff (screens grey buttons only when it is on).
create or replace function public.kyc_block_settings()
returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select case when not public.is_staff() then null else coalesce((
    select jsonb_build_object('on', c.kyc_block_on, 'since', c.kyc_block_since, 'by', c.kyc_block_by)
      from public.company_settings c where c.tenant_id = public.auth_tenant_id() order by c.updated_at desc nulls last limit 1),
    jsonb_build_object('on', false, 'since', null, 'by', null)) end
$$;
revoke all on function public.kyc_block_settings() from public, anon;
grant execute on function public.kyc_block_settings() to authenticated;

-- Many parties: blocked or not, with the reason and any override. Any staff of the party's company.
create or replace function public.party_kyc_gate(p_ids uuid[])
returns table (party_id uuid, status text, missing text[], enforced boolean, blocked boolean,
               override_until timestamptz, override_reason text, override_by text)
language sql stable security definer set search_path to 'public' as $$
  select g.party_id, g.status, g.missing, g.enforced, g.blocked, g.override_until, g.override_reason, g.override_by
    from unnest(coalesce(p_ids, '{}')) as i(id)
    cross join lateral public.party_kyc_gate_row(i.id) g
   where public.is_staff() and g.tenant_id = public.auth_tenant_id()
$$;
revoke all on function public.party_kyc_gate(uuid[]) from public, anon;
grant execute on function public.party_kyc_gate(uuid[]) to authenticated;

-- One booking: is its customer blocked, and does this booking keep running (red banner) or are its documents and invoices blocked.
create or replace function public.ff_kyc_gate(p_ff uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s record; g record; v_running boolean;
begin
  if not public.is_staff() then return null; end if;
  select id, booking_party_id, tenant_id into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if s.id is null or s.booking_party_id is null then return null; end if;
  select * into g from public.party_kyc_gate_row(s.booking_party_id);
  if g.party_id is null then return null; end if;
  v_running := public.ff_kyc_running(p_ff);
  return jsonb_build_object(
    'partyId', g.party_id, 'partyName', g.party_name, 'status', g.status, 'missing', to_jsonb(g.missing),
    'enforced', g.enforced, 'running', v_running,
    'overrideUntil', g.override_until, 'overrideReason', g.override_reason, 'overrideBy', g.override_by,
    -- banner: enforced, KYC short, and either running or under an override
    'banner', g.enforced and g.status in ('Partial', 'None') and (v_running or g.override_id is not null),
    -- documents and invoices on this booking
    'blocked', g.blocked and not v_running);
end $$;
revoke all on function public.ff_kyc_gate(uuid) from public, anon;
grant execute on function public.ff_kyc_gate(uuid) to authenticated;

-- E ---------------------------------------------------------------------------------------------------------------------------
-- The on/off switch (Settings > Company). Admin only. Turning it on stamps the time: bookings made before it keep running.
create or replace function public.kyc_block_set(p_on boolean)
returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_t uuid := public.auth_tenant_id();
begin
  if not public.is_admin() then raise exception 'Only an Admin can turn the KYC block on or off.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.company_settings where tenant_id = v_t) then
    raise exception 'Company settings are not set up yet.' using errcode = 'no_data_found';
  end if;
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.profiles u where u.id = auth.uid();
  update public.company_settings set
    kyc_block_since = case when p_on and not kyc_block_on then now() when p_on then kyc_block_since else null end,
    kyc_block_on = p_on,
    kyc_block_by = coalesce(v_name, 'Admin'),
    updated_at = now()
  where tenant_id = v_t;
  return public.kyc_block_settings();
end $$;
revoke all on function public.kyc_block_set(boolean) from public, anon;
grant execute on function public.kyc_block_set(boolean) to authenticated;

-- Allow one party for 30 days, with a reason. Admin only. Replaces any live override for that party.
create or replace function public.kyc_override_grant(p_party uuid, p_reason text)
returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_t uuid := public.auth_tenant_id(); v_id uuid;
begin
  if not public.is_admin() then raise exception 'Only an Admin can allow a party past the KYC block.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.parties where id = p_party and tenant_id = v_t) then
    raise exception 'That party was not found.' using errcode = 'no_data_found';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Write the reason for allowing this party.' using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.profiles u where u.id = auth.uid();
  update public.kyc_overrides set ended_at = now(), ended_by_name = coalesce(v_name, 'Admin'), end_note = 'Replaced by a new 30 days'
   where party_id = p_party and tenant_id = v_t and ended_at is null and expires_at > now();
  insert into public.kyc_overrides (tenant_id, party_id, reason, granted_by, granted_by_name, expires_at)
  values (v_t, p_party, btrim(p_reason), auth.uid(), coalesce(v_name, 'Admin'), now() + interval '30 days')
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kyc_override_grant(uuid, text) from public, anon;
grant execute on function public.kyc_override_grant(uuid, text) to authenticated;

-- End an override early. Admin only.
create or replace function public.kyc_override_end(p_id uuid)
returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_name text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can end an override.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.profiles u where u.id = auth.uid();
  update public.kyc_overrides set ended_at = now(), ended_by_name = coalesce(v_name, 'Admin'), end_note = 'Ended early'
   where id = p_id and tenant_id = public.auth_tenant_id() and ended_at is null;
  if not found then raise exception 'That override has already ended.' using errcode = 'no_data_found'; end if;
end $$;
revoke all on function public.kyc_override_end(uuid) from public, anon;
grant execute on function public.kyc_override_end(uuid) to authenticated;

-- The override list (Admin home): live ones first, then those that ended in the last 30 days. Admin only.
create or replace function public.kyc_overrides_list()
returns table (id uuid, party_id uuid, party_name text, status text, missing text[], reason text, granted_by text,
               granted_at timestamptz, expires_at timestamptz, ended_at timestamptz, ended_by text, active boolean, days_left int)
language sql stable security definer set search_path to 'public' as $$
  select o.id, o.party_id, coalesce(nullif(btrim(p.display_name), ''), p.legal_name), k.status, k.missing, o.reason, o.granted_by_name,
         o.granted_at, o.expires_at, coalesce(o.ended_at, case when o.expires_at <= now() then o.expires_at end), o.ended_by_name,
         (o.ended_at is null and o.expires_at > now()),
         greatest(0, ceil(extract(epoch from (o.expires_at - now())) / 86400))::int
    from public.kyc_overrides o
    join public.parties p on p.id = o.party_id
    cross join lateral public.party_kyc_row(o.party_id) k
   where public.is_admin() and o.tenant_id = public.auth_tenant_id()
     and (o.ended_at is null and o.expires_at > now()
          or coalesce(o.ended_at, o.expires_at) > now() - interval '30 days')
   order by (o.ended_at is null and o.expires_at > now()) desc, o.expires_at
$$;
revoke all on function public.kyc_overrides_list() from public, anon;
grant execute on function public.kyc_overrides_list() to authenticated;
