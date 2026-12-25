-- 1995 (Ameya, 19 Dec 2026: "change to Do request raised"): rename RKS's import lifecycle step
-- "DO order raised on the line's portal" (imp_odex, Sea FCL and Sea LCL) to "DO request raised".
-- Label only: the step's code, role (Documentation), DSR ODEX date and stage all key on the code, so nothing else changes.
-- RKS only; Kinetic Line's copy of the step is left as it is.
-- Ticks copy the step name when ticked; live ticks on this step get the new name too.
-- Undo: 1995_undo.sql.
begin;

update public.ff_lifecycle_ticks t
   set step_name = 'DO request raised'
  from public.lifecycle_steps s
 where s.id = t.step_id
   and s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and s.code = 'imp_odex'
   and t.step_name = 'DO order raised on the line''s portal';

update public.lifecycle_steps
   set name = 'DO request raised'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and code = 'imp_odex'
   and name = 'DO order raised on the line''s portal';

commit;
