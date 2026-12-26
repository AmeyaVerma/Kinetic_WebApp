-- 3319 (audit F83), data correction. The 13 MSC invoices uploaded on 23 Dec with a sales invoice were filed as plain "Purchase" (kind 'other', source_file_id null).
-- The type is what each PDF says: an invoice with SEAFREIGHT on it is the line's freight invoice, the other ten are its local charges.
-- RKSF2627000010: 091592 local. 011: 088642 freight; 088691, 088690, 090739, D260053601 local. 012: D260053602 local.
-- 014: 088640 freight; 088687, 088686 local. 015: 088637 freight; 088681, 088680 local. A booking that has its line freight invoice by then is left alone and named.
do $x$
declare r record;
begin
  for r in select x.id::uuid id, x.k, d.kind, d.source_file_id, d.removed_at, d.vendor_invoice_no no from (values
      ('083fc4df-8a40-4347-882a-746c8e37dfda', 'local'), ('894b6730-e0c3-410e-8de0-fb4b5d485634', 'local'), ('8621dec7-2671-4ec8-a8a8-5dbf9c90cc03', 'freight'), ('2d5a7e14-89d6-4e6b-a3aa-a7c1246baf9f', 'local'),
      ('325315c4-b4ba-412b-9220-5a7514f223c9', 'freight'), ('7cdac7c0-fbcd-47c0-a789-b9e1f4db7b19', 'local'), ('c0273b30-a3e1-4f11-95c6-23f2c82e8cf9', 'local'), ('5a003ff4-8706-45ec-9991-a5924bf3888f', 'local'),
      ('fa71a589-ea14-4b5d-8a46-e34aaf43e853', 'local'), ('19a115aa-3e0c-4e9d-9dc9-435dd534a24e', 'freight'), ('3ca350cb-b303-4586-93a4-e2826e88928f', 'local'), ('a4981c28-ea6e-41ab-9cf7-0621e298995d', 'local'),
      ('2ed7aa76-f0f4-46e2-a622-65c5deb6c7f0', 'local')) x(id, k) join public.sales_purchase_docs d on d.id = x.id::uuid
  loop
    if r.kind <> 'other' or r.source_file_id is not null or r.removed_at is not null then raise notice '3319: % changed since, left alone', r.no; continue; end if;
    begin perform public._purchase_doc_to_step(r.id, r.k);
    exception when restrict_violation then raise notice '3319: % left alone: %', r.no, sqlerrm; end;
  end loop;
end $x$;
