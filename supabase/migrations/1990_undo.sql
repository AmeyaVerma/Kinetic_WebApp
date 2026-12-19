-- 1990 undo: put the old step name back.
begin;

update public.lifecycle_steps
   set name = 'OBL received or MBL released (optional)'
 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and code = 'imp_obl_received'
   and name = 'Release BL received (optional)';

update public.ff_lifecycle_ticks t
   set step_name = 'OBL received or MBL released (optional)'
  from public.lifecycle_steps s
 where s.id = t.step_id
   and s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid
   and s.code = 'imp_obl_received'
   and t.step_name = 'Release BL received (optional)';

commit;
