-- 1242 SI rule (Siddharth, 16 Dec: "also, in a booking documents tab, if we upload a SI draft, only HBL things will be mandatory,
-- please enforce this").
-- Once a booking has a current SI file (slot SI: "SI Draft from customer" on an import, "SI from shipper" on an export), the BL documents
-- that are mandatory are the HBL draft and the HBL. The MBL draft and the MBL stop being mandatory (and export's "MBL or HBL" becomes "HBL").
-- The other mandatory documents (import DO and Freight certificate; export Booking copy, SB copy, LEO) are not BL documents and stay.
-- Without an SI the lists are exactly as in 0731. The screens apply the same rule (src/lib/docChecklist.ts).
-- Where it bites: ff_missing_mandatory is what blocks "Close shipment" outside RKS and what the classic lifecycle screen lists. On RKS the
-- documents no longer block closing (1018), so there it is the Documents tab's Mandatory count, badges and step warnings.
-- NOT APPLIED. For Ameya. Undo: 1242_undo.sql. Check: 1242_proof.sql.
create or replace function public.ff_missing_mandatory(p_ff uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; out text[] := '{}';
  have text[]; v_si boolean;
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then return out; end if;
  select coalesce(array_agg(distinct f.slot), '{}') into have from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded';
  v_si := 'SI' = any(have);
  if s.booking_type = 'Import' then
    if not v_si and not ('MBL_DRAFT' = any(have)) then out := array_append(out, 'MBL draft'); end if;
    if not ('HBL_DRAFT' = any(have)) then out := array_append(out, 'HBL draft'); end if;
    if not v_si and not ('MBL' = any(have)) then out := array_append(out, 'MBL'); end if;
    if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    if not ('DO' = any(have)) then out := array_append(out, 'DO'); end if;
    if not ('FREIGHT_CERT' = any(have)) then out := array_append(out, 'Freight certificate'); end if;
  elsif s.booking_type = 'Export' then
    if not ('LEO' = any(have)) then out := array_append(out, 'LEO'); end if;
    if not ('SHIPPING_BILL' = any(have)) then out := array_append(out, 'SB copy'); end if;
    if v_si then
      if not ('HBL_DRAFT' = any(have)) then out := array_append(out, 'HBL draft'); end if;
      if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    elsif not ('MBL' = any(have) or 'HBL' = any(have)) then out := array_append(out, 'MBL or HBL'); end if;
    if not ('BOOKING_COPY' = any(have)) then out := array_append(out, 'Booking copy'); end if;
  end if;
  return out;
end $$;
