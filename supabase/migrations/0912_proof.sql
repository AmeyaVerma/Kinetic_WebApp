-- Rolled-back proof for 0912: kyc_decide keeps an Active RKS person Active when their KYC is rejected; nothing is kept.
begin;
\i 0912_staff_kyc_non_blocking.sql
-- 1. the new line is in the function (expect true)
select position('0912: an Active RKS person stays Active' in pg_get_functiondef('public.kyc_decide(uuid, boolean, text)'::regprocedure)) > 0 as patched;
-- 2. try it on a real RKS staff member with a Submitted KYC, as an RKS Admin, inside this transaction only (expect profile still Active, KYC Rejected)
do $$
declare a uuid; s uuid; t uuid; st text; ks text;
begin
  select k.user_id, k.tenant_id into s, t from public.employee_kyc k join public.profiles p on p.id = k.user_id
   where public.is_rks_tenant(k.tenant_id) and k.status = 'Submitted' and p.status = 'Active' limit 1;
  if s is null then
    -- no submitted KYC to try on: make one for an Active RKS staff member, inside this transaction
    select m.user_id, m.tenant_id into s, t from public.memberships m join public.profiles p on p.id = m.user_id
     where public.is_rks_tenant(m.tenant_id) and m.role = 'staff' and p.status = 'Active' limit 1;
    if s is null then raise notice 'no Active RKS staff member to try on'; return; end if;
    insert into public.employee_kyc (tenant_id, user_id, status) values (t, s, 'Submitted')
      on conflict (tenant_id, user_id) do update set status = 'Submitted';
  end if;
  select m.user_id into a from public.memberships m where m.tenant_id = t and m.role = 'admin' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = t where id = a;
  perform public.kyc_decide(s, false, '0912 proof: rejected inside a rolled-back transaction');
  select p.status, k.status into st, ks from public.profiles p join public.employee_kyc k on k.user_id = p.id and k.tenant_id = t where p.id = s;
  raise notice 'after reject: profile %, KYC % (expect Active, Rejected)', st, ks;
end $$;
rollback;
