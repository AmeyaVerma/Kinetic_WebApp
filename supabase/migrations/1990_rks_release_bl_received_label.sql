-- 1990 (Ameya, 19 Dec 2026: "change to release bl received"): rename RKS's import lifecycle step
-- "OBL received or MBL released (optional)" (imp_obl_received, Sea FCL and Sea LCL, added in 1590) to
-- "Release BL received (optional)". Label only: the step's code, choice (Original / Telex / SWB), files and the BL pending list
-- all key on the code, so nothing else changes. RKS only; Kinetic and Fedrex have no such step.
-- Ticks copy the step name when ticked; any live tick on this step gets the new name too (none on 19 Dec).
-- Undo: 1990_undo.sql.
begin;

update public.lifecycle_steps
   set name = 'Release BL received (optional)'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and code = 'imp_obl_received'
   and name = 'OBL received or MBL released (optional)';

update public.ff_lifecycle_ticks t
   set step_name = 'Release BL received (optional)'
  from public.lifecycle_steps s
 where s.id = t.step_id
   and s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and s.code = 'imp_obl_received'
   and t.step_name = 'OBL received or MBL released (optional)';

commit;
