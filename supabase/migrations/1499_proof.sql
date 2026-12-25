-- 1499 proof (one block, everything rolled back: the block ends with an exception that carries the results).
-- Proof run on live 19 Dec 2026 (before applying, rolled back): a ok; b ok (AX640R -> PROOF1499, logged); c ok (TEMU4053046 seal EU31836981 -> SEAL1499, logged);
-- d ok (shipper refused: "That field cannot be taken from the BL."; unknown container refused); e staff with the ticks: allowed (vessel), logged.
-- Applies 1499 inside the block, then on RKS booking RKSF2627000007, as the Admin login (Siddharth first) and a staff login:
--   a. bl_use_value exists, security definer, anon cannot run it;
--   b. Admin takes the voyage from the BL: the booking's voyage changes, one bl_sync_log row 'use_bl' with before and after;
--   c. Admin takes the seal of the first container from the BL: that container's seal changes, logged;
--   d. a field that is not allowed (shipper) and a container not on the booking are refused, nothing changes;
--   e. staff: allowed or refused by their own ticks (shown as info).
-- Expected: the final error message lists lines starting "ok" (or "info"), none "FAIL".
do $proof$
declare res text[] := '{}'; v_rks uuid; v_ff uuid; v_voy text; v_box text; v_seal text; v_txt text; v_n int;
begin
select id into v_rks from public.tenants where id::text like '1aca8f16%' limit 1;
select id, voyage_no into v_ff, v_voy from public.ff_shipments where tenant_id = v_rks and ref = 'RKSF2627000007';
select container_no, seal_no into v_box, v_seal from public.ff_containers where ff_shipment_id = v_ff order by created_at limit 1;
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'ADMIN', m.user_id from public.memberships m join public.profiles pr on pr.id = m.user_id
  where m.tenant_id = v_rks and m.role = 'admin' order by (pr.name ilike '%siddharth%') desc limit 1;
insert into _who select 'STAFF', m.user_id from public.memberships m where m.tenant_id = v_rks and m.role = 'staff' limit 1;
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; o := 'allowed: ' || coalesce(o, ''); exception when others then o := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return o;
end $f$;

-- @@1499@@

-- a.
res := res || (case when (select prosecdef from pg_proc where oid = to_regprocedure('public.bl_use_value(uuid,text,text,text,uuid)'))
  and not has_function_privilege('anon', 'public.bl_use_value(uuid,text,text,text,uuid)', 'execute') then 'ok' else 'FAIL' end || ' a. bl_use_value: definer, no anon');
-- b.
v_txt := pg_temp.try_as('ADMIN', format('select public.bl_use_value(%L, %L, %L)::text', v_ff, 'voyage_no', 'PROOF1499'));
res := res || (case when v_txt like 'allowed%' and (select voyage_no from public.ff_shipments where id = v_ff) = 'PROOF1499'
  and exists (select 1 from public.bl_sync_log where ff_shipment_id = v_ff and source = 'use_bl' and after ->> 'voyage_no' = 'PROOF1499' and before ->> 'voyage_no' = v_voy)
  then 'ok' else 'FAIL' end || ' b. voyage from BL (' || coalesce(v_voy, '-') || ' -> PROOF1499): ' || v_txt);
-- c.
v_txt := pg_temp.try_as('ADMIN', format('select public.bl_use_value(%L, %L, %L, %L)::text', v_ff, 'seal_no', 'SEAL1499', lower(v_box)));
res := res || (case when v_txt like 'allowed%' and (select seal_no from public.ff_containers where ff_shipment_id = v_ff and container_no = v_box) = 'SEAL1499'
  then 'ok' else 'FAIL' end || ' c. seal of ' || v_box || ' from BL (' || coalesce(v_seal, '-') || ' -> SEAL1499): ' || v_txt);
-- d.
v_txt := pg_temp.try_as('ADMIN', format('select public.bl_use_value(%L, %L, %L)::text', v_ff, 'shipper', 'X'));
res := res || (case when v_txt like 'refused%' then 'ok' else 'FAIL' end || ' d. shipper refused: ' || v_txt);
v_txt := pg_temp.try_as('ADMIN', format('select public.bl_use_value(%L, %L, %L, %L)::text', v_ff, 'seal_no', 'X', 'ABCU1234567'));
res := res || (case when v_txt like 'refused%' then 'ok' else 'FAIL' end || ' d. unknown container refused: ' || v_txt);
-- e.
v_txt := pg_temp.try_as('STAFF', format('select public.bl_use_value(%L, %L, %L)::text', v_ff, 'vessel_name', 'PROOF VESSEL'));
res := res || ('info e. staff vessel: ' || v_txt);
select count(*) into v_n from public.bl_sync_log where ff_shipment_id = v_ff and source = 'use_bl';
res := res || ('info log rows use_bl (rolled back): ' || v_n);
raise exception 'PROOF %', array_to_string(res, E'\n');
end $proof$;
