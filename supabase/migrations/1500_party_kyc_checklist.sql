-- 1500 (19 Dec 2026, Siddharth, change 1 of the 11 approved at 6:58 AM IST): KYC checklist by firm type, with a Full, Partial or
-- None status and the list of what is missing. His approved spec:
--   Pvt/Public Ltd/LLP: company PAN, GST cert, incorporation cert, Udyam or "not MSME" tick, cancelled cheque.
--   Proprietorship: owner PAN, owner Aadhaar, GST if registered, Udyam or "not MSME".
--   Partnership: firm PAN, deed, GST, one partner's PAN.
--   IEC is a must-have for shipper/consignee customers.
--   Full = all must-haves, Partial = half or more, None = under half. Badge + missing list on bookings, proformas, invoices.
-- Tenant-scoped (RKS and Kinetic share it). The blocking (change 5) and the Docs missing column (change 10) reuse party_kyc_row().
-- Choices made where the spec is silent (in docs/SIDD_NOTES_KYC.md):
--   * GST "if registered" (Proprietorship) = the party has a GSTIN on file.
--   * Overseas parties: Indian KYC does not apply, status "Not needed".
--   * No firm type yet, or Trust/HUF/Other (no list approved): status None, the missing list says why.
--   * A paper counts if not rejected, not waiting for a check (portal uploads), and not past its valid-until date.
-- A. parties: the "not MSME" tick (who and when).  B. kyc_required(): the list.  C. party_kyc_row(): the status (internal).
-- D. party_kyc_many(): status for many parties (any staff).  E. party_kyc(): one party's checklist with files (masters readers).
-- F. party_kyc_set(): firm type and the not-MSME tick.
-- Undo: 1500_undo.sql.

alter table public.parties add column if not exists kyc_not_msme boolean not null default false;
alter table public.parties add column if not exists kyc_not_msme_by text;
alter table public.parties add column if not exists kyc_not_msme_at timestamptz;

-- B. The must-have papers for a firm type. key = the party_documents.doc_kind the upload is saved with ('kyc:' || key).
create or replace function public.kyc_required(p_firm text, p_roles text[], p_has_gstin boolean)
returns table (key text, label text, ord int)
language sql immutable set search_path to 'public' as $$
  with l(key, label, ord, firms) as (values
    ('pan',           'Company PAN',              1, array['Private Limited','Public Limited','LLP']),
    ('gst',           'GST certificate',          2, array['Private Limited','Public Limited','LLP']),
    ('incorporation', 'Incorporation certificate',3, array['Private Limited','Public Limited','LLP']),
    ('udyam',         'Udyam certificate or Not MSME', 4, array['Private Limited','Public Limited','LLP','Proprietorship']),
    ('cheque',        'Cancelled cheque',         5, array['Private Limited','Public Limited','LLP']),
    ('owner_pan',     'Owner PAN',                1, array['Proprietorship']),
    ('owner_aadhaar', 'Owner Aadhaar',            2, array['Proprietorship']),
    ('gst_reg',       'GST certificate',          3, array['Proprietorship']),
    ('firm_pan',      'Firm PAN',                 1, array['Partnership']),
    ('deed',          'Partnership deed',         2, array['Partnership']),
    ('gst_p',         'GST certificate',          3, array['Partnership']),
    ('partner_pan',   'One partner''s PAN',       4, array['Partnership'])
  )
  select case when l.key in ('gst_reg','gst_p') then 'gst' when l.key = 'firm_pan' then 'pan' else l.key end, l.label, l.ord
    from l
   where p_firm = any(l.firms) and (l.key <> 'gst_reg' or coalesce(p_has_gstin, false))
  union all
  select 'iec', 'IEC certificate', 9
   where p_firm in ('Private Limited','Public Limited','LLP','Proprietorship','Partnership')
     and coalesce(p_roles, '{}') && array['Shipper','Consignee']
  order by 3
$$;

