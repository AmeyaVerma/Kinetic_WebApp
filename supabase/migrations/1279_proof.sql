-- 1279 proof (run after 1279). One block that ends in an exception, so everything it writes is rolled back;
-- the exception text lists each check, every one should read ok. Ran on live 17 Dec: 5 of 5 ok.
-- 1. add_ff_step_file reads the RKS-only line and is otherwise unchanged from the copy.
-- 2. As an RKS admin: a step file on an RKS import booking's "Close shipment", "Draft pushed to Zoho Books" and a line invoice step is accepted.
-- 4. As the Kinetic test admin: "Close shipment" on a Kinetic booking is still refused.
do $proof$
declare
  v_k uuid := (select id from public.tenants where name = 'Kinetic Line');
  v_r uuid := (select id from public.tenants where name = 'RKS Global Logistics');
  v_def text; v_before text; v_ff uuid; v_kff uuid; v_try text; res text[] := '{}';
  u_r uuid; u_k uuid;
begin
  select p.id into u_k from public.profiles p where p.email = 'test-admin@kinetic-test.example';
  select m.user_id into u_r from public.memberships m join public.profiles p on p.id = m.user_id
    where m.tenant_id = v_r and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1;
  update public.profiles set active_tenant_id = v_k where id = u_k;

  select pg_get_functiondef('public.add_ff_step_file(uuid,text,text,text,bigint,text)'::regprocedure) into v_def;
  select def into v_before from public._functions_1279_before;
  res := res || ('1 function has the RKS-only line, rest unchanged: ' ||
    case when v_def like '%and not public.is_rks_tenant(s.tenant_id) then raise exception ''This step does not take files.''%'
          and replace(v_def, ') and not public.is_rks_tenant(s.tenant_id) then', ' then') = replace(v_before, 'if st.is_closing', 'if (st.is_closing')
         then 'ok' else 'FAILED' end);

  select s.id into v_ff from public.ff_shipments s where s.tenant_id = v_r and s.deleted_at is null and s.booking_type = 'Import' order by s.created_at desc limit 1;
  select s.id into v_kff from public.ff_shipments s where s.tenant_id = v_k and s.deleted_at is null and s.booking_type = 'Import' order by s.created_at desc limit 1;

  perform set_config('request.jwt.claims', json_build_object('sub', u_r, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  foreach v_try in array array['imp_close', 'imp_zoho_draft', 'imp_line_freight_inv'] loop
    begin
      perform public.add_ff_step_file(v_ff, v_try, v_r::text || '/' || v_ff::text || '/STEP_FILE/proof-1279.pdf', 'proof.pdf', 100, 'application/pdf');
      res := res || ('2 RKS admin adds a file on ' || v_try || ': ok');
    exception when others then res := res || ('2 RKS admin adds a file on ' || v_try || ': FAILED ' || sqlerrm);
    end;
  end loop;
  execute 'reset role';

  if v_kff is null then res := res || '4 Kinetic close still refused: ok (no Kinetic import booking to try)'::text;
  else
    perform set_config('request.jwt.claims', json_build_object('sub', u_k, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      perform public.add_ff_step_file(v_kff, 'imp_close', v_k::text || '/' || v_kff::text || '/STEP_FILE/proof-1279.pdf', 'proof.pdf', 100, 'application/pdf');
      res := res || '4 Kinetic close still refused: FAILED it was accepted'::text;
    exception when others then
      res := res || ('4 Kinetic close still refused: ' || case when sqlerrm like '%does not take files%' then 'ok' else 'FAILED ' || sqlerrm end);
    end;
    execute 'reset role';
  end if;
  raise exception 'PROOF 1279 (all rolled back) | %', array_to_string(res, ' | ');
end $proof$;
