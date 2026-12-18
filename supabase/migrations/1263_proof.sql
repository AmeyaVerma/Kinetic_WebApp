-- 1263 proof (one block, everything rolled back; run in the SQL editor or psql). Applies 1263 then 1260, in that order.
-- Shows: Kinetic logins now see exactly the lifecycle steps RKS sees, as Kinetic's own rows (before: none); RKS unchanged; copy runs once.
do $proof$
declare res text[] := '{}'; res_line text; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
  rr record; v_sql text; k_before text; k_after text; r_before text; r_after text; rk_steps bigint; rk_fx bigint; rk_ticks bigint; rk_rc bigint;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_STAFF', p.id from public.profiles p where p.email = 'test-finance@kinetic-test.example' union all
(select 'R_ADMIN', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_r and m.role = 'admin' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1) union all
(select 'R_STAFF', m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
  where m.tenant_id = v_r and m.role = 'staff' and p.active_tenant_id = m.tenant_id order by m.user_id limit 1);
update public.profiles set active_tenant_id = v_k where id in (select uid from _who where tag like 'K_%');
grant select on _who to authenticated;
-- what a login sees on the lifecycle screens: active steps, as the app reads them (src/components/ops/data.ts)
create function pg_temp.steps_seen(p_tag text) returns text language plpgsql as $f$
declare v text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) || ' steps, ' || md5(coalesce(string_agg(concat_ws('|', direction, mode, seq, name, code, optional, is_closing, invoicing), ',' order by direction, mode nulls first, seq, name, code), ''))
    into v from public.lifecycle_steps where active;
  execute 'reset role';
  return v;
end $f$;
create function pg_temp.foreign_steps(p_tag text) returns bigint language plpgsql as $f$
declare v bigint;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into v from public.lifecycle_steps where tenant_id is distinct from public.auth_tenant_id();
  execute 'reset role';
  return v;
end $f$;

k_before := pg_temp.steps_seen('K_STAFF');
r_before := pg_temp.steps_seen('R_STAFF');
select count(*) into rk_steps from public.lifecycle_steps where tenant_id = v_r;
select count(*) into rk_fx from public.fx_rates where tenant_id = v_r;
select count(*) into rk_rc from public.rate_cards where tenant_id = v_r;
select count(*) into rk_ticks from public.ff_lifecycle_ticks where tenant_id = v_r;
res := res || ('INFO: before: Kinetic own steps ' || (select count(*) from public.lifecycle_steps where tenant_id = v_k)
            || ', Kinetic staff sees ' || k_before || '; Kinetic ticks on RKS steps '
            || (select count(*) from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.tenant_id = v_k and s.tenant_id = v_r));

-- ===== 1263 (file text), then run a second time to show it runs once =====
execute $mig$
do $m$
declare
  v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd';  -- Kinetic Line
  v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';  -- RKS Global Logistics
  v_n int;
begin
  if (select name from public.tenants where id = v_k) not ilike 'kinetic%' or not public.is_rks_tenant(v_r) then
    raise exception '1263: company ids do not match Kinetic / RKS.';
  end if;
  -- runs as the database, not as a login (the FX guard asks a login for a proof file; these are copies of RKS rates)
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if exists (select 1 from public.lifecycle_steps where tenant_id = v_k) then
    raise notice '1263: Kinetic already has lifecycle steps; nothing copied.';
    return;
  end if;

  create table if not exists public._copy_1263 (tbl text not null, new_id uuid not null, src_id uuid not null);
  revoke all on public._copy_1263 from anon, authenticated;

  -- lifecycle steps
  create temp table _map_1263 on commit drop as
  select s.id as src_id, gen_random_uuid() as new_id from public.lifecycle_steps s where s.tenant_id = v_r;
  insert into public.lifecycle_steps (id, tenant_id, direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field)
  select m.new_id, v_k, s.direction, s.seq, s.name, s.active, s.is_closing, s.mode, s.owner_role, s.code, s.num, s.kind, s.optional, s.doc_slots, s.invoicing, s.container_field
    from public.lifecycle_steps s join _map_1263 m on m.src_id = s.id;
  insert into public._copy_1263 select 'lifecycle_steps', new_id, src_id from _map_1263;

  -- Kinetic ticks on an RKS step -> the Kinetic copy
  update public.ff_lifecycle_ticks t set step_id = m.new_id
    from _map_1263 m
   where t.step_id = m.src_id and t.tenant_id = v_k;
  get diagnostics v_n = row_count;
  if v_n > 0 then raise notice '1263: % Kinetic ticks re-pointed to Kinetic steps.', v_n; end if;

  -- FX rates (proof file link left empty: it is in RKS's folder)
  with ins as (
    insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by, entered_by_user, source)
    select v_k, f.rate_date, f.currency, f.rate_inr, f.entered_by,
           case when exists (select 1 from public.memberships mm where mm.user_id = f.entered_by_user and mm.tenant_id = v_k) then f.entered_by_user end,
           f.source
      from public.fx_rates f where f.tenant_id = v_r
    on conflict (tenant_id, rate_date, currency) do nothing
    returning id, rate_date, currency)
  insert into public._copy_1263
  select 'fx_rates', i.id, f.id from ins i join public.fx_rates f on f.tenant_id = v_r and f.rate_date = i.rate_date and f.currency = i.currency;

  -- rate cards: copied only if RKS has any (none on 16 Dec)
  with src as (select r.*, gen_random_uuid() as new_id from public.rate_cards r where r.tenant_id = v_r),
       ins as (
    insert into public.rate_cards (id, tenant_id, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active)
    select new_id, v_k, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active from src
    returning id)
  insert into public._copy_1263 select 'rate_cards', s.new_id, s.id from src s where s.new_id in (select id from ins);
