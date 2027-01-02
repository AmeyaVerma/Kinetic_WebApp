-- 0318: Add to master from a booking, package type (RKS).
-- Cause: the Package type picker sends only {code}; rks_master_add looks for name / voyage / display_name, finds none and refuses with
-- "A name is required." for everyone, Admin included. Fix: a new package type is saved with its code upper-cased, the same text as its name,
-- marked Custom and Active. Nothing else changes (same body as the live function, plus this one block).
begin;

create or replace function public.rks_master_add(p_table text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text; v_ctry text;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('rb.shipment.add_master.use', v_role = 'admin') then raise exception 'You have not been given permission to add new master entries.' using errcode = 'insufficient_privilege'; end if;
  if p_table not in ('lines', 'vessels', 'vessel_voyages', 'sea_ports', 'air_ports', 'package_types', 'container_types', 'parties') then
    raise exception 'That master cannot be added to from here.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_table = 'parties' then
    v_name := nullif(trim(coalesce(p_values ->> 'name', '')), '');
    if v_name is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
    v_ctry := nullif(trim(coalesce(p_values ->> 'country', '')), '');
    p_values := jsonb_build_object('legal_name', v_name, 'display_name', v_name, 'country', v_ctry,
      'party_type', case when v_ctry is null or v_ctry ~* '^(india|in|ind|bharat)$' then 'Local' else 'Overseas' end,
      'roles', coalesce(p_values -> 'roles', '["Customer"]'::jsonb),
      'remarks', 'Added from a booking on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon YYYY') || ' by ' || coalesce(v_me, 'staff') || '. Details (address, IEC / GSTIN or tax ID) still to be completed.');
  end if;
  if p_table = 'package_types' then
    -- the booking form sends only the package type text; the master also keeps a name (shown as "Name (CODE)"), so a new type is its own name
    v_name := nullif(upper(trim(coalesce(p_values ->> 'code', ''))), '');
    if v_name is null then raise exception 'A package type is required.' using errcode = 'check_violation'; end if;
    p_values := p_values || jsonb_build_object('code', v_name, 'name', coalesce(nullif(trim(coalesce(p_values ->> 'name', '')), ''), v_name), 'is_custom', true, 'active', true);
  end if;
  v_vals := (coalesce(p_values, '{}'::jsonb) - 'id' - 'tenant_id' - 'created_at') || jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten) || case when v_role <> 'admin' then jsonb_build_object('pending_by', auth.uid()) else '{}'::jsonb end;
  v_name := coalesce(v_vals ->> 'name', v_vals ->> 'voyage', v_vals ->> 'display_name');
  if coalesce(trim(v_name), '') = '' then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  if p_table = 'vessel_voyages' and not exists (select 1 from public.vessels where id = (v_vals ->> 'vessel_id')::uuid) then
    raise exception 'Pick the vessel first.' using errcode = 'check_violation';
  end if;
  select string_agg(quote_ident(c.column_name), ', ') into v_cols
    from information_schema.columns c where c.table_schema = 'public' and c.table_name = p_table and v_vals ? c.column_name;
  perform set_config('app.master_change_apply', '1', true);
  execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1) returning to_jsonb(%I.*)', p_table, v_cols, v_cols, p_table, p_table)
    into v_row using v_vals;
  perform set_config('app.master_change_apply', '', true);
  if v_role <> 'admin' then
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (v_ten, 'master_addition', v_row ->> 'id', v_name,
            'New ' || replace(replace(p_table, '_', ' '), 'vessel voyages', 'voyage') || ': ' || v_name || ' (waiting for approval; only the person who added it can use it)',
            coalesce(v_me, 'Staff'), auth.uid(), 'Pending',
            jsonb_build_object('table', p_table, 'id', v_row ->> 'id', 'name', v_name, 'row', v_row));
  end if;
  return (v_row || jsonb_build_object('pending', v_role <> 'admin')) || case when p_table = 'parties' then jsonb_build_object('name', v_name) else '{}'::jsonb end;
end $function$;

commit;
