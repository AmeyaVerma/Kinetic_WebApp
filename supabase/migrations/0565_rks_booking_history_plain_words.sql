-- 0565 (RKS Stage 2, C4): the booking History in plain words, one sentence per change, read from the audit log.
-- Only fields in the label list below are shown. Money fields (sell, buy, rebate, profit) and internal ids are never shown.
begin;

create or replace function public.rks_booking_history(p_ff uuid)
returns table(at timestamptz, who text, what text)
language plpgsql stable security definer set search_path to 'public' as $$
declare
  labels constant jsonb := '{
    "booking_type":"Import / Export","mode":"Mode","customer_name":"Booking party","shipper":"Shipper","consignee":"Consignee","notify_party":"Notify party",
    "origin":"Port of Receipt","port_of_loading":"Port of Loading","destination":"Port of Destination","fpod":"Final destination","terminal":"Terminal",
    "vessel_name":"Vessel","voyage_no":"Voyage","pol_eta":"POL ETA","pol_etd":"POL ETD","pod_eta":"POD ETA","pod_etd":"POD ETD",
    "line_name":"Shipping line","line_booking_no":"Line booking no.","agent_name":"Agent","agent_booking_no":"Agent booking no.","mbl_no":"MBL no.","hbl_no":"HBL no.",
    "commodity":"Commodity","hs_code":"HS code","incoterm":"Incoterm","days_of_credit":"Days of credit","status":"Status","special_handling":"Special handling",
    "number_of_containers":"Number of containers","gross_weight_kg":"Gross weight (kg)","net_weight_kg":"Net weight (kg)","hazmat_status":"Hazardous","free_days":"Free days"}'::jsonb;
begin
  if not public.can_read_ff() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments f where f.id = p_ff and f.tenant_id = public.auth_tenant_id()) then return; end if;
  return query
    select x.at, x.who, x.what from (
    select a.changed_at as at,
           coalesce((select p.name from public.profiles p where p.id = a.actor_id), 'System') as who,
           case when a.action = 'INSERT' then 'created the booking'
                else (select string_agg(
                        format('changed %s from %s to %s', l.value #>> '{}', coalesce(nullif(a.old_data ->> l.key, ''), 'empty'), coalesce(nullif(a.new_data ->> l.key, ''), 'empty')), '; ' order by l.key)
                      from jsonb_each(labels) l
                      where a.old_data -> l.key is distinct from a.new_data -> l.key) end as what
      from public.audit_log a
     where a.table_name = 'ff_shipments' and a.record_id::text = p_ff::text and a.tenant_id = public.auth_tenant_id()
    ) x where x.what is not null order by x.at desc limit 100;
end $$;
revoke all on function public.rks_booking_history(uuid) from public, anon;
grant execute on function public.rks_booking_history(uuid) to authenticated;

commit;
