-- 1530 (change 10 of 11, 19 Dec 2026): "Docs missing" before the tax invoice.
-- His approved words (main chat, 19 Dec 6:58 AM IST, "Go with this"):
--   "Docs missing" column on proforma list + proforma page; export: booking copy, SI, VGM, SB, approved HBL draft, MBL;
--   import: MBL, HBL, IGM no, arrival notice; plus KYC gaps and TDS letter when cut. Proforma always allowed; tax invoice
--   button grey with "Missing: ..." until clear. Required list per booking type editable per company in Settings.
-- RKS bookings (ff_shipments). Tenant-scoped. Reuses party_kyc_gate_row (changes 1 and 5) and _tds_letter_pending (change 2),
-- so every screen says the same thing. One "Missing: ..." reason covers papers, KYC and the TDS letter.

-- 1. The list per company and booking type. No row = the approved default list.
create table if not exists public.docs_required (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_type text not null check (booking_type in ('Export', 'Import')),
  items text[] not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (tenant_id, booking_type)
);
alter table public.docs_required enable row level security;
drop policy if exists docs_required_read on public.docs_required;
create policy docs_required_read on public.docs_required for select using (tenant_id = public.auth_tenant_id());
drop trigger if exists docs_required_audit on public.docs_required;
create trigger docs_required_audit after insert or update or delete on public.docs_required for each row execute function public.audit_row_change();

-- Every paper the Settings list can pick from (key, label, which booking types offer it). Keys are ff_doc_files slots plus two checks
-- that are not a plain file: HBL_DRAFT_APPROVED and IGM_NO.
create or replace function public.docs_required_choices()
returns table(item text, label text, export_ok boolean, import_ok boolean)
language sql immutable set search_path to 'public' as $$
  select * from (values
    ('BOOKING_COPY', 'Booking copy', true, false),
    ('SI', 'SI', true, true),
    ('VGM', 'VGM', true, false),
    ('SHIPPING_BILL', 'SB copy', true, false),
    ('HBL_DRAFT_APPROVED', 'Approved HBL draft', true, true),
    ('MBL_DRAFT', 'MBL draft', true, true),
    ('MBL', 'MBL', true, true),
    ('HBL', 'HBL', true, true),
    ('LEO', 'LEO', true, false),
    ('CI_PL', 'Invoice + packing list', true, true),
    ('IGM_NO', 'IGM no.', false, true),
    ('CAN', 'Arrival notice', false, true),
    ('DO', 'DO', false, true),
    ('FREIGHT_CERT', 'Freight certificate', false, true)
  ) v(item, label, export_ok, import_ok)
$$;

create or replace function public._docs_required_default(p_type text)
returns text[] language sql immutable as $$
  select case p_type
    when 'Export' then array['BOOKING_COPY', 'SI', 'VGM', 'SHIPPING_BILL', 'HBL_DRAFT_APPROVED', 'MBL']
    when 'Import' then array['MBL', 'HBL', 'IGM_NO', 'CAN']
    else '{}'::text[] end
$$;

create or replace function public._docs_required_items(p_tenant uuid, p_type text)
returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce((select d.items from public.docs_required d where d.tenant_id = p_tenant and d.booking_type = p_type),
                  public._docs_required_default(p_type))
$$;

