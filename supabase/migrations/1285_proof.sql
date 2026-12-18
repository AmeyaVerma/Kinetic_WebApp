-- 1285 proof (read only): the function now names the company's own agent; count of Kinetic BL checks so far.
select position('%KINETIC%' in pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure)) > 0 as kinetic_aware,
       (select count(*) from public.bl_checks where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd') as kinetic_bl_checks;
