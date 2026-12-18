-- 0671 (Wave 3, Siddharth 11 Dec): on imports the step "DO order raised on Odex" belongs to Documentation, not Operations. Not applied by DEV 25.
-- owner_role decides who gets the task and the bell when the step before it is ticked (tg_task_from_step, 0208; the Documentation holder is found by the documents tick since 0315).
-- Dry run first (Ameya sees the list): select seq, mode, name, owner_role from public.lifecycle_steps
--   where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and direction = 'Import' and (code = 'imp_odex' or name ilike 'DO order raised%');
update public.lifecycle_steps set owner_role = 'Documentation'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and direction = 'Import' and (code = 'imp_odex' or name ilike 'DO order raised%')
   and owner_role is distinct from 'Documentation';
