-- 1750 (19 Dec 2026, Siddharth, change 10 of the 11 approved at 6:58 AM IST): "Docs missing" before the tax invoice, Kinetic NVOCC side.
-- His approved words: "Docs missing" column on proforma list + proforma page; export: booking copy, SI, VGM, SB, approved HBL draft, MBL;
--   import: MBL, HBL, IGM no, arrival notice; plus KYC gaps and TDS letter when cut. Proforma always allowed; tax invoice button grey
--   with "Missing: ..." until clear. Required list per booking type editable per company in Settings.
-- 1530/1531/1532 (RKS team, live) built it for freight jobs (ff_shipments) and left NVOCC invoices (booking_id, no ff_shipment_id) to
-- this channel. Everything here reuses 1530: the same docs_required table and list per company (Settings > Documents), the same keys
-- (docs_required_choices) and labels, the same answer shape and the same "Missing: ..." message. Nothing is copied.
-- Kinetic only: every new path returns at once unless kl_tenant(tenant) is true (Kinetic's kinetic_rules switch). RKS and Fedrex
-- never reach it. The RKS (freight job) text of create_tax_invoice and invoice_docs_missing_many is left as it is (see the proof).
-- Needs 1730 (kl_booking_kyc_running) and 1530 applied first; stops if either is missing.
-- A. _kl_docs_missing (internal).  B. kl_docs_missing (staff reader).  C. invoice_docs_missing_many takes NVOCC proformas too.
-- D. create_tax_invoice refuses a Kinetic NVOCC sales proforma with the same "Missing: ..." message.
-- Undo: 1750_undo.sql.  Proof: 1750_proof.sql (rolled back).
-- Choices made where the spec is silent are in docs/SIDD_NOTES_KL_DOCS_MISSING.md (readings).

do $chk$
begin
  if to_regprocedure('public.kl_booking_kyc_running(uuid)') is null then
    raise exception '1750 needs 1730 (Kinetic NVOCC KYC block) applied first: kl_booking_kyc_running is missing';
  end if;
  if to_regprocedure('public._ff_docs_missing(uuid,uuid)') is null or to_regclass('public.docs_required') is null then
    raise exception '1750 needs 1530 (Docs missing before the tax invoice) applied first';
  end if;
end $chk$;

-- A ---------------------------------------------------------------------------------------------------------------------------
-- What one Kinetic NVOCC booking still lacks before its tax invoice. Same jsonb as _ff_docs_missing:
--   {booking_type, docs, kyc, kyc_note, tds, missing}. Internal: no access check (callers check). null when it does not apply.
-- A paper counts as in when the NVOCC booking shows it in any of the places the team already keeps it:
--   uploads (booking_documents, a row that is not just 'pending'), the lifecycle ticks (booking_milestones lc_ keys with a date),
--   the booking's own fields, the BL desk (bls), the DO desk (kl_delivery_orders) and generated documents (document_versions).
create or replace function public._kl_docs_missing(p_booking uuid, p_party uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_type text; up text[]; tk text[]; v_items text[]; v_docs text[] := '{}'; it text; ok boolean;
  v_house_ok boolean; v_house_draft boolean; v_mbl boolean; g record; v_kyc text; v_note text; v_tds boolean; v_lbl text;
begin
  select * into b from public.bookings where id = p_booking;
  if not found or b.module is distinct from 'nvocc' or not public.kl_tenant(b.tenant_id) then return null; end if;
  v_type := case when b.direction in ('Export', 'Import') then b.direction end;
  select coalesce(array_agg(distinct d.doc_type), '{}') into up from public.booking_documents d
   where d.booking_id = p_booking and (d.storage_path is not null or coalesce(d.status, '') <> 'pending');
  select coalesce(array_agg(m.key), '{}') into tk from public.booking_milestones m
   where m.booking_id = p_booking and m.key like 'lc\_%' and m.completed_at is not null;
  select exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status in ('Issued', 'Released')),
         exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status = 'Draft')
    into v_house_ok, v_house_draft;
  v_house_ok := v_house_ok or 'lc_hbl_issued' = any(tk) or 'lc_hbl_released' = any(tk) or 'BL' = any(up);
  v_mbl := 'Master BL' = any(up) or 'lc_mbl_received' = any(tk) or 'lc_mbl_line_released' = any(tk)
        or exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'Master' and l.status in ('Issued', 'Released'))
        or (v_type = 'Import' and coalesce(btrim(b.mbl_no), '') <> '');
  v_items := case when v_type is not null then public._docs_required_items(b.tenant_id, v_type) else '{}'::text[] end;
  foreach it in array v_items loop
    ok := case it
      when 'BOOKING_COPY' then 'Booking Copy' = any(up) or 'lc_booking_received' = any(tk)
      when 'SI' then 'SI' = any(up) or 'lc_si' = any(tk)
      when 'VGM' then 'VGM' = any(up) or 'lc_vgm' = any(tk)
        or (exists (select 1 from public.booking_containers c where c.booking_id = p_booking and c.released_at is null)
            and not exists (select 1 from public.booking_containers c where c.booking_id = p_booking and c.released_at is null and coalesce(c.vgm_kg, 0) <= 0))
      when 'SHIPPING_BILL' then 'Shipping Bill' = any(up) or 'lc_sb_leo' = any(tk) or coalesce(btrim(b.sb_number), '') <> ''
      when 'LEO' then b.leo_date is not null or 'lc_sb_leo' = any(tk)
      when 'HBL_DRAFT_APPROVED' then v_house_ok or 'lc_hbl_draft_approved' = any(tk)
      when 'HBL' then v_house_ok
      when 'MBL_DRAFT' then v_mbl or 'MBL Draft' = any(up)
      when 'MBL' then v_mbl
      when 'CI_PL' then 'Commercial Invoice + Packing List' = any(up)
      when 'IGM_NO' then coalesce(btrim(b.igm_no), '') <> ''
      when 'CAN' then 'CAN' = any(up) or 'lc_can_sent' = any(tk)
        or exists (select 1 from public.document_versions v where v.booking_id = p_booking and v.doc_type = 'can')
      when 'DO' then 'DO' = any(up) or 'lc_do_released' = any(tk)
        or exists (select 1 from public.kl_delivery_orders o where o.booking_id = p_booking and o.voided_at is null)
        or exists (select 1 from public.document_versions v where v.booking_id = p_booking and v.doc_type = 'do')
      when 'FREIGHT_CERT' then 'Freight Certificate' = any(up)
      else false end;
    if not ok then
      if it = 'HBL_DRAFT_APPROVED' and v_house_draft then v_lbl := 'HBL draft approval';
      else select c.label into v_lbl from public.docs_required_choices() c where c.item = it; end if;
      v_docs := v_docs || coalesce(v_lbl, it);
    end if;
  end loop;
  -- KYC: the bill-to party's gate (1510); it holds the tax invoice only when the KYC block holds the party (switch on, no override)
  -- and the booking is not a running one (1730: made before the switch, or under an override). Otherwise a grey note.
  if p_party is not null then
    select * into g from public.party_kyc_gate_row(p_party);
    if g.party_id is not null and g.status in ('Partial', 'None') then
      v_lbl := 'KYC ' || g.status || case when coalesce(array_length(g.missing, 1), 0) > 0 then ' (' || array_to_string(g.missing, ', ') || ')' else '' end;
      if g.blocked and not public.kl_booking_kyc_running(p_booking) then v_kyc := v_lbl; else v_note := v_lbl; end if;
    end if;
  end if;
  v_tds := public._tds_letter_pending(b.tenant_id, null, p_booking);
  return jsonb_build_object(
    'booking_type', v_type, 'docs', to_jsonb(v_docs), 'kyc', v_kyc, 'kyc_note', v_note, 'tds', v_tds,
    'missing', to_jsonb(v_docs || case when v_kyc is null then '{}'::text[] else array[v_kyc] end
                               || case when v_tds then array['TDS letter']::text[] else '{}'::text[] end));
