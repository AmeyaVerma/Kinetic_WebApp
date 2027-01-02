-- 0532: vessels and voyages.
--  1) a voyage can hold its POL and POD as Ports-master entries (ids), beside the typed names already there (pol, pod, pol_eta, pol_etd, pod_eta exist);
--  2) rks_master_add (Add to master with Admin approval) is also open to someone holding the master's own Use tick (e.g. Vessels and voyages),
--     not only the booking tick, so Staff adding a vessel or voyage from Master Data goes to approval instead of "new row violates row-level security";
--  3) set_voyage_dates: the booking page edits POL ETA / POL ETD / POD ETA of the chosen voyage. The change is made on the voyage in the master,
--     every booking on that voyage picks it up (0232 trigger), and both the voyage and each booking write their own audit row.
begin;

alter table public.vessel_voyages add column if not exists pol_port_id uuid references public.sea_ports (id);
alter table public.vessel_voyages add column if not exists pod_port_id uuid references public.sea_ports (id);

create or replace function public.rks_master_add(p_table text, p_values jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_me text; v_vals jsonb; v_cols text; v_row jsonb; v_name text; v_ctry text;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate_any(array['rb.shipment.add_master.use'] || coalesce(public.master_keys(p_table), array[]::text[]), v_role = 'admin') then raise exception 'You have not been given permission to add new master entries.' using errcode = 'insufficient_privilege'; end if;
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

create or replace function public.set_voyage_dates(p_voyage uuid, p_pol_eta date, p_pol_etd date, p_pod_eta date)
 returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role();
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate_any(array['rb.shipment.use', 'master.vessels.use'], v_role = 'admin') then raise exception 'You have not been given permission to change the voyage dates.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.vessel_voyages where id = p_voyage and tenant_id = v_ten) then raise exception 'That voyage does not exist.' using errcode = 'no_data_found'; end if;
  perform set_config('app.master_change_apply', '1', true);
  update public.vessel_voyages set pol_eta = p_pol_eta, pol_etd = p_pol_etd, pod_eta = p_pod_eta where id = p_voyage and tenant_id = v_ten;
  perform set_config('app.master_change_apply', '', true);
end $function$;
revoke all on function public.set_voyage_dates(uuid, date, date, date) from public, anon;
grant execute on function public.set_voyage_dates(uuid, date, date, date) to authenticated;

commit;
