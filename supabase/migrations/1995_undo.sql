-- 1995 undo: put the old step name back.
begin;

update public.ff_lifecycle_ticks t
   set step_name = 'DO order raised on the line''s portal'
  from public.lifecycle_steps s
 where s.id = t.step_id
   and s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and s.code = 'imp_odex'
   and t.step_name = 'DO request raised';

update public.lifecycle_steps
   set name = 'DO order raised on the line''s portal'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and code = 'imp_odex'
   and name = 'DO request raised';

commit;
