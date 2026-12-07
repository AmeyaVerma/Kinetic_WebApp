-- 0252 (Kinetic K2b: shared masters). APPLIED 7 Dec 2026 on Ameya's yes (as k2b_shared_masters_0252). Written 7 Dec 2026.
-- Findings from the read-only check (7 Dec):
--   * Parties: all 229 RKS parties are already copies of Kinetic's (source_party_id set), RKS has 0 of its own. Kinetic holds the full list
--     (232 real + 3 test). The "copy once" is therefore already done; nothing to copy. Party codes already count separately inside each company.
--   * Vessels (2491), voyages (226), sea ports (734), ICDs (13064), CFS, air ports, empty depots, document fees are owned by Kinetic;
--     RKS already READS them through the "shared master readable" policy. Nothing to move.
--   * Shipping lines: identical 20 names in both companies.
--   * Incoterms: RKS has 11, Kinetic has 0 (its Incoterm picker had nothing to show). Fixed below.
--   * NOT touched (needs a decision, see FOR_TEST): container types (RKS uses codes like 20GP, Kinetic uses names like "20 ft dry"; merging
--     means re-pointing live Kinetic containers and bookings), exchange rates (RKS has one test-looking 92 USD row, Kinetic none),
--     document fees (Kinetic 9 rows, RKS 0).

-- K2b-1. Kinetic gets the same incoterms RKS has (copied once, by code; RKS rows untouched).
insert into public.master_incoterms (tenant_id, code, name, description, active)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, r.code, r.name, r.description, r.active
from public.master_incoterms r
where r.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
  and not exists (select 1 from public.master_incoterms k where k.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid and k.code = r.code);
