-- Rolled-back proof for 0896. Run from supabase/migrations with psql as the owner. Nothing is kept.
begin;
\i 0896_party_type_from_country_gstin.sql
select 'trigger present' as check, count(*) = 1 as ok from pg_trigger where tgname = 'ac_party_type_from_country_gstin' and not tgisinternal;
select 'rule: gstin -> Local'   as check, public.party_type_auto('Overseas', 'Germany', '27AABCK1234F1Z5') = 'Local' as ok;
select 'rule: abroad -> Overseas' as check, public.party_type_auto('Local', 'Germany', null) = 'Overseas' as ok;
select 'rule: India -> Local'   as check, public.party_type_auto('Overseas', ' india ', '') = 'Local' as ok;
select 'rule: blank -> Local'   as check, public.party_type_auto('Overseas', null, null) = 'Local' as ok;
select 'rule: Control stays'    as check, public.party_type_auto('Control', 'Germany', null) = 'Control' as ok;
-- dry run: RKS parties whose saved type disagrees with the rule (nothing is changed)
select p.id, p.legal_name, p.party_type, p.country, p.gstin, public.party_type_auto(p.party_type, p.country, p.gstin) as would_be
  from public.parties p where public.is_rks_tenant(p.tenant_id) and p.party_type is distinct from public.party_type_auto(p.party_type, p.country, p.gstin)
 order by p.legal_name limit 200;
-- an RKS party moved abroad becomes Overseas; given a GSTIN it is Local again
do $$
declare pid uuid; t text;
begin
  select id into pid from public.parties where public.is_rks_tenant(tenant_id) and coalesce(party_type, '') <> 'Control' and coalesce(gstin, '') = '' limit 1;
  if pid is null then raise notice 'no RKS party without a GSTIN; skipped'; return; end if;
  update public.parties set country = 'Germany' where id = pid returning party_type into t;
  if t <> 'Overseas' then raise exception 'PROOF FAILED: % after country Germany', t; end if;
  update public.parties set country = 'India' where id = pid returning party_type into t;
  if t <> 'Local' then raise exception 'PROOF FAILED: % after country India', t; end if;
end $$;
rollback;