-- 2. What one RKS booking still lacks before its tax invoice. Internal: no access check (callers check).
--    docs = papers on the list that are not in; kyc = the bill-to party's KYC gap when the KYC block holds it (change 5 switch and
--    Admin override respected); kyc_note = a KYC gap that does not block (switch off or override); tds = TDS letter pending.
--    missing = docs + kyc + tds as one list, the words the button shows.
create or replace function public._ff_docs_missing(p_ff uuid, p_party uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; have text[]; appr boolean; v_items text[]; v_docs text[] := '{}'; it text;
  g record; v_kyc text; v_note text; v_tds boolean; v_lbl text;
begin
  select * into s from public.ff_shipments where id = p_ff and deleted_at is null;
  if not found then return null; end if;
  select coalesce(array_agg(distinct f.slot), '{}') into have from public.ff_doc_files f
   where f.ff_shipment_id = p_ff and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded';
  v_items := case when s.booking_type in ('Export', 'Import') then public._docs_required_items(s.tenant_id, s.booking_type) else '{}'::text[] end;
  foreach it in array v_items loop
    if it = 'HBL_DRAFT_APPROVED' then
      -- approved = the draft was approved on the Documents tab, the customer's BL confirmation date is set, or the final HBL is in
      select exists (select 1 from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.slot = 'HBL_DRAFT' and f.deleted_at is null
                       and f.approved_at is not null and coalesce(f.status, '') <> 'Superseded')
          or s.dsr_bl_confirm is not null or s.dsr_blfinal_confirmed is not null or 'HBL' = any(have) into appr;
      if not appr then v_docs := v_docs || (case when 'HBL_DRAFT' = any(have) then 'HBL draft approval' else 'Approved HBL draft' end); end if;
    elsif it = 'IGM_NO' then
      if coalesce(btrim(s.igm_no), '') = '' then v_docs := v_docs || 'IGM no.'::text; end if;
    elsif it = 'VGM' then
      if not ('VGM' = any(have) or coalesce(s.vgm_done, false)
              or (exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_ff)
                  and not exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_ff and coalesce(c.vgm_kg, 0) <= 0))) then
        v_docs := v_docs || 'VGM'::text;
      end if;
    elsif it = 'MBL' then
      if not ('MBL' = any(have) or coalesce(s.mbl_uploaded, false)) then v_docs := v_docs || 'MBL'::text; end if;
    else
      if not (it = any(have)) then
        select c.label into v_lbl from public.docs_required_choices() c where c.item = it;
        v_docs := v_docs || coalesce(v_lbl, it);
      end if;
    end if;
  end loop;
  if p_party is not null then
    select * into g from public.party_kyc_gate_row(p_party);
    if g.party_id is not null and g.status in ('Partial', 'None') then
      v_lbl := 'KYC ' || g.status || case when coalesce(array_length(g.missing, 1), 0) > 0 then ' (' || array_to_string(g.missing, ', ') || ')' else '' end;
      if g.blocked then v_kyc := v_lbl; else v_note := v_lbl; end if;
    end if;
  end if;
  v_tds := public._tds_letter_pending(s.tenant_id, p_ff, null);
  return jsonb_build_object(
    'booking_type', s.booking_type, 'docs', to_jsonb(v_docs), 'kyc', v_kyc, 'kyc_note', v_note, 'tds', v_tds,
    'missing', to_jsonb(v_docs || case when v_kyc is null then '{}'::text[] else array[v_kyc] end
                               || case when v_tds then array['TDS letter']::text[] else '{}'::text[] end));
end $$;

-- 3. Readers for the screens (any staff of the company; customers and agents get nothing).
create or replace function public.ff_docs_missing(p_ff uuid, p_party uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff() then return null; end if;
  if not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.tenant_id = public.auth_tenant_id()) then return null; end if;
  if p_party is not null and not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = public.auth_tenant_id()) then p_party := null; end if;
  return public._ff_docs_missing(p_ff, p_party);
end $$;

-- For a list of invoices: the check for each sales proforma raised on an RKS booking (other rows are left out).
create or replace function public.invoice_docs_missing_many(p_ids uuid[])
returns table(invoice_id uuid, ff_shipment_id uuid, missing text[], kyc_note text)
language sql stable security definer set search_path to 'public' as $$
  with inv as (
    select i.id, i.ff_shipment_id, i.party_id from public.invoices i
     where i.id = any(coalesce(p_ids, '{}')) and i.tenant_id = public.auth_tenant_id() and public.is_staff()
       and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null and i.deleted_at is null
       and coalesce(i.status, '') not in ('Cancelled', 'Void')
  )
  select inv.id, inv.ff_shipment_id,
         coalesce((select array_agg(x) from jsonb_array_elements_text(m -> 'missing') x), '{}'),
         m ->> 'kyc_note'
    from inv cross join lateral (select public._ff_docs_missing(inv.ff_shipment_id, inv.party_id) as m) z
   where z.m is not null
$$;

