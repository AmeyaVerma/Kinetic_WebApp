-- Takes back 4121: removes the ports that came in with the UN list, and puts codes, countries and other spellings back where nobody has changed them since.
-- A port of the list that has been used since stays, and is named at the end.
set local lock_timeout = '5s';
set local statement_timeout = '5min';
do $g$ begin if not exists (select 1 from public._functions_before where migration = 4121) then raise exception '4121 is not on this database. Nothing was changed.'; end if; end $g$;
create temp table used on commit drop as
  select p.id from public.sea_ports p where p.from_list = '2027-01-02' and (
       exists (select 1 from public.ff_shipments s where p.id in (s.origin_port_id, s.destination_port_id, s.port_of_loading_id, s.fpod_port_id) or (s.tenant_id = p.tenant_id and upper(p.name) in (upper(btrim(s.port_of_loading)), upper(btrim(s.origin)), upper(btrim(s.destination)), upper(btrim(s.fpod)))))
    or exists (select 1 from public.bookings b where b.tenant_id = p.tenant_id and (upper(p.name) in (upper(btrim(b.pol)), upper(btrim(b.pod)), upper(btrim(b.port_of_receipt)), upper(btrim(b.final_place_of_discharge))) or b.vessel_legs::text like '%' || p.id || '%'))
    or exists (select 1 from public.enquiries e where p.id in (e.pol_id, e.pod_id, e.fpod_id)) or exists (select 1 from public.ff_legs l where p.id in (l.origin_port_id, l.destination_port_id)) or exists (select 1 from public.ff_tranship_vessels t where t.port_id = p.id)
    or exists (select 1 from public.vessel_voyages v where p.id in (v.pol_port_id, v.pod_port_id)) or exists (select 1 from public.lc_ports l where l.port_id = p.id) or exists (select 1 from public.lc_rates l where l.port_id = p.id)
    or exists (select 1 from public.kl_own_ports o where o.port_id = p.id) or exists (select 1 from public.sea_port_terminals t where t.port_id = p.id));
delete from public.sea_ports p where p.from_list = '2027-01-02' and p.id not in (select id from used);
update public.sea_ports p set other_names = b.other_names,
       code = case when b.code is null and p.code in ('KEMBA', 'KEEMB', 'INSAJ') then null else p.code end, country = case when b.country is null and p.country in ('Kenya', 'India') then null else p.country end
  from public._ports_4121_before b where b.id = p.id and (p.other_names is distinct from b.other_names or p.code is distinct from b.code or p.country is distinct from b.country);
update public.sea_ports set from_list = null, minor = false where id in (select id from used);
drop table public._ports_4121_before;
delete from public._functions_before where migration = 4121;
select p.name, p.code, t.company_kind kept_because_used from public.sea_ports p join used u on u.id = p.id join public.tenants t on t.id = p.tenant_id;
