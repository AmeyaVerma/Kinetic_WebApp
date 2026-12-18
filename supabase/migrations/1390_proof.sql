-- 1390 proof. Changes nothing: it ends with an error on purpose, so its temporary changes are rolled back, and the error
-- text is the result. Run after 1390 (or after the 1390 text in the same run, to prove before applying).
-- Person: one Admin of Kinetic and RKS (sample below). For the test the saved company is set to Kinetic and the RKS data-use
-- acceptance is removed (both rolled back). Expected with 1390:
--   header rks     -> data_use_pending true,  auth_tenant_id NULL (RKS notice must be accepted first), kyc_tenant rks
--   header kinetic -> data_use_pending false, auth_tenant_id kinetic, kyc_tenant kinetic
--   header fedrex  -> not a member: auth_tenant_id NULL, kyc_tenant NULL
--   no header      -> as before 1390 (saved company kinetic)
do $$
declare
  u uuid := '0137b53c-1264-43df-82ca-938a564fc977';
  kin uuid := (select id from public.tenants where portal_code = 'kinetic');
  rks uuid := (select id from public.tenants where portal_code = 'rks');
  h text; out text := ''; pend boolean; ati text; kyc text;
begin
  update public.profiles set active_tenant_id = kin where id = u;
  delete from public.data_use_acceptances where user_id = u and tenant_id = rks;
  foreach h in array array['', 'rks', 'kinetic', 'fedrex'] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    perform set_config('request.headers', case when h = '' then '{}' else json_build_object('x-sd-company', h)::text end, true);
    pend := public.data_use_pending(u);
    ati := coalesce((select portal_code from public.tenants where id = public.auth_tenant_id()), 'NULL');
    kyc := coalesce((select portal_code from public.tenants where id = public.kyc_tenant()), 'NULL');
    out := out || E'\n[' || coalesce(nullif(h, ''), 'none') || '] pending=' || pend || ' auth_tenant=' || ati || ' kyc_tenant=' || kyc;
  end loop;
  raise exception 'PROOF 1390 (rolled back)%', out;
end $$;