end $$;
revoke all on function public._kl_docs_missing(uuid, uuid) from public, anon, authenticated;

-- B ---------------------------------------------------------------------------------------------------------------------------
-- The screens' reader for one NVOCC booking (any staff of the booking's company; customers, agents and other companies get nothing).
create or replace function public.kl_docs_missing(p_booking uuid, p_party uuid default null)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if auth.uid() is null or not public.is_staff() then return null; end if;
  if not exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id()) then return null; end if;
  if p_party is not null and not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = public.auth_tenant_id()) then p_party := null; end if;
  return public._kl_docs_missing(p_booking, p_party);
end $$;
revoke all on function public.kl_docs_missing(uuid, uuid) from public, anon;
grant execute on function public.kl_docs_missing(uuid, uuid) to authenticated;

-- C ---------------------------------------------------------------------------------------------------------------------------
-- The list reader: the freight job part is 1530's query word for word; a second part adds open sales proformas on a Kinetic NVOCC
-- booking (ff_shipment_id comes back null for those). Same columns, so the screens' reader is unchanged.
create or replace function public.invoice_docs_missing_many(p_ids uuid[])
returns table(invoice_id uuid, ff_shipment_id uuid, missing text[], kyc_note text)
language sql stable security definer set search_path to 'public' as $$
  with inv as (
    select i.id, i.ff_shipment_id, i.party_id from public.invoices i
     where i.id = any(coalesce(p_ids, '{}')) and i.tenant_id = public.auth_tenant_id() and public.is_staff()
       and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is not null and i.deleted_at is null
       and coalesce(i.status, '') not in ('Cancelled', 'Void')
  ), kl as ( -- 1750: Kinetic NVOCC proformas
    select i.id, i.booking_id, i.party_id from public.invoices i
     where i.id = any(coalesce(p_ids, '{}')) and i.tenant_id = public.auth_tenant_id() and public.is_staff()
       and i.type = 'AR' and i.doc_kind = 'Proforma' and i.ff_shipment_id is null and i.booking_id is not null and i.deleted_at is null
       and coalesce(i.status, '') not in ('Cancelled', 'Void') and public.kl_tenant(i.tenant_id)
  )
  select inv.id, inv.ff_shipment_id,
         coalesce((select array_agg(x) from jsonb_array_elements_text(m -> 'missing') x), '{}'),
         m ->> 'kyc_note'
    from inv cross join lateral (select public._ff_docs_missing(inv.ff_shipment_id, inv.party_id) as m) z
   where z.m is not null
  union all
  select kl.id, null::uuid,
         coalesce((select array_agg(x) from jsonb_array_elements_text(m -> 'missing') x), '{}'),
         m ->> 'kyc_note'
    from kl cross join lateral (select public._kl_docs_missing(kl.booking_id, kl.party_id) as m) z
   where z.m is not null
