-- 0533: Delete from a master, Admin only (RKS rules: RKS and Kinetic; Fedrex is refused).
-- master_delete(table, id) removes one master row only when nothing refers to it. It looks through every column of every table that can hold
-- the row's id (bookings, invoices, voyages, other masters ...) and, for masters that are linked by name or code (lines, package types,
-- container types), by that name. If the row is used it is NOT deleted: the answer lists where it is used and says whether "Make inactive"
-- is available; calling again with p_make_inactive = true marks it inactive. Every delete and every deactivate writes an audit row
-- (new_data.event MASTER_DELETE / MASTER_DEACTIVATE) with the old values, the person and the reason.
-- The server decides: the new tick "Delete from a master (or make inactive)" is held by Admin only until an Admin ticks it for someone.
begin;

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('master.delete.use', 'rks', 'Master Data', 'Delete a master entry, or make it inactive when it is used: do', 'use', 'master.parties.view', 2082)
on conflict (key) do nothing;

create or replace function public.master_delete(p_table text, p_id uuid, p_make_inactive boolean default false, p_reason text default null)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_ten uuid := public.auth_tenant_id(); v_role text := public.auth_role(); v_row jsonb; v_name text; v_me text; v_used jsonb := '[]'::jsonb; v_n bigint; r record;
  v_inact text; v_set text; v_by_name text;
begin
  if auth.uid() is null or v_ten is null or not public.ff_rules_tenant(v_ten) then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if v_role in ('customer', 'agent') or v_role is null then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not public.acc_gate('master.delete.use', v_role = 'admin') then raise exception 'Only an Admin can delete from a master.' using errcode = 'insufficient_privilege'; end if;
  if p_table not in ('parties', 'agents', 'vessels', 'vessel_voyages', 'lines', 'sea_ports', 'air_ports', 'icds', 'package_types', 'container_types', 'units_of_measurement',
                     'currencies', 'vendors', 'cfs', 'empty_depots', 'surveyors', 'chas', 'document_fees', 'lifecycle_steps', 'invoice_items', 'master_banks',
                     'master_payment_terms', 'master_incoterms', 'hs_codes') then
    raise exception 'That master cannot be deleted from here.' using errcode = 'restrict_violation';
  end if;
  execute format('select to_jsonb(t) from public.%I t where t.id = $1 and t.tenant_id = $2', p_table) into v_row using p_id, v_ten;
  if v_row is null then raise exception 'That entry does not exist in this company.' using errcode = 'no_data_found'; end if;
  v_name := coalesce(v_row ->> 'display_name', v_row ->> 'name', v_row ->> 'voyage', v_row ->> 'code', v_row ->> 'legal_name', p_id::text);
  select name into v_me from public.profiles where id = auth.uid();

  -- where is it used? every uuid column (and text column ending _id) in the public tables that holds this id
  for r in
    select c.table_name, c.column_name from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public'
       and (c.data_type = 'uuid' or (c.data_type = 'text' and c.column_name like '%\_id'))
       and not (c.table_name = p_table and c.column_name = 'id')
       and c.column_name not in ('tenant_id', 'actor_id', 'actor_tenant_id', 'created_by', 'requested_by_user', 'user_id', 'decided_by', 'pending_by')
       and c.table_name not in ('audit_log', 'approvals', 'identity_changes', 'access_grants', 'login_events', 'activities', 'outbox')
       and c.table_name !~ '(_branches|_contacts|_documents|_authorized_persons)$'
  loop
    begin
      execute format('select count(*) from public.%I where %I::text = $1', r.table_name, r.column_name) into v_n using p_id::text;
    exception when others then v_n := 0; end;
    if v_n > 0 then v_used := v_used || jsonb_build_array(jsonb_build_object('where', r.table_name || '.' || r.column_name, 'rows', v_n)); end if;
  end loop;
  if p_table = 'lines' then select count(*) into v_n from public.ff_shipments where tenant_id = v_ten and line_name = v_row ->> 'name' and deleted_at is null;
  elsif p_table = 'package_types' then select count(*) into v_n from public.ff_shipments where tenant_id = v_ten and package_type = v_row ->> 'code' and deleted_at is null;
  elsif p_table = 'container_types' then select count(*) into v_n from public.ff_containers where size_type = v_row ->> 'name';
  else v_n := 0; end if;
  if v_n > 0 then v_used := v_used || jsonb_build_array(jsonb_build_object('where', 'bookings (by name)', 'rows', v_n)); end if;

  -- which "inactive" setting does this master have?
  select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'active') then 'active'
              when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'status') then 'status' end into v_inact;

  if jsonb_array_length(v_used) > 0 then
    if not p_make_inactive then
      return jsonb_build_object('result', 'in_use', 'name', v_name, 'used_in', v_used, 'can_make_inactive', v_inact is not null);
    end if;
    if v_inact is null then raise exception 'This master has no inactive setting; it cannot be deleted while it is used.' using errcode = 'restrict_violation'; end if;
    perform set_config('app.master_change_apply', '1', true);
    if v_inact = 'active' then execute format('update public.%I set active = false where id = $1', p_table) using p_id;
    else execute format('update public.%I set status = ''Inactive'' where id = $1', p_table) using p_id; end if;
    perform set_config('app.master_change_apply', '', true);
    insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data)
    values (v_ten, p_table, p_id, 'UPDATE', auth.uid(), v_role, v_row,
            jsonb_build_object('event', 'MASTER_DEACTIVATE', 'by', coalesce(v_me, 'Admin'), 'reason', nullif(trim(coalesce(p_reason, '')), ''), 'used_in', v_used));
    return jsonb_build_object('result', 'inactive', 'name', v_name);
  end if;

  perform set_config('app.master_change_apply', '1', true);
  begin
    execute format('delete from public.%I where id = $1 and tenant_id = $2', p_table) using p_id, v_ten;
  exception when foreign_key_violation or restrict_violation then
    perform set_config('app.master_change_apply', '', true);
    return jsonb_build_object('result', 'in_use', 'name', v_name, 'used_in', jsonb_build_array(jsonb_build_object('where', sqlerrm, 'rows', 1)), 'can_make_inactive', v_inact is not null);
  end;
  perform set_config('app.master_change_apply', '', true);
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, old_data, new_data)
  values (v_ten, p_table, p_id, 'DELETE', auth.uid(), v_role, v_row, jsonb_build_object('event', 'MASTER_DELETE', 'by', coalesce(v_me, 'Admin'), 'reason', nullif(trim(coalesce(p_reason, '')), '')));
  return jsonb_build_object('result', 'deleted', 'name', v_name);
end $function$;
revoke all on function public.master_delete(text, uuid, boolean, text) from public, anon;
grant execute on function public.master_delete(text, uuid, boolean, text) to authenticated;

commit;
