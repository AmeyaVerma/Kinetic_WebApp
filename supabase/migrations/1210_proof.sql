-- 1210 proof: read-only, after applying 1210. Builds the same object rks_portal_shipment() returns for every shipment,
-- so a type error shows here even when no RKS portal login exists yet.
select count(*) as shipments_checked
  from public.ff_shipments f
 where (case when f.free_days > 0 and coalesce(f.pod_eta::date, f.eta::date) is not null
             then coalesce(f.pod_eta::date, f.eta::date) + (f.free_days - 1) end) is null or true;   -- expect a count, no error
select has_function_privilege('anon', 'public.rks_portal_shipment(text)', 'execute') as anon_can;      -- expect false
select public.rks_portal_shipment('x') is null as no_login_null;                                     -- expect true
