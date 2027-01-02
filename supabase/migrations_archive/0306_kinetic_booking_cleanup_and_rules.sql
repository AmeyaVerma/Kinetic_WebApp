-- 0306  KP3a: Kinetic data clean-up and the booking-rule functions that still looked at the company NAME.
-- (1) deletes the 7 empty Kinetic test shipments (refs ZZPH3-..., no containers, invoices, documents, ticks);
-- (2) fills party country "India" for Kinetic Local parties where it is certain: a valid GSTIN, a PAN, a state, or an Indian city/"India" in the address;
-- (3) adds the lines TNS and MAXICON to Kinetic (RKS already has them);
-- (4) the booking-core functions follow ff_rules_tenant instead of the name 'rks%': date steps from uploads, ETD/ETA step, invoice step sync,
--     party country guard, placeholder guard, tab_effective;
-- (5) gives Kinetic's Sales role the booking tabs, because the RKS tab defaults have no Sales row.
-- Not touched on purpose: the 7 same-name ports (different countries, so not duplicates), the 2 "TO ORDER"/"SAME AS CONSIGNEE" Control parties,
-- vessels, ICDs. 0307 turns the booking rules on for Kinetic.

-- (1)
delete from public.ff_shipments where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and ref like 'ZZPH3-%';

-- (2)
update public.parties set country = 'India'
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and coalesce(trim(country), '') = '' and party_type = 'Local'
   and ( coalesce(gstin, '') ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$' or coalesce(pan, '') <> '' or coalesce(state, '') <> ''
      or (coalesce(address_raw, '') || ' ' || coalesce(address_line, '') || ' ' || coalesce(city, '')) ~* '(india|mumbai|delhi|gujarat|maharashtra|chennai|kolkata|bangalore|bengaluru|hyderabad|pune|ahmedabad|noida|gurgaon|gurugram|kochi|mundra|nhava)' );

-- (3)
insert into public.lines (tenant_id, name, code, website, active, review_status)
select '346b813c-572d-487a-ba55-e800f04753fd', l.name, l.code, l.website, true, 'Ready'
  from public.lines l where l.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and l.name in ('TNS', 'MAXICON')
   and not exists (select 1 from public.lines k where k.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and lower(k.name) = lower(l.name));

-- (4)
do $$
declare f text; d text;
begin
  foreach f in array array['ff_doc_step_date_trg','ff_etd_step_trg','ff_invoice_step_sync','guard_party_country','guard_party_placeholder','tab_effective'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if d is null or position('is_rks_tenant(' in d) = 0 then raise exception 'unexpected function %', f; end if;
    execute replace(d, 'is_rks_tenant(', 'ff_rules_tenant(');
  end loop;
end $$;

-- (5)
insert into public.tab_grants (tenant_id, user_id, tab, granted, can_edit, updated_by)
select m.tenant_id, m.user_id, t.tab, true, true, 'KP3a (Sales had no tab defaults)'
  from public.memberships m cross join (values ('freight'), ('documents'), ('lifecycle'), ('tracker')) t(tab)
 where m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and m.role = 'sales'
on conflict do nothing;
