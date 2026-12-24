-- 3329 DATA (RKS audit F23, F140, F191). Run after 3320 to 3327. Records changed, with the old values:
--  RKSF2627000039  hold reason 'Cancelled'                          -> 'Cancelled by customer'
--  RKSF2627000034  hold reason 'Other: Wrong booking, to be resued' -> 'Number free to reuse: Wrong booking'
--  RKSF2627000043  hold reason 'Other: To be reused later'          -> 'Number free to reuse'
--  (RKSF2627000035 'Other: Wrong details' is left: a person has to say what it is.)
--  Rights taken away at RKS: rb.lifecycle.skip.use from Chitra and Dhananjay (F23), rb.reuse.use from Dhananjay (F140). Their Kinetic rights stay.
-- Each line changes only a record that still has the old value.
update public.ff_shipments f set hold_reason = v.new from (values
  ('RKSF2627000039', 'Cancelled', 'Cancelled by customer'),
  ('RKSF2627000034', 'Other: Wrong booking, to be resued', 'Number free to reuse: Wrong booking'),
  ('RKSF2627000043', 'Other: To be reused later', 'Number free to reuse')) v(ref, was, new)
 where f.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and f.ref = v.ref and f.on_hold and f.hold_reason = v.was;
delete from public.access_grants g using (values
  ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'rb.lifecycle.skip.use'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'rb.lifecycle.skip.use'),
  ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'rb.reuse.use')) v(uid, key)
 where g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and g.user_id = v.uid and g.key = v.key;
