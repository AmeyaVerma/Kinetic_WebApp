-- Undo 1590 (BL pending). The new import step is switched off (not deleted) when any booking has ticked it, so its ticks keep
-- their step; it is deleted when nothing points at it. The BL type saved on "BL released" (exp_bl_released) stays: it was
-- already a lifecycle field before 1590.
begin;
drop function if exists public.rks_bl_pending_mark(uuid, text, date, text);
drop function if exists public.rks_bl_pending_set_type(uuid, text);
drop function if exists public.rks_bl_pending();
drop function if exists public.rks_bl_type_label(text);
update public.lifecycle_steps st set active = false
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and st.code = 'imp_obl_received'
   and exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);
delete from public.lifecycle_steps st
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and st.code = 'imp_obl_received'
   and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);
commit;
