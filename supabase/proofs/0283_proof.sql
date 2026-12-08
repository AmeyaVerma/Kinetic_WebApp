-- name: 0283_proof
begin;
create or replace function public.data_use_pending(p_uid uuid, p_version text default 'v1') returns boolean language sql stable as $$ select false $$;
update public.profiles set status = 'Active' where id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd';
create or replace function pg_temp.a6_gates() returns jsonb language sql as $g$ select $j$[
["rb.costing.view","public.has_tab('reports')"],
["rb.costing.use","public.has_tab('reports')"],
["rep.gp.view","public.auth_role() = 'admin'"],
["rep.exceptions.view","public.has_any_tab('{freight,tracker}')"],
["rb.overview.view","public.can_read_ff() and public.has_any_tab('{freight,tracker,accounts,rks_agents,customers}')"],
["tracker.page.view","public.has_any_tab('{freight,tracker}')"]
]$j$::jsonb $g$;

create or replace function pg_temp.a6_snap() returns jsonb language plpgsql as $f$
declare res jsonb := '{}'::jsonb; t text; n bigint; v boolean; g record; u record; q text; st text; gn text := quote_literal(gen_random_uuid()) || '::uuid'; mode_after boolean := coalesce(current_setting('a6.after', true), '') = '1'; gates jsonb := pg_temp.a6_gates();
 tabs text[] := array['ff_exceptions','costing_reviews','invoices','ff_shipments','vendor_bills'];
 wtabs text[] := array['ff_exceptions','costing_reviews'];
 probes text[] := array[
  $q$select * from public.profit_by_shipment()$q$, $q$select public.review_costing(GN,'x')$q$];
 i int;
begin
  for u in select m.user_id, p.name, m.role, m.tenant_id, (t2.name ilike 'rks%') as rks from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t2 on t2.id = m.tenant_id where m.role not in ('customer','agent') loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    foreach t in array tabs loop
      execute format('select count(*) from public.%I', t) into n;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|count|' || t, n);
    end loop;
    if u.rks then
      for g in select e.ord, e.val ->> 0 as k, e.val ->> 1 as legacy from jsonb_array_elements(gates) with ordinality e(val, ord) loop
        if mode_after then execute 'select public.can(' || quote_literal(g.k) || ')' into v;
        else execute 'select coalesce(' || g.legacy || ', false)' into v; end if;
        res := res || jsonb_build_object(u.name || '|' || u.role || '|gate|' || lpad(g.ord::text, 2, '0') || '|' || g.k, coalesce(v, false));
      end loop;
    end if;
    foreach t in array wtabs loop
      begin
        execute format('update public.%I set id = id where id = (select id from public.%I limit 1)', t, t);
        get diagnostics n = row_count;
        st := case when n > 0 then 'writes' else 'no rows' end;
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        if sqlstate <> 'P0099' then st := 'denied ' || sqlstate; end if;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|write|' || t, st);
    end loop;
    for i in 1 .. array_length(probes, 1) loop
      q := replace(probes[i], 'GN', gn);
      begin
        execute q;
        st := 'ran';
        raise exception 'probe' using errcode = 'P0099';
      exception when others then
        st := case sqlstate when 'P0099' then 'passed' when '42501' then 'denied' else 'passed gate (' || sqlstate || ')' end;
      end;
      res := res || jsonb_build_object(u.name || '|' || u.role || '|rpc|' || lpad(i::text, 2, '0') || '|' || substr(probes[i], 8, 30), st);
    end loop;
    execute 'reset role';
  end loop;
  return res;
end $f$;
select set_config('a6.before', pg_temp.a6_snap()::text, true);



create or replace function public._a6_patch(p_fn regprocedure, p_old text, p_new text) returns void
language plpgsql as $$
declare v_def text := pg_get_functiondef(p_fn); v_pat text; v_n int;
begin
  v_pat := regexp_replace(regexp_replace(p_old, '([\\.\[\]\(\)\*\+\?\|\^\$\{\}])', '\\\1', 'g'), '\s+', '\s+', 'g');
  select count(*) into v_n from regexp_matches(v_def, v_pat, 'g');
  if v_n <> 1 then raise exception 'A6 patch: % matches in % for [%]', v_n, p_fn, left(p_old, 80); end if;
  execute regexp_replace(v_def, v_pat, replace(p_new, '\', '\\'));
end $$;

select public._a6_patch('public.profit_by_shipment()'::regprocedure,
  $p$where public.auth_role() = 'admin' and f.tenant_id = public.auth_tenant_id()$p$,
  $p$where public.acc_gate('rep.gp.view', public.auth_role() = 'admin') and f.tenant_id = public.auth_tenant_id()$p$);

drop policy if exists "reports roles read costing reviews" on public.costing_reviews;
create policy "reports roles read costing reviews" on public.costing_reviews for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.costing.view','rep.gp.view'], public.has_tab('reports'))));

drop policy if exists "read ff exceptions" on public.ff_exceptions;
create policy "read ff exceptions" on public.ff_exceptions for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.acc_gate_any(array['rb.overview.view','rb.shipment.view','tracker.page.view','rep.exceptions.view','bookings.list.view'], public.has_any_tab(array['freight','tracker']))));

-- Staff who could open the exceptions report through the Freight/Tracker tabs keep it (A1 copy missed this key)
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, 'rep.exceptions.view', 'A6: matched to what the old code allowed'
  from public.memberships m join public.tenants t on t.id = m.tenant_id and t.name ilike 'rks%'
 where m.role <> 'admin' and m.user_id in ('0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','be7d3715-3883-4584-82d2-323e96d64cc8')
on conflict (tenant_id, user_id, key) do nothing;

drop function public._a6_patch(regprocedure, text, text);


select set_config('a6.after', '1', true);
do $$
declare b jsonb := current_setting('a6.before')::jsonb; a jsonb := pg_temp.a6_snap(); k text; out text := ''; nd int := 0; nk int := 0;
begin
  for k in select jsonb_object_keys(b) order by 1 loop
    nk := nk + 1;
    if (b -> k) is distinct from (a -> k) then nd := nd + 1; out := out || E'\n' || format('%s: old %s / new %s', k, b ->> k, a ->> k); end if;
  end loop;
  raise exception 'ROLLBACK_RESULT: compared=% differences=% %', nk, nd, out;
end $$;
