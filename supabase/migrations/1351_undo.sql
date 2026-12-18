-- Undo for 1351: puts back the free days and the import slab rule as they were on live on 17 Dec before 1351
-- (standard boxes 7 free days, special boxes 5, both directions; import slabs counted on the tariff's free days).
update public.dnd_tariffs
   set free_days = case equipment_class when 'standard' then 7 else 5 end
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';

update public.kl_settings
   set value = '"standard_free_days"'::jsonb,
       note = 'Decision 2: import slabs count from discharge on the tariff free days; extra customer free days do not restart the slabs',
       pending_decision = false,
       updated_by = 'undo 1351',
       updated_at = now()
 where tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and key = 'import_slabs_from';
