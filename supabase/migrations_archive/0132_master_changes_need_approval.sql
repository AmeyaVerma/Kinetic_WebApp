-- REQ-101: a non-Admin adding, editing or deleting a CFS, empty depot, surveyor,
-- CHA or vendor does not change the record; it raises an Approval
-- (entity_type 'master_change') holding the old and the proposed values. An
-- Admin (or Approver, who is not the requester) approves it and
-- apply_master_change() then makes the change. Admins write directly as before.
--
-- Child tables (branches, contacts, documents) are not routed yet; the parent
-- record is the gate.

create or replace function public.route_master_change() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_me text;
  v_label text;
begin
  -- the approval itself applying the change, a trusted server context, or an Admin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(v_row ->> 'name', v_row ->> 'legal_name', v_row ->> 'code', v_row ->> 'id');

  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values ((v_row ->> 'tenant_id')::uuid, 'master_change', coalesce(v_row ->> 'id', ''), v_label,
          initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' ') || ': ' || coalesce(v_label, ''),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('table', tg_table_name, 'op', tg_op, 'old', v_old, 'new', v_new));

  -- the change itself waits for the approval
  if tg_op = 'UPDATE' then return old; end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['empty_depots','cfs','surveyors','chas','vendors'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists aa_route_master_change on public.%I', t);
      execute format('create trigger aa_route_master_change before insert or update or delete on public.%I for each row execute function public.route_master_change()', t);
    end if;
  end loop;
end $$;

-- Applies an approved master change. Admin or an Approver, never the requester.
create or replace function public.apply_master_change(p_approval uuid) returns void
language plpgsql security definer set search_path to 'public' as $$
declare
  a public.approvals%rowtype;
  v_me text;
  v_tbl text; v_op text; v_new jsonb; v_old jsonb; v_cols text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_change';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then
    raise exception 'That request does not exist.' using errcode = 'no_data_found';
  end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if not (public.is_admin() or exists (select 1 from public.memberships m where m.user_id = auth.uid() and m.tenant_id = a.tenant_id and m.is_approver)) then
    raise exception 'Only an Admin or an Approver can approve this.' using errcode = 'insufficient_privilege';
  end if;
  if lower(coalesce(v_me, '')) = lower(a.requested_by) then
    raise exception 'You raised this request; somebody else has to approve it.' using errcode = 'restrict_violation';
  end if;

  v_tbl := a.payload ->> 'table'; v_op := a.payload ->> 'op'; v_new := a.payload -> 'new'; v_old := a.payload -> 'old';
  if v_tbl not in ('empty_depots','cfs','surveyors','chas','vendors') then
    raise exception 'Unknown record type.' using errcode = 'restrict_violation';
  end if;

  perform set_config('app.master_change_apply', '1', true);
  if v_op = 'INSERT' then
    execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_tbl, v_tbl) using v_new;
  elsif v_op = 'UPDATE' then
    select string_agg(format('%I = r.%I', column_name, column_name), ', ') into v_cols
      from information_schema.columns
     where table_schema = 'public' and table_name = v_tbl and column_name not in ('id', 'tenant_id', 'created_at');
    execute format('update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = ($2)::uuid', v_tbl, v_cols, v_tbl)
      using v_new, a.entity_id;
  elsif v_op = 'DELETE' then
    execute format('delete from public.%I where id = ($1)::uuid', v_tbl) using a.entity_id;
  end if;
  perform set_config('app.master_change_apply', '', true);

  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
end $$;

revoke all on function public.route_master_change() from public, anon, authenticated;
revoke all on function public.apply_master_change(uuid) from public, anon;
grant execute on function public.apply_master_change(uuid) to authenticated;
