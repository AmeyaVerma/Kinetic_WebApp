-- Undo 2420: takes "Filed on Odex" off RKS's import lists. A step that already has ticks is switched off (active = false) so its
-- history stays; an unused one is deleted. Open imports re-count their steps.
begin;

update public.lifecycle_steps st
   set active = false
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and st.code = 'imp_odex_filing'
   and exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);

delete from public.lifecycle_steps st
 where st.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and st.code = 'imp_odex_filing'
   and not exists (select 1 from public.ff_lifecycle_ticks t where t.step_id = st.id);

do $$ declare r record; begin
  for r in select s.id from public.ff_shipments s
            where s.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid and s.booking_type = 'Import'
              and s.deleted_at is null and s.closed_at is null and not coalesce(s.lc_closed, false)
  loop perform public.ff_recompute_lifecycle(r.id); end loop;
end $$;

commit;
