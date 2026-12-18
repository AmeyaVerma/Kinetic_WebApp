-- 0731 (Siddharth's manual test #9, 12 Dec): the documents mandatory to close an Import booking are MBL draft, HBL draft, MBL, HBL, DO and Freight certificate.
-- The Offloading letter is no longer mandatory. Export is unchanged. NOT APPLIED until Ameya says yes.
create or replace function public.ff_missing_mandatory(p_ff uuid) returns text[]
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; out text[] := '{}';
  have text[];
begin
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then return out; end if;
  select coalesce(array_agg(distinct f.slot), '{}') into have from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.deleted_at is null and coalesce(f.status, '') <> 'Superseded';
  if s.booking_type = 'Import' then
    if not ('MBL_DRAFT' = any(have)) then out := array_append(out, 'MBL draft'); end if;
    if not ('HBL_DRAFT' = any(have)) then out := array_append(out, 'HBL draft'); end if;
    if not ('MBL' = any(have)) then out := array_append(out, 'MBL'); end if;
    if not ('HBL' = any(have)) then out := array_append(out, 'HBL'); end if;
    if not ('DO' = any(have)) then out := array_append(out, 'DO'); end if;
    if not ('FREIGHT_CERT' = any(have)) then out := array_append(out, 'Freight certificate'); end if;
  elsif s.booking_type = 'Export' then
    if not ('LEO' = any(have)) then out := array_append(out, 'LEO'); end if;
    if not ('SHIPPING_BILL' = any(have)) then out := array_append(out, 'SB copy'); end if;
    if not ('MBL' = any(have) or 'HBL' = any(have)) then out := array_append(out, 'MBL or HBL'); end if;
    if not ('BOOKING_COPY' = any(have)) then out := array_append(out, 'Booking copy'); end if;
  end if;
  return out;
end $$;
