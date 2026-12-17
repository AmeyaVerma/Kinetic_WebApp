-- 1281 proof: run in one go; it ends with ROLLBACK_RESULT so nothing is kept.
-- A. GSTIN check: a TEST party (India, no GSTIN, not confirmed) in each company and a proforma for each, before and after 1281.
--    Expected: RKS refused before and after (unchanged); Kinetic allowed before, refused after; Fedrex allowed before and after.
-- B. Step files: an Admin of each company adds a file to a closing step of one of its own bookings, with a path that is not allowed,
--    so nothing is ever written. Expected: RKS reaches the path check before and after (unchanged); Kinetic gets
--    "This step does not take files" before and reaches the path check after.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  pk uuid; pr uuid; pf uuid; kb text; rb text; fb text; ka text; ra text; fa text;
  sk uuid; sr uuid; ck text; cr text; bk text; br text; ak text; ar text;
begin
insert into public.parties (tenant_id, legal_name, display_name, country, gst_treatment) values (v_k, 'TEST 1281 Kinetic No GSTIN Pvt Ltd', 'TEST 1281 Kinetic No GSTIN Pvt Ltd', 'India', 'business_none') returning id into pk;
insert into public.parties (tenant_id, legal_name, display_name, country, gst_treatment) values (v_r, 'TEST 1281 RKS No GSTIN Pvt Ltd', 'TEST 1281 RKS No GSTIN Pvt Ltd', 'India', 'business_none') returning id into pr;
insert into public.parties (tenant_id, legal_name, display_name, country, gst_treatment) values (v_f, 'TEST 1281 Fedrex No GSTIN Pvt Ltd', 'TEST 1281 Fedrex No GSTIN Pvt Ltd', 'India', 'business_none') returning id into pf;
create function pg_temp.pf(p_t uuid, p_party uuid) returns text language plpgsql as $f$
begin
  insert into public.invoices (tenant_id, series, type, doc_kind, made_in_erp, party_id, is_test) values (p_t, 'TEST1281', 'AR', 'Proforma', true, p_party, true);
  return 'allowed';
exception when others then return 'refused: ' || sqlerrm;
end $f$;
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who select 'K', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_k and m.role = 'admin' and p.status = 'Active' and p.active_tenant_id = v_k and not public.data_use_pending(p.id) limit 1;
insert into _who select 'R', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_r and m.role = 'admin' and p.status = 'Active' and p.active_tenant_id = v_r and not public.data_use_pending(p.id) limit 1;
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
-- the step list is read as the company's own Admin (ff_steps_for needs a signed-in person)
select s.id into sk from public.ff_shipments s where s.tenant_id = v_k and s.deleted_at is null order by s.created_at limit 1;
select s.id into sr from public.ff_shipments s where s.tenant_id = v_r and s.deleted_at is null order by s.created_at limit 1;
ck := nullif(substring(pg_temp.try_as('K', format($q$select x.code from public.ff_steps_for(%L) x where x.is_closing limit 1$q$, sk)) from '^allowed: (.*)$'), '');
cr := nullif(substring(pg_temp.try_as('R', format($q$select x.code from public.ff_steps_for(%L) x where x.is_closing limit 1$q$, sr)) from '^allowed: (.*)$'), '');
kb := pg_temp.pf(v_k, pk); rb := pg_temp.pf(v_r, pr); fb := pg_temp.pf(v_f, pf);
bk := pg_temp.try_as('K', format($q$select public.add_ff_step_file(%L, %L, 'not-allowed/1281.pdf', '1281.pdf', 10, 'application/pdf')::text$q$, sk, ck));
br := pg_temp.try_as('R', format($q$select public.add_ff_step_file(%L, %L, 'not-allowed/1281.pdf', '1281.pdf', 10, 'application/pdf')::text$q$, sr, cr));
execute $mg0$create table if not exists public._kr8_gstin_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('guard_invoice_party_gstin', 'add_ff_step_file')$mg0$;
execute $mg1$revoke all on public._kr8_gstin_before from anon, authenticated$mg1$;
execute $mg2$do $m$
declare c record; v_new text;
begin
  if (select count(*) from public._kr8_gstin_before) <> 2 then raise exception '1281: expected 2 functions.'; end if;
  for c in select * from (values
      ('guard_invoice_party_gstin', 'if not public.is_rks_tenant(new.tenant_id) then return new; end if;',
                                    'if not public.ff_rules_tenant(new.tenant_id) then return new; end if;  -- 1281: RKS and Kinetic'),
      ('add_ff_step_file', 'and not public.is_rks_tenant(s.tenant_id) then raise exception',
                           'and not public.ff_rules_tenant(s.tenant_id) then raise exception')  -- 1281: RKS and Kinetic
    ) as t(fn, old_text, new_text)
  loop
    select def into v_new from public._kr8_gstin_before where name = c.fn;
    if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
      raise exception '1281: % does not contain the expected text exactly once; nothing changed.', c.fn;
    end if;
    execute replace(v_new, c.old_text, c.new_text);
  end loop;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('guard_invoice_party_gstin', 'add_ff_step_file') and prosrc like '%is_rks_tenant(%') then
    raise exception '1281: still RKS-only.';
  end if;
end $m$$mg2$;
ka := pg_temp.pf(v_k, pk); ra := pg_temp.pf(v_r, pr); fa := pg_temp.pf(v_f, pf);
ak := pg_temp.try_as('K', format($q$select public.add_ff_step_file(%L, %L, 'not-allowed/1281.pdf', '1281.pdf', 10, 'application/pdf')::text$q$, sk, ck));
ar := pg_temp.try_as('R', format($q$select public.add_ff_step_file(%L, %L, 'not-allowed/1281.pdf', '1281.pdf', 10, 'application/pdf')::text$q$, sr, cr));
res := res || (case when rb like 'refused:%has no GSTIN%' and ra = rb then 'PROOF OK: A. RKS unchanged (refused before and after)' else 'PROOF FAILED: A. RKS before ' || rb || ' / after ' || ra end);
res := res || (case when kb = 'allowed' and ka like 'refused:%has no GSTIN%' then 'PROOF OK: A. Kinetic now checked (before: allowed; now: ' || ka || ')' else 'PROOF FAILED: A. Kinetic before ' || kb || ' / after ' || ka end);
res := res || (case when fb = 'allowed' and fa = 'allowed' then 'PROOF OK: A. Fedrex unchanged (not checked)' else 'PROOF FAILED: A. Fedrex before ' || fb || ' / after ' || fa end);
res := res || (case when br like 'refused: That file path is not allowed%' and ar = br then 'PROOF OK: B. RKS unchanged (step ' || coalesce(cr, '?') || ' reaches the path check before and after)' else 'PROOF FAILED: B. RKS before ' || br || ' / after ' || ar end);
res := res || (case when bk like 'refused: This step does not take files%' and ak like 'refused: That file path is not allowed%' then 'PROOF OK: B. Kinetic step ' || ck || ' now takes files (before: ' || bk || '; now: ' || ak || ')' else 'PROOF FAILED: B. Kinetic (' || coalesce(ck, 'no closing step found') || ') before ' || bk || ' / after ' || ak end);
res := res || (case when not exists (select 1 from pg_proc where proname in ('guard_invoice_party_gstin', 'add_ff_step_file') and prosrc like '%is_rks_tenant(%') then 'PROOF OK: neither function is RKS-only now' else 'PROOF FAILED: still RKS-only' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
