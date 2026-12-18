-- Rolled-back proof for 0734. Run in the SQL editor; everything is undone at the end.
begin;
select 'BEFORE no-role RKS' as k, code, display_name, roles from public.parties
 where public.is_rks_tenant(tenant_id) and coalesce(cardinality(roles), 0) = 0 and merged_into is null and party_type <> 'Control';   -- 1 row: PTY-00258 Foremost Marbles
\i 0734_parties_one_list_roles_aliases.sql
select 'AFTER no-role RKS' as k, count(*) from public.parties
 where public.is_rks_tenant(tenant_id) and coalesce(cardinality(roles), 0) = 0 and merged_into is null and party_type <> 'Control';   -- 0
select 'AFTER Foremost' as k, code, roles from public.parties where code = 'PTY-00258' and public.is_rks_tenant(tenant_id);          -- {Customer}
select 'AFTER Kinetic no-role (unchanged)' as k, count(*) from public.parties where not public.is_rks_tenant(tenant_id) and coalesce(cardinality(roles), 0) = 0;  -- 2, as before
-- a new RKS party with no role is tagged Customer; aliases_text follows aliases
insert into public.parties (tenant_id, legal_name, display_name, party_type, aliases)
select tenant_id, 'TEST NO ROLE PARTY', 'TEST NO ROLE PARTY', 'Local', array['TEST OLD NAME A','TEST OLD NAME B'] from public.parties where code = 'PTY-00258' and public.is_rks_tenant(tenant_id)
returning 'AFTER insert' as k, roles, aliases_text;                                                                                   -- {Customer}, 'TEST OLD NAME A | TEST OLD NAME B'
rollback;
