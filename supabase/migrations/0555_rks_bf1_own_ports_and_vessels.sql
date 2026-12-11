-- 0555 (RKS bug fix BF1, bug 30, Ameya yes 11 Dec): RKS sees only RKS's own ports, vessels and voyages (air ports stay shared: RKS has none of its own). Kinetic and Fedrex unchanged.
-- 1. The 15 port cells on 6 RKS bookings that pointed at Kinetic's port rows are re-pointed to RKS's own port with the same code (list in BF1_REPOINT_DRYRUN.md).
-- 2. A restrictive read rule: an RKS session reads only rows of its own company in these masters (the old "shared master readable" rule stays for Kinetic).
update public.ff_shipments f set origin_port_id = r.id from public.sea_ports s, public.sea_ports r
 where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.id = f.origin_port_id and s.tenant_id <> f.tenant_id and r.tenant_id = f.tenant_id and upper(r.code) = upper(s.code);
update public.ff_shipments f set port_of_loading_id = r.id from public.sea_ports s, public.sea_ports r
 where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.id = f.port_of_loading_id and s.tenant_id <> f.tenant_id and r.tenant_id = f.tenant_id and upper(r.code) = upper(s.code);
update public.ff_shipments f set destination_port_id = r.id from public.sea_ports s, public.sea_ports r
 where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.id = f.destination_port_id and s.tenant_id <> f.tenant_id and r.tenant_id = f.tenant_id and upper(r.code) = upper(s.code);

do $do$
declare t text;
begin
  foreach t in array array['sea_ports', 'vessels', 'vessel_voyages', 'sea_port_terminals'] loop
    execute format('drop policy if exists rks_own_rows_only on public.%I', t);
    execute format('create policy rks_own_rows_only on public.%I as restrictive for select to authenticated using (not public.is_rks_tenant(public.auth_tenant_id()) or tenant_id = public.auth_tenant_id())', t);
  end loop;
end $do$;
