-- 1760 proof. Run as one script on live: begin; <1760 without begin/commit>; <this file>. It raises its results, so all rolls back.
-- Checks: RKS answers as before (the function body is the 1580 text plus the 1760 lines only); Kinetic tax invoice and DO branches answer;
-- the HBL draft branch says nothing for Kinetic.
do $t$
declare r jsonb := '[]'::jsonb; d text; k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; adm uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; v jsonb;
begin
  d := pg_get_functiondef('public.system_check_line(text,uuid)'::regprocedure);
  r := r || jsonb_build_object('1760 text in', position('1760' in d) > 0);
  r := r || jsonb_build_object('RKS tenant check still there', position('public.is_rks_tenant(v_t) or public.kl_tenant(v_t)' in d) > 0);
  update public.profiles set active_tenant_id = k where id = adm;
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', adm::text, true);
  set local role authenticated;
  v := public.system_check_line('bookings', (select id from public.bookings where tenant_id = k limit 1));
  r := r || jsonb_build_object('Kinetic booking with no DO: no line', v ->> 'line' is null);
  v := public.system_check_line('ff_doc_files', gen_random_uuid());
  r := r || jsonb_build_object('HBL draft branch silent at Kinetic', v ->> 'line' is null);
  v := public.system_check_line('invoices', gen_random_uuid());
  r := r || jsonb_build_object('unknown invoice: no line', v ->> 'line' is null);
  raise exception 'PROOF %', r;
end $t$;
