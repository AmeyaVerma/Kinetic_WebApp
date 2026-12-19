-- 0197 Phase 8: copy the Kinetic Line customer parties into the RKS Parties master (RKS has only one test party today).
-- WHAT IT DOES: inserts one RKS party for each real (not test) Kinetic customer party that is not a placeholder.
-- WHAT IT NEVER DOES: change or delete any Kinetic record, copy the old portal logins (legacy_username / legacy_password),
--   copy the placeholders "TO ORDER" and "SAME AS CONSIGNEE", or copy a test party. Running it twice adds nothing (source_party_id).
-- Each copy keeps the Kinetic party code (PTY-nnnnn), and carries source_party_id so it can be traced back.
-- Needs Ameya's yes (real data). Duplicates are NOT merged here: the merge tool proposes, Siddharth decides.
insert into public.parties (tenant_id, code, legal_name, display_name, party_type, roles, address_line, city, state, postal_code, country, address_raw,
                            pan, gstin, iec, tax_id, email, phone, sales_person, status, party_role, aliases, remarks, source_party_id)
select r.id,
       case when exists (select 1 from public.parties x where x.tenant_id = r.id and x.code = k.code) then k.code || '-K' else k.code end,
       k.legal_name, k.display_name, k.party_type, k.roles, k.address_line, k.city, k.state, k.postal_code, k.country, k.address_raw,
       k.pan, k.gstin, k.iec, k.tax_id, k.email, k.phone, k.sales_person, 'Active', k.party_role, k.aliases, k.remarks, k.id
  from public.parties k
  join public.tenants r on r.name ilike 'rks%'
 where k.tenant_id = (select id from public.tenants where name = 'Kinetic Line')
   and not k.is_test and k.merged_into is null and k.party_type <> 'Control'
   and k.roles @> array['Customer']::text[]
   and upper(trim(coalesce(k.legal_name, k.display_name, ''))) not in ('TO ORDER', 'TO THE ORDER', 'SAME AS CONSIGNEE')
   and not exists (select 1 from public.parties x where x.tenant_id = r.id and x.source_party_id = k.id);