-- 4. Settings: read and save the list (Admin only saves). Saving the default list back is fine; an empty list asks for nothing.
create or replace function public.docs_required_get()
returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when public.is_staff() then jsonb_build_object(
    'export', to_jsonb(public._docs_required_items(public.auth_tenant_id(), 'Export')),
    'import', to_jsonb(public._docs_required_items(public.auth_tenant_id(), 'Import')),
    'export_default', not exists (select 1 from public.docs_required d where d.tenant_id = public.auth_tenant_id() and d.booking_type = 'Export'),
    'import_default', not exists (select 1 from public.docs_required d where d.tenant_id = public.auth_tenant_id() and d.booking_type = 'Import'),
    'updated', (select jsonb_build_object('at', max(d.updated_at), 'by', (array_agg(d.updated_by order by d.updated_at desc))[1])
                  from public.docs_required d where d.tenant_id = public.auth_tenant_id()),
    'choices', (select jsonb_agg(jsonb_build_object('item', c.item, 'label', c.label, 'export', c.export_ok, 'import', c.import_ok)) from public.docs_required_choices() c))
  end
$$;

create or replace function public.docs_required_set(p_type text, p_items text[])
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_name text; v_bad text; v_clean text[];
begin
  if not public.is_admin() then raise exception 'Only an Admin can change the papers needed before a tax invoice.' using errcode = 'insufficient_privilege'; end if;
  if p_type not in ('Export', 'Import') then raise exception 'Pick Export or Import.' using errcode = 'invalid_parameter_value'; end if;
  select x into v_bad from unnest(coalesce(p_items, '{}')) x
   where not exists (select 1 from public.docs_required_choices() c where c.item = x and case when p_type = 'Export' then c.export_ok else c.import_ok end) limit 1;
  if v_bad is not null then raise exception '% cannot be asked for on % bookings.', v_bad, p_type using errcode = 'invalid_parameter_value'; end if;
  select coalesce(array_agg(c.item order by c.ord), '{}') into v_clean
    from (select c.item, row_number() over () ord from public.docs_required_choices() c) c where c.item = any(coalesce(p_items, '{}'));
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.profiles u where u.id = auth.uid();
  insert into public.docs_required (tenant_id, booking_type, items, updated_at, updated_by)
  values (public.auth_tenant_id(), p_type, v_clean, now(), coalesce(v_name, 'Admin'))
  on conflict (tenant_id, booking_type) do update set items = excluded.items, updated_at = now(), updated_by = excluded.updated_by;
  return public.docs_required_get();
end $$;

-- 5. create_tax_invoice: a sales proforma on an RKS booking turns into the Tax Invoice only when nothing is missing.
--    Placed before the 1520 TDS check, so the one message lists papers, KYC and the TDS letter together.
do $do$
declare v_def text; v_mark text := '  -- 1520: the customer cut TDS on this job';
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1530:' in v_def) > 0 then return; end if;
  if position(v_mark in v_def) = 0 then raise exception '1530: create_tax_invoice no longer has the 1520 TDS block to anchor on'; end if;
  v_def := replace(v_def, v_mark,
'  -- 1530: change 10, papers on the company''s list, KYC and the TDS letter must be in before the Tax Invoice
  if inv.type = ''AR'' and coalesce(inv.doc_kind, ''Proforma'') = ''Proforma'' and inv.ff_shipment_id is not null then
    declare v_dm jsonb := public._ff_docs_missing(inv.ff_shipment_id, inv.party_id);
    begin
      if v_dm is not null and jsonb_array_length(v_dm -> ''missing'') > 0 then
        raise exception ''Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.'',
          (select string_agg(x, '', '') from jsonb_array_elements_text(v_dm -> ''missing'') x) using errcode = ''restrict_violation'';
      end if;
    end;
  end if;
' || v_mark);
  execute v_def;
end $do$;

grant execute on function public.ff_docs_missing(uuid, uuid), public.invoice_docs_missing_many(uuid[]), public.docs_required_get(),
  public.docs_required_set(text, text[]), public.docs_required_choices() to authenticated;
revoke execute on function public._ff_docs_missing(uuid, uuid), public._docs_required_items(uuid, text) from public, anon, authenticated;
