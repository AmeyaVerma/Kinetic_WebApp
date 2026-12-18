-- 0941 — Finance follows the Detailed access boxes (Finance section from 0940). Apply after 0940, 0851 and 0852.
-- Before: every Finance database function refused anyone who is not an Admin (fin_tenants / fin_booking_profit).
-- After:  an Admin keeps everything, exactly as before. A staff member of an RKS company gets a Finance function only when
--         an Admin has ticked the View box of a page that uses it, and only for the company that is open.
--
-- How:
--  1. fin_staff_tenant(company): true for the open RKS company when the person holds any Finance View box there.
--     fin_tenants and fin_booking_profit's one-booking check now accept that as well as an Admin.
--  2. fin_gate(keys): Admin of the open company, or a person holding one of the keys; otherwise "Ask an Admin to tick it".
--  3. Each Finance function the screens call is renamed to _fin_core_<name> (revoked from everyone) and a wrapper with
--     the same name, arguments and result takes its place: it runs fin_gate with the page's keys, then the core.
--     The cores call each other directly (their text is pointed at the other cores), so a person ticked only for Home
--     gets Home's figures but cannot call Booking profit on its own.
-- Runs once. Running it again only refreshes the wrappers (the rename is skipped when the core already exists).
-- A function that does not exist yet (0851 / 0852 not applied) is skipped with a notice.
-- For the dev: after this, change a Finance function by editing public._fin_core_<name>, not the wrapper.

-- 1 ---------------------------------------------------------------------------------------------------------------------------
create or replace function public.fin_staff_tenant(p_tenant uuid) returns boolean
language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null
     and p_tenant is not null
     and p_tenant = public.auth_tenant_id()
     and public.is_rks_tenant(p_tenant)
     and public.ticks_tenant(p_tenant)
     and exists (select 1 from public.access_catalogue c where c.key like 'fin.%' and c.kind = 'view' and public.can(c.key))
$$;
revoke all on function public.fin_staff_tenant(uuid) from public, anon, authenticated;

create or replace function public.fin_tenants(p_company text) returns uuid[]
language plpgsql stable security definer set search_path to 'public' as $$
declare v_kind text := lower(coalesce(nullif(trim(p_company), ''), 'rks')); v uuid[];
begin
  if auth.uid() is null then raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege'; end if;
  if v_kind not in ('rks', 'kinetic', 'fedrex', 'all') then
    raise exception 'Choose RKS, Kinetic, Fedrex or all companies.' using errcode = 'invalid_parameter_value';
  end if;
  -- 0941: an Admin of the company, or (for the open RKS company only) a person an Admin ticked for Finance
  select coalesce(array_agg(t.id), '{}') into v from public.tenants t
   where (public.is_company_admin(t.id) or public.fin_staff_tenant(t.id))
     and (v_kind = 'all' or public.fin_kind(t.id) = v_kind);
  if cardinality(v) = 0 then raise exception 'Finance is for Admins only.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
revoke all on function public.fin_tenants(text) from public, anon, authenticated;

-- 2 ---------------------------------------------------------------------------------------------------------------------------
create or replace function public.fin_gate(p_keys text[]) returns void
language plpgsql stable security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if auth.uid() is not null and (
       public.is_company_admin(v_ten)
       or (public.is_rks_tenant(v_ten) and public.ticks_tenant(v_ten) and exists (select 1 from unnest(p_keys) k where public.can(k)))) then
    return;
  end if;
  raise exception 'You do not have access to this part of Finance. Ask an Admin to tick it in Detailed access.' using errcode = 'insufficient_privilege';
end $$;
revoke all on function public.fin_gate(text[]) from public, anon, authenticated;

-- 3 ---------------------------------------------------------------------------------------------------------------------------
drop table if exists pg_temp._fin_wrap;
create temp table _fin_wrap (name text primary key, keys text[]);
insert into _fin_wrap values
  ('fin_owner_figures',    array['fin.home.view']),
  ('fin_profit_by_month',  array['fin.home.view', 'fin.overview.view', 'fin.booking_profit.view']),
  ('fin_unmatched_bills',  array['fin.unmatched_bills.view']),
  ('fin_booking_profit',   array['fin.booking_profit.view', 'fin.drill.view']),
  ('fin_company_pnl',      array['fin.overview.view']),
  ('fin_open_receivables', array['fin.receivables.view', 'fin.rep.cash_collections.view', 'fin.home.view']),
  ('fin_open_payables',    array['fin.payables.view', 'fin.home.view']),
  ('fin_fx_gain_loss',     array['fin.rep.fx_gain_loss.view']),
  ('fin_sales',            array['fin.sales.view']),
  ('fin_customer_profit',  array['fin.rep.customer_profit.view']),
  ('fin_agent_profit',     array['fin.agents.view']),
  ('fin_rebates',          array['fin.agents.view']),
  ('fin_gp_per_teu',       array['fin.rep.gp_per_teu.view']),
  ('fin_leakage',          array['fin.rep.leakage.view']),
  ('fin_cash_forecast',    array['fin.rep.cash_forecast.view']),
  ('fin_margin_alerts',    array['fin.rep.margin_alerts.view']),
  ('fin_agent_scorecard',  array['fin.rep.agent_scorecard.view']),
  ('fin_unbilled_jobs',    array['fin.rep.unbilled_jobs.view']);

