-- 3526, data (F188, D13): the stand-in for the final yes at Kinetic, the same person as at RKS. One record: rks_invoice_approval_rules of Kinetic, stand_in was empty.
-- He is not marked away by this; it only names who gives the final yes when an Admin presses Mark away.
update public.rks_invoice_approval_rules k set stand_in = r.stand_in, updated_at = now()
  from public.rks_invoice_approval_rules r
 where public.kl_tenant(k.tenant_id) and public.is_rks_tenant(r.tenant_id) and k.stand_in is null and r.stand_in is not null and r.stand_in <> k.third_user
   and exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.user_id = r.stand_in and m.tenant_id = k.tenant_id and m.role = 'admin');
