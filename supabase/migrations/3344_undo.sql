-- Undo 3344: both were blank before.
update public.lines set free_days = null where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and free_days = 14
   and id in ('8d1186af-63c5-4831-b14f-3f8997b4ed22', 'd85c6258-ad78-4a79-b0ee-e1bc1d92b664');