$$;
grant execute on function public.invoice_docs_missing_many(uuid[]) to authenticated;

-- D ---------------------------------------------------------------------------------------------------------------------------
-- create_tax_invoice: one block inserted just before the 1520 TDS block (after the 1530/1532 freight job block, which is not touched).
-- A sales proforma on a Kinetic NVOCC booking turns into the Tax Invoice only when nothing is missing. The message names papers, KYC
-- and the TDS letter together, so the KYC trigger (guard_kyc_invoice) and the 1520 TDS check never speak separately here.
-- The undo takes out exactly this text, so the function comes back byte for byte.
do $do$
declare v_def text; v_mark text := '  -- 1520: the customer cut TDS on this job';
  v_block text := $b$  -- 1750: Kinetic NVOCC, papers on the company's list, KYC and the TDS letter must be in before the Tax Invoice
  if inv.type = 'AR' and coalesce(inv.doc_kind, 'Proforma') = 'Proforma' and inv.ff_shipment_id is null and inv.booking_id is not null
     and public.kl_tenant(inv.tenant_id) then
    declare v_kdm jsonb := public._kl_docs_missing(inv.booking_id, inv.party_id);
    begin
      if v_kdm is not null and jsonb_array_length(v_kdm -> 'missing') > 0 then
        raise exception 'Missing: %. The proforma stays as it is; the Tax Invoice can be created once these are in.',
          (select string_agg(x, ', ') from jsonb_array_elements_text(v_kdm -> 'missing') x) using errcode = 'restrict_violation';
      end if;
    end;
  end if;
$b$;
begin
  select pg_get_functiondef('public.create_tax_invoice(uuid)'::regprocedure) into v_def;
  if position('-- 1750:' in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_mark, ''))) / length(v_mark) <> 1 then
    raise exception '1750: create_tax_invoice no longer has exactly one 1520 TDS block to anchor on; nothing changed';
  end if;
  if position('-- 1530:' in v_def) = 0 then
    raise exception '1750: create_tax_invoice no longer has the 1530 block; read it again before applying';
  end if;
  execute replace(v_def, v_mark, v_block || v_mark);
end $do$;
