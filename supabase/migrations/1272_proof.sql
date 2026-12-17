-- Renumbered 1272 on 17 Dec: 1270 and 1271 were also used by other sessions (TDS slabs, invoice line edits). This file was APPLIED LIVE on 17 Dec as "1270";
-- its saved copy in the database is still named public._functions_1270_before (the undo uses that name).
-- 1270 proof: run in one go; it ends with ROLLBACK_RESULT so nothing is kept. Kinetic Admin test login; a bill id that does not exist, so nothing is written.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  b text; a text; v_sql text := $q$select public.zoho_begin_bill('00000000-0000-0000-0000-000000001270'::uuid, null)::text$q$;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example';
update public.profiles set active_tenant_id = v_k where id in (select uid from _who);
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;
b := pg_temp.try_as('K_ADMIN', v_sql);
execute $mig0$create table if not exists public._functions_1270_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname = 'zoho_begin_bill'$mig0$;
execute $mig1$revoke all on public._functions_1270_before from anon, authenticated$mig1$;
execute $mig2$do $m$
declare v_new text; v_old text := 'if v_t is null or not public.is_rks_tenant(v_t) then raise exception ''Not allowed.''';
begin
  if (select count(*) from public._functions_1270_before) <> 1 then raise exception '1270: expected 1 function.'; end if;
  select def into v_new from public._functions_1270_before;
  if (length(v_new) - length(replace(v_new, v_old, ''))) / length(v_old) <> 1 then
    raise exception '1270: zoho_begin_bill does not contain the expected text exactly once; nothing changed.';
  end if;
  execute replace(v_new, v_old, 'if v_t is null or not public.ff_rules_tenant(v_t) then raise exception ''Not allowed.''');
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'zoho_begin_bill' and prosrc like '%is_rks_tenant(%') then
    raise exception '1270: zoho_begin_bill is still RKS-only.';
  end if;
end $m$$mig2$;
a := pg_temp.try_as('K_ADMIN', v_sql);
res := res || (case when public.ff_rules_tenant(v_r) and public.is_rks_tenant(v_r) then 'PROOF OK: RKS unchanged (the check gives RKS the same answer, true, before and after)' else 'PROOF FAILED: RKS' end);
res := res || (case when not public.ff_rules_tenant(v_f) and not public.is_rks_tenant(v_f) then 'PROOF OK: Fedrex unchanged (still Not allowed)' else 'PROOF FAILED: Fedrex' end);
res := res || (case when b like 'refused: Not allowed.%' and a like 'refused: That bill does not exist.%'
                    then 'PROOF OK: Kinetic Admin now passes the company check and reaches the bill itself (before: ' || b || '; now: ' || a || ')' else 'PROOF FAILED: before ' || b || ' after ' || a end);
res := res || (case when not exists (select 1 from pg_proc where proname = 'zoho_begin_bill' and prosrc like '%is_rks_tenant(%') then 'PROOF OK: zoho_begin_bill no longer RKS-only' else 'PROOF FAILED: still RKS-only' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
