-- Undo 2130: drops rks_release_hold() and takes the "Shipment on hold by agent" step off RKS's import lists.
-- A step that already has ticks is switched off (active = false) so its history stays; an unused one is deleted.
begin;

drop function if exists public.rks_release_hold();

update public.lifecycle_steps st
   set active = false
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and st.code = 'imp_agent_hold'
   and exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);

delete from public.lifecycle_steps st
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and st.code = 'imp_agent_hold'
   and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);

commit;
