-- Renumbered 1274 on 17 Dec: 1273 is also RKS tax invoice numbers (another session). This file was APPLIED LIVE on 17 Dec as "1273";
-- its saved copy in the database is still named public._functions_1273_before (the undo uses that name).
-- 1273 proof: run in one go; it ends with ROLLBACK_RESULT so nothing is kept (Kinetic Admin test login; a TEST quotation is made and rolled back).
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  b_doc text; a_doc text; b_q text; a_q text; r text; v_prev text;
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
select prosrc into v_prev from pg_proc where proname = 'ff_doc_number_preview';
b_doc := pg_temp.try_as('K_ADMIN', $q$select public.ff_doc_number_preview('CAN')$q$);
r := pg_temp.try_as('K_ADMIN', $q$select public.new_quotation(null, 'TEST proof 1273 A', 'Sea FCL', null, null, null, null, null, null, null, null)::text$q$);
b_q := r || ' -> ' || coalesce((select quote_no from public.quotations where id::text = substr(r, 10)), '?');
execute $mig0$create or replace function public._doc_prefix(p_tenant uuid) returns text
language sql stable security definer set search_path = public as $$
  select case when public.is_rks_tenant(p_tenant) then 'RKS'
              when public.kl_tenant(p_tenant) then 'KL'
              else upper(public._co_short(p_tenant)) end
$$$mig0$;
execute $mig1$revoke all on function public._doc_prefix(uuid) from public, anon$mig1$;
execute $mig2$grant execute on function public._doc_prefix(uuid) to authenticated$mig2$;
execute $mig3$create table if not exists public._functions_1273_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('ff_doc_number_preview', 'issue_ff_document', 'new_quotation')$mig3$;
execute $mig5$revoke all on public._functions_1273_before from anon, authenticated$mig5$;
execute $mig4$do $m$
declare c record; v_new text; f text;
begin
  if (select count(*) from public._functions_1273_before) <> 3 then raise exception '1273: expected 3 functions.'; end if;
  for f in select name from public._functions_1273_before loop
    select def into v_new from public._functions_1273_before where name = f;
    for c in select * from (values
        ('ff_doc_number_preview', 'return ''RKS/'' ||', 'return public._doc_prefix(public.auth_tenant_id()) || ''/'' ||'),
        ('issue_ff_document', 'v_no := ''RKS/'' ||', 'v_no := public._doc_prefix(s.tenant_id) || ''/'' ||'),
        ('new_quotation', 'v_no := ''RKSQ'' ||', 'v_no := public._doc_prefix(public.auth_tenant_id()) || ''Q'' ||')
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1273: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('ff_doc_number_preview', 'issue_ff_document', 'new_quotation')
              and (prosrc like '%''RKS/''%' or prosrc like '%''RKSQ''%')) then
    raise exception '1273: a fixed RKS prefix is left.';
  end if;
end $m$$mig4$;
a_doc := pg_temp.try_as('K_ADMIN', $q$select public.ff_doc_number_preview('CAN')$q$);
r := pg_temp.try_as('K_ADMIN', $q$select public.new_quotation(null, 'TEST proof 1273 B', 'Sea FCL', null, null, null, null, null, null, null, null)::text$q$);
a_q := r || ' -> ' || coalesce((select quote_no from public.quotations where id::text = substr(r, 10)), '?');
res := res || (case when public._doc_prefix(v_r) = 'RKS' then 'PROOF OK: RKS unchanged: prefix RKS (RKS/CAN/..., RKSQ...)' else 'PROOF FAILED: RKS prefix ' || public._doc_prefix(v_r) end);
res := res || (case when public._doc_prefix(v_f) = 'FEDREX' then 'PROOF OK: Fedrex would get FEDREX/... (has none today)' else 'PROOF FAILED: Fedrex prefix ' || public._doc_prefix(v_f) end);
res := res || (case when b_doc like 'allowed: RKS/CAN/%' and a_doc like 'allowed: KL/CAN/20%/0001'
                    then 'PROOF OK: Kinetic document number: before ' || b_doc || '; now ' || a_doc else 'PROOF FAILED: doc before ' || b_doc || ' after ' || a_doc end);
res := res || (case when b_q like '%-> RKSQ%' and a_q like '%-> KLQ%'
                    then 'PROOF OK: Kinetic quotation: before ' || b_q || '; now ' || a_q else 'PROOF FAILED: quotation before ' || b_q || ' after ' || a_q end);
res := res || (case when not exists (select 1 from pg_proc where proname in ('ff_doc_number_preview','issue_ff_document','new_quotation') and (prosrc like '%''RKS/''%' or prosrc like '%''RKSQ''%'))
                    then 'PROOF OK: no fixed RKS prefix left in the 3 functions' else 'PROOF FAILED: fixed prefix left' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