end $m$;
$mig$;
res := res || ('INFO: after first run: Kinetic steps ' || (select count(*) from public.lifecycle_steps where tenant_id = v_k)
            || ', FX ' || (select count(*) from public.fx_rates where tenant_id = v_k) || ', rate cards ' || (select count(*) from public.rate_cards where tenant_id = v_k));
execute $mig$
do $m$
declare
  v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd';  -- Kinetic Line
  v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';  -- RKS Global Logistics
  v_n int;
begin
  if (select name from public.tenants where id = v_k) not ilike 'kinetic%' or not public.is_rks_tenant(v_r) then
    raise exception '1263: company ids do not match Kinetic / RKS.';
  end if;
  -- runs as the database, not as a login (the FX guard asks a login for a proof file; these are copies of RKS rates)
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  if exists (select 1 from public.lifecycle_steps where tenant_id = v_k) then
    raise notice '1263: Kinetic already has lifecycle steps; nothing copied.';
    return;
  end if;

  create table if not exists public._copy_1263 (tbl text not null, new_id uuid not null, src_id uuid not null);
  revoke all on public._copy_1263 from anon, authenticated;

  -- lifecycle steps
  create temp table _map_1263 on commit drop as
  select s.id as src_id, gen_random_uuid() as new_id from public.lifecycle_steps s where s.tenant_id = v_r;
  insert into public.lifecycle_steps (id, tenant_id, direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field)
  select m.new_id, v_k, s.direction, s.seq, s.name, s.active, s.is_closing, s.mode, s.owner_role, s.code, s.num, s.kind, s.optional, s.doc_slots, s.invoicing, s.container_field
    from public.lifecycle_steps s join _map_1263 m on m.src_id = s.id;
  insert into public._copy_1263 select 'lifecycle_steps', new_id, src_id from _map_1263;

  -- Kinetic ticks on an RKS step -> the Kinetic copy
  update public.ff_lifecycle_ticks t set step_id = m.new_id
    from _map_1263 m
   where t.step_id = m.src_id and t.tenant_id = v_k;
  get diagnostics v_n = row_count;
  if v_n > 0 then raise notice '1263: % Kinetic ticks re-pointed to Kinetic steps.', v_n; end if;

  -- FX rates (proof file link left empty: it is in RKS's folder)
  with ins as (
    insert into public.fx_rates (tenant_id, rate_date, currency, rate_inr, entered_by, entered_by_user, source)
    select v_k, f.rate_date, f.currency, f.rate_inr, f.entered_by,
           case when exists (select 1 from public.memberships mm where mm.user_id = f.entered_by_user and mm.tenant_id = v_k) then f.entered_by_user end,
           f.source
      from public.fx_rates f where f.tenant_id = v_r
    on conflict (tenant_id, rate_date, currency) do nothing
    returning id, rate_date, currency)
  insert into public._copy_1263
  select 'fx_rates', i.id, f.id from ins i join public.fx_rates f on f.tenant_id = v_r and f.rate_date = i.rate_date and f.currency = i.currency;

  -- rate cards: copied only if RKS has any (none on 16 Dec)
  with src as (select r.*, gen_random_uuid() as new_id from public.rate_cards r where r.tenant_id = v_r),
       ins as (
    insert into public.rate_cards (id, tenant_id, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active)
    select new_id, v_k, side, vendor_name, mode, origin, destination, equipment, charge_code, rate, currency, valid_from, valid_to, active from src
    returning id)
  insert into public._copy_1263 select 'rate_cards', s.new_id, s.id from src s where s.new_id in (select id from ins);
end $m$;
$mig$;
select case when (select count(*) from public.lifecycle_steps where tenant_id = v_k) = rk_steps and (select count(*) from public.fx_rates where tenant_id = v_k) = rk_fx
            then 'PROOF OK: copy runs once (second run added nothing): Kinetic has ' || rk_steps || ' steps and ' || rk_fx || ' FX rates'
            else 'PROOF FAILED: second run changed counts' end into res_line;
res := res || res_line;

-- ===== 1260 (same statements as the file) =====
create table if not exists public._policies_1260_before as
select schemaname, tablename, policyname, qual, with_check from pg_policies
 where schemaname in ('public', 'storage') and (coalesce(qual, '') || coalesce(with_check, '')) like '%is_rks_tenant(%';
revoke all on public._policies_1260_before from anon, authenticated;
for rr in select * from public._policies_1260_before loop
  v_sql := format('alter policy %I on %I.%I', rr.policyname, rr.schemaname, rr.tablename);
  if rr.qual is not null then v_sql := v_sql || ' using (' || replace(rr.qual, 'is_rks_tenant(', 'ff_rules_tenant(') || ')'; end if;
  if rr.with_check is not null then v_sql := v_sql || ' with check (' || replace(rr.with_check, 'is_rks_tenant(', 'ff_rules_tenant(') || ')'; end if;
  execute v_sql;
end loop;

k_after := pg_temp.steps_seen('K_STAFF');
r_after := pg_temp.steps_seen('R_STAFF');
-- lifecycle steps were always own-company only ("read lifecycle steps": tenant_id = auth_tenant_id()), so Kinetic saw none before.
res := res || (case when k_after = r_after then 'PROOF OK: Kinetic staff now sees exactly the steps RKS staff sees (' || k_after || '; before: ' || k_before || ')'
                    else 'PROOF FAILED: Kinetic steps differ from RKS: ' || k_after || ' vs ' || r_after end);
res := res || (case when pg_temp.foreign_steps('K_STAFF') = 0 and pg_temp.foreign_steps('K_ADMIN') = 0
                    then 'PROOF OK: those steps are now Kinetic''s own rows (no RKS step seen)' else 'PROOF FAILED: Kinetic still sees RKS steps' end);
select case when not exists (
         select direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field from public.lifecycle_steps where tenant_id = v_r
         except select direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field from public.lifecycle_steps where tenant_id = v_k)
       and not exists (
         select direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field from public.lifecycle_steps where tenant_id = v_k
         except select direction, seq, name, active, is_closing, mode, owner_role, code, num, kind, optional, doc_slots, invoicing, container_field from public.lifecycle_steps where tenant_id = v_r)
       then 'PROOF OK: every copied step matches its RKS step field for field (incl. inactive ones)' else 'PROOF FAILED: copied steps differ' end into res_line;
res := res || res_line;
select 'INFO: Kinetic bookings, steps on the server (ff_steps_raw) after: '
       || coalesce(string_agg(s.ref || ' ' || coalesce(s.booking_type, '-') || ' ' || (select count(*) from public.ff_steps_raw(s.id)), ', ' order by s.ref), 'none')
  into res_line from public.ff_shipments s where s.tenant_id = v_k and s.deleted_at is null;
res := res || res_line;
res := res || (case when not exists (select 1 from public.ff_lifecycle_ticks t join public.lifecycle_steps s on s.id = t.step_id where t.tenant_id = v_k and s.tenant_id <> v_k)
                    then 'PROOF OK: no Kinetic tick points at an RKS step' else 'PROOF FAILED: Kinetic ticks still on RKS steps' end);
res := res || (case when r_after = r_before then 'PROOF OK: RKS staff sees the same lifecycle steps (' || r_after || ')' else 'PROOF FAILED: RKS steps changed' end);
res := res || (case when (select count(*) from public.lifecycle_steps where tenant_id = v_r) = rk_steps and (select count(*) from public.fx_rates where tenant_id = v_r) = rk_fx
                     and (select count(*) from public.rate_cards where tenant_id = v_r) = rk_rc and (select count(*) from public.ff_lifecycle_ticks where tenant_id = v_r) = rk_ticks
                    then 'PROOF OK: RKS counts unchanged (' || rk_steps || ' steps, ' || rk_fx || ' FX rates, ' || rk_rc || ' rate cards, ' || rk_ticks || ' ticks)'
                    else 'PROOF FAILED: RKS counts changed' end);
select case when count(*) = rk_fx and count(*) filter (where k.rate_inr = r.rate_inr) = rk_fx
            then 'PROOF OK: Kinetic FX rates copied: ' || string_agg(k.rate_date || ' ' || k.currency || ' ' || k.rate_inr || case when r.proof_path is not null then ' (proof PDF left empty: in RKS folder)' else '' end, '; ' order by k.rate_date)
            else 'PROOF FAILED: FX copy' end into res_line
  from public.fx_rates k join public.fx_rates r on r.tenant_id = v_r and r.rate_date = k.rate_date and r.currency = k.currency where k.tenant_id = v_k;
res := res || res_line;
res := res || ('INFO: rate cards: RKS has ' || rk_rc || ', so none copied');
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
