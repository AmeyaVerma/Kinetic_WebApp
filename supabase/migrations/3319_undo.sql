-- puts the 13 back to kind 'other' and takes their Lifecycle entries off (the files themselves stay)
do $x$ declare r record; begin
  for r in select d.id, d.source_file_id from public.sales_purchase_docs d where d.path like '%/purchase-bills/%' and d.source_file_id is not null and d.id in ('083fc4df-8a40-4347-882a-746c8e37dfda',
    '894b6730-e0c3-410e-8de0-fb4b5d485634','8621dec7-2671-4ec8-a8a8-5dbf9c90cc03','2d5a7e14-89d6-4e6b-a3aa-a7c1246baf9f','325315c4-b4ba-412b-9220-5a7514f223c9','7cdac7c0-fbcd-47c0-a789-b9e1f4db7b19',
    'c0273b30-a3e1-4f11-95c6-23f2c82e8cf9','5a003ff4-8706-45ec-9991-a5924bf3888f','fa71a589-ea14-4b5d-8a46-e34aaf43e853','19a115aa-3e0c-4e9d-9dc9-435dd534a24e','3ca350cb-b303-4586-93a4-e2826e88928f',
    'a4981c28-ea6e-41ab-9cf7-0621e298995d','2ed7aa76-f0f4-46e2-a622-65c5deb6c7f0') loop
    update public.sales_purchase_docs set kind = 'other', source_file_id = null where id = r.id;
    perform set_config('app.key_change', '1', true);
    update public.ff_doc_files set deleted_at = now(), delete_reason = '3319 undone' where id = r.source_file_id;
  end loop;
  perform set_config('app.key_change', '', true);
end $x$;
