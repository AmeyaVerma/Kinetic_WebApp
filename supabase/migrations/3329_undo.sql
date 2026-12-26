-- Undo 3329: the old hold reasons and rights back
update public.ff_shipments f set hold_reason = v.was from (values
  ('RKSF2627000039', 'Cancelled', 'Cancelled by customer'),
  ('RKSF2627000034', 'Other: Wrong booking, to be resued', 'Number free to reuse: Wrong booking'),
  ('RKSF2627000043', 'Other: To be reused later', 'Number free to reuse')) v(ref, was, new)
 where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and f.ref = v.ref and f.on_hold and f.hold_reason = v.new;
insert into public.access_grants (tenant_id, user_id, key)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', v.uid, v.key from (values
  ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'rb.lifecycle.skip.use'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'rb.lifecycle.skip.use'),
  ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'rb.reuse.use')) v(uid, key) on conflict do nothing;