do $do$
declare
  w record; f record; v_oid oid; v_core oid; v_def text; v_new text; v_calls text; v_n int; v_i int;
  v_names text[]; v_modes text[]; v_args text; v_res text; v_ident text; v_set boolean; v_body text;
begin
  -- 3a. rename each original to its core (once)
  for w in select * from _fin_wrap order by name loop
    select p.oid into v_core from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '_fin_core_' || w.name;
    if v_core is not null then continue; end if;
    select count(*) into v_n from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = w.name;
    if v_n = 0 then raise notice '0941: % does not exist yet, skipped', w.name; delete from _fin_wrap where name = w.name; continue; end if;
    if v_n > 1 then raise exception '0941: % has % versions; expected one', w.name, v_n; end if;
    select p.oid into v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = w.name;
    execute format('alter function %s rename to %I', v_oid::regprocedure, '_fin_core_' || w.name);
  end loop;

  -- 3b. point every core and internal Finance set at the other cores, so nested calls skip the wrappers
  for f in select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and (p.proname like '\_fin\_%' or p.proname = 'fin_tenants') and p.prokind = 'f' loop
    v_def := pg_get_functiondef(f.oid);
    v_new := v_def;
    for w in select * from _fin_wrap loop
      v_new := replace(v_new, 'public.' || w.name || '(', 'public._fin_core_' || w.name || '(');
    end loop;
    -- the one-booking check in Booking profit also accepts a ticked staff member of the open company
    if f.proname = '_fin_core_fin_booking_profit' then
      if position('not public.is_company_admin(v_one)' in v_new) > 0 then
        v_new := replace(v_new, 'not public.is_company_admin(v_one)', 'not (public.is_company_admin(v_one) or public.fin_staff_tenant(v_one))');
      elsif position('public.fin_staff_tenant(v_one)' in v_new) = 0 then
        raise exception '0941: the one-booking Admin check in fin_booking_profit was not found';
      end if;
    end if;
    if v_new <> v_def then execute v_new; end if;
  end loop;

  -- 3c. the wrappers: same name, arguments and result; gate, then the core
  for w in select * from _fin_wrap order by name loop
    select p.oid, p.proargnames, p.proargmodes::text[], p.proretset into v_core, v_names, v_modes, v_set
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = '_fin_core_' || w.name;
    v_args := pg_get_function_arguments(v_core);
    v_ident := pg_get_function_identity_arguments(v_core);
    v_res := pg_get_function_result(v_core);
    v_calls := '';
    for v_i in 1 .. coalesce(array_length(v_names, 1), 0) loop
      if v_modes is null or v_modes[v_i] in ('i', 'b') then
        v_calls := v_calls || case when v_calls = '' then '' else ', ' end || quote_ident(v_names[v_i]);
      end if;
    end loop;
    v_body := format(E'#variable_conflict use_column\nbegin\n  perform public.fin_gate(%L::text[]);\n  %s\nend',
                     w.keys::text,
                     case when v_set then format('return query select * from public.%I(%s);', '_fin_core_' || w.name, v_calls)
                          else format('return public.%I(%s);', '_fin_core_' || w.name, v_calls) end);
    execute format('create or replace function public.%I(%s) returns %s language plpgsql stable security definer set search_path to %L as %L',
                   w.name, v_args, v_res, 'public', v_body);
    execute format('revoke all on function public.%I(%s) from public, anon', w.name, v_ident);
    execute format('grant execute on function public.%I(%s) to authenticated', w.name, v_ident);
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated', '_fin_core_' || w.name, v_ident);
  end loop;

  -- 3d. no core may still call a wrapper
  for f in select p.proname, p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like '\_fin\_%' loop
    for w in select * from _fin_wrap loop
      if position('public.' || w.name || '(' in f.prosrc) > 0 then
        raise exception '0941: % still calls the wrapper %', f.proname, w.name;
      end if;
    end loop;
  end loop;
end $do$;

drop table if exists pg_temp._fin_wrap;
