-- Found in the browser test: RKS had no currency rows (the currencies master was seeded for Kinetic only), so every RKS invoice was
-- refused with "Currency INR is not active". Give every company the standard list, with INR and USD active, as Kinetic has.
insert into public.currencies (tenant_id, code, name, symbol, country, decimals, active)
select t.id, c.code, c.name, c.symbol, c.country, c.decimals, c.code in ('INR', 'USD')
  from public.tenants t
  cross join (select distinct on (code) code, name, symbol, country, decimals from public.currencies order by code, created_at) c
 where not exists (select 1 from public.currencies x where x.tenant_id = t.id and x.code = c.code);