-- C. One party's status. Internal: no access check (callers check). status: Full | Partial | None | Not needed.
create or replace function public.party_kyc_row(p_party uuid)
returns table (party_id uuid, tenant_id uuid, firm_type text, status text, have_n int, need_n int, missing text[], items jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
declare p public.parties%rowtype; v_items jsonb := '[]'::jsonb; v_have int := 0; v_need int := 0; v_missing text[] := '{}'; r record; v_ok boolean;
begin
  select * into p from public.parties where id = p_party;
  if not found then return; end if;
  if p.party_type = 'Overseas' then
    return query select p.id, p.tenant_id, p.type_of_firm, 'Not needed'::text, 0, 0, '{}'::text[], '[]'::jsonb; return;
  end if;
  if coalesce(btrim(p.type_of_firm), '') = '' then
    return query select p.id, p.tenant_id, p.type_of_firm, 'None'::text, 0, 0, array['Firm type not set']::text[], '[]'::jsonb; return;
  end if;
  if p.type_of_firm not in ('Private Limited','Public Limited','LLP','Proprietorship','Partnership') then
    return query select p.id, p.tenant_id, p.type_of_firm, 'None'::text, 0, 0, array['No KYC list for ' || p.type_of_firm || ' yet']::text[], '[]'::jsonb; return;
  end if;
  for r in select * from public.kyc_required(p.type_of_firm, p.roles, coalesce(btrim(p.gstin), '') <> '') loop
    v_need := v_need + 1;
    select exists (
      select 1 from public.party_documents d
       where d.party_id = p.id
         and coalesce(d.review_status, 'Accepted') = 'Accepted'
         and (d.expires_on is null or d.expires_on >= (now() at time zone 'Asia/Kolkata')::date)
         and (d.doc_kind = 'kyc:' || r.key
              -- papers a customer sent from the portal, once accepted
              or (d.from_portal and r.key = 'pan' and d.doc_kind = 'PAN card')
              or (d.from_portal and r.key = 'gst' and d.doc_kind = 'GST certificate')
              or (d.from_portal and r.key = 'iec' and d.doc_kind = 'IEC certificate')
              or (d.from_portal and r.key = 'incorporation' and d.doc_kind = 'Company registration'))
    ) or (r.key = 'udyam' and p.kyc_not_msme) into v_ok;
    if v_ok then v_have := v_have + 1; else v_missing := v_missing || r.label; end if;
    v_items := v_items || jsonb_build_object('key', r.key, 'label', r.label, 'have', v_ok);
  end loop;
  return query select p.id, p.tenant_id, p.type_of_firm,
    case when v_need > 0 and v_have = v_need then 'Full' when v_have * 2 >= v_need then 'Partial' else 'None' end,
    v_have, v_need, v_missing, v_items;
end $$;
revoke all on function public.party_kyc_row(uuid) from public, anon, authenticated;

-- D. Status and missing list for many parties (booking header, invoice editor, lists). Any staff of the party's company.
create or replace function public.party_kyc_many(p_ids uuid[])
returns table (party_id uuid, firm_type text, status text, have_n int, need_n int, missing text[])
language sql stable security definer set search_path to 'public' as $$
  select k.party_id, k.firm_type, k.status, k.have_n, k.need_n, k.missing
    from unnest(coalesce(p_ids, '{}')) as i(id)
    cross join lateral public.party_kyc_row(i.id) k
   where public.is_staff() and k.tenant_id = public.auth_tenant_id()
$$;
revoke all on function public.party_kyc_many(uuid[]) from public, anon;
grant execute on function public.party_kyc_many(uuid[]) to authenticated;

-- E. One party's checklist with the papers behind each line (the Documents tab). Masters readers only.
create or replace function public.party_kyc(p_party uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare k record; p public.parties%rowtype;
begin
  select * into p from public.parties where id = p_party and tenant_id = public.auth_tenant_id();
  if not found or not public.can_read_masters() then return null; end if;
  select * into k from public.party_kyc_row(p_party);
  return jsonb_build_object(
    'status', k.status, 'firmType', k.firm_type, 'have', k.have_n, 'need', k.need_n, 'missing', to_jsonb(k.missing),
    'notMsme', p.kyc_not_msme, 'notMsmeBy', p.kyc_not_msme_by, 'notMsmeAt', p.kyc_not_msme_at,
    'items', coalesce((
      select jsonb_agg(it || jsonb_build_object('files', coalesce((
        select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.document_name, 'path', d.storage_path, 'by', d.uploaded_by,
                                            'at', d.uploaded_at, 'review', d.review_status, 'expiresOn', d.expires_on) order by d.uploaded_at desc)
          from public.party_documents d where d.party_id = p_party and d.doc_kind = 'kyc:' || (it->>'key')), '[]'::jsonb)))
        from jsonb_array_elements(k.items) it), '[]'::jsonb));
end $$;
revoke all on function public.party_kyc(uuid) from public, anon;
grant execute on function public.party_kyc(uuid) to authenticated;

-- F. Firm type and the "not MSME" tick, from the KYC card. Same right as editing the party.
create or replace function public.party_kyc_set(p_party uuid, p_firm text default null, p_not_msme boolean default null)
returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_name text;
begin
  if not exists (select 1 from public.parties where id = p_party and tenant_id = public.auth_tenant_id()) then
    raise exception 'That party was not found.' using errcode = 'no_data_found';
  end if;
  if not public.master_w('parties') then raise exception 'You cannot change this party.' using errcode = 'insufficient_privilege'; end if;
  if p_firm is not null and p_firm not in ('Proprietorship','Partnership','LLP','Private Limited','Public Limited','Trust','HUF','Other') then
    raise exception 'Pick a firm type from the list.' using errcode = 'check_violation';
  end if;
  select coalesce(nullif(btrim(u.name), ''), u.email) into v_name from public.profiles u where u.id = auth.uid();
  update public.parties set
    type_of_firm = coalesce(p_firm, type_of_firm),
    kyc_not_msme = coalesce(p_not_msme, kyc_not_msme),
    kyc_not_msme_by = case when p_not_msme is null then kyc_not_msme_by when p_not_msme then coalesce(v_name, 'Staff') else null end,
    kyc_not_msme_at = case when p_not_msme is null then kyc_not_msme_at when p_not_msme then now() else null end,
    updated_at = now()
  where id = p_party;
end $$;
revoke all on function public.party_kyc_set(uuid, text, boolean) from public, anon;
grant execute on function public.party_kyc_set(uuid, text, boolean) to authenticated;
