-- 0292 Q7 gaps (Quick Changes 7.2): a new master entry added by staff stays PRIVATE until Admin approves it.
--  1. pending_by on the seven masters staff can add to from a booking. A restrictive read rule hides a pending entry from everyone except the person
--     who added it and the people who may decide new master entries (Admin). So it is missing from other people's dropdowns, from reports and from SOA.
--  2. rks_master_add stamps pending_by for a non-Admin; Approve (decide_master_addition) clears it; Merge removes the entry (already so).
--  3. edit_approve_master_addition: Admin changes the name (and code for package types), the bookings follow, and the entry is approved in one step.
-- Not the same as the spec in one way: the adder sees the entry on ANY of their bookings, not only the booking where it was added.
begin;

alter table public.lines add column if not exists pending_by uuid;
alter table public.vessels add column if not exists pending_by uuid;
alter table public.vessel_voyages add column if not exists pending_by uuid;
alter table public.sea_ports add column if not exists pending_by uuid;
alter table public.air_ports add column if not exists pending_by uuid;
alter table public.package_types add column if not exists pending_by uuid;
alter table public.container_types add column if not exists pending_by uuid;

do $$
declare t text;
begin
  foreach t in array array['lines','vessels','vessel_voyages','sea_ports','air_ports','package_types','container_types'] loop
    execute format('drop policy if exists q7_pending_hidden on public.%I', t);
    execute format($p$create policy q7_pending_hidden on public.%I as restrictive for select to authenticated
      using (pending_by is null or pending_by = (select auth.uid()) or (select public.appr_view('master_addition', public.auth_role() = 'admin')))$p$, t);
  end loop;
end $$;

-- rks_master_add: stamp the adder on a pending entry; the summary no longer says "already usable"
do $$
declare d text := pg_get_functiondef('public.rks_master_add(text,jsonb)'::regprocedure); o text := d;
begin
  d := replace(d, $a$|| jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten);$a$,
                  $b$|| jsonb_build_object('id', gen_random_uuid(), 'tenant_id', v_ten) || case when v_role <> 'admin' then jsonb_build_object('pending_by', auth.uid()) else '{}'::jsonb end;$b$);
  d := replace(d, $a$' (already usable)'$a$, $b$' (waiting for approval; only the person who added it can use it)'$b$);
  if d = o or position('pending_by' in d) = 0 or position('waiting for approval' in d) = 0 then raise exception 'rks_master_add patch did not apply'; end if;
  execute d;
end $$;

-- Approve clears the private flag
do $$
declare d text := pg_get_functiondef('public.decide_master_addition(uuid,boolean,text)'::regprocedure); o text := d;
begin
  d := replace(d, $a$  if p_approve then
    update public.approvals set status = 'Approved'$a$, $b$  if p_approve then
    perform set_config('app.master_change_apply', '1', true);
    execute format('update public.%I set pending_by = null where id = $1', a.payload ->> 'table') using (a.payload ->> 'id')::uuid;
    perform set_config('app.master_change_apply', '', true);
    update public.approvals set status = 'Approved'$b$);
  if d = o or position('pending_by = null' in d) = 0 then raise exception 'decide_master_addition patch did not apply'; end if;
  execute d;
end $$;

create or replace function public.edit_approve_master_addition(p_approval uuid, p_name text, p_code text default null) returns void
language plpgsql security definer set search_path to 'public' as $function$
declare a public.approvals%rowtype; v_me text; v_tbl text; v_id uuid; v_old text; v_new text; v_oldcode text; v_newcode text;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'master_addition';
  if not found or a.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  if not public.appr_use('master_addition', public.auth_role() = 'admin') then raise exception 'Only an Admin can decide a new master entry.' using errcode = 'insufficient_privilege'; end if;
  v_tbl := a.payload ->> 'table'; v_id := (a.payload ->> 'id')::uuid; v_new := nullif(trim(coalesce(p_name, '')), '');
  if v_tbl not in ('lines', 'vessels', 'sea_ports', 'air_ports', 'package_types', 'container_types') then
    raise exception 'This kind of entry cannot be edited here; approve it as it is.' using errcode = 'restrict_violation';
  end if;
  if v_new is null then raise exception 'A name is required.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  execute format('select name from public.%I where id = $1 and tenant_id = $2', v_tbl) into v_old using v_id, a.tenant_id;
  if v_old is null and v_tbl <> 'package_types' then raise exception 'The entry no longer exists.' using errcode = 'no_data_found'; end if;
  perform set_config('app.key_change', '1', true);
  perform set_config('app.lifecycle_apply', '1', true);
  perform set_config('app.master_change_apply', '1', true);
  if v_tbl = 'package_types' then
    select code, name into v_oldcode, v_old from public.package_types where id = v_id and tenant_id = a.tenant_id;
    v_newcode := coalesce(nullif(trim(coalesce(p_code, '')), ''), v_oldcode);
    update public.package_types set name = v_new, code = v_newcode, pending_by = null where id = v_id;
    if v_newcode is distinct from v_oldcode then update public.ff_shipments set package_type = v_newcode where tenant_id = a.tenant_id and package_type = v_oldcode; end if;
  else
    execute format('update public.%I set name = $1, pending_by = null where id = $2', v_tbl) using v_new, v_id;
    if v_tbl = 'lines' then update public.ff_shipments set line_name = v_new where tenant_id = a.tenant_id and line_id = v_id;
    elsif v_tbl = 'vessels' then update public.ff_shipments set vessel_name = v_new where tenant_id = a.tenant_id and vessel_id = v_id;
    elsif v_tbl in ('sea_ports', 'air_ports') then
      update public.ff_shipments set origin = v_new where tenant_id = a.tenant_id and origin_port_id = v_id;
      update public.ff_shipments set port_of_loading = v_new where tenant_id = a.tenant_id and port_of_loading_id = v_id;
      update public.ff_shipments set destination = v_new where tenant_id = a.tenant_id and destination_port_id = v_id;
    elsif v_tbl = 'container_types' then
      update public.ff_containers k set size_type = v_new from public.ff_shipments s where s.id = k.ff_shipment_id and s.tenant_id = a.tenant_id and k.size_type = v_old;
    end if;
  end if;
  perform set_config('app.key_change', '', true);
  perform set_config('app.lifecycle_apply', '', true);
  perform set_config('app.master_change_apply', '', true);
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now(), summary = coalesce(summary, '') || ' (edited to "' || v_new || '" before approval)' where id = a.id;
end $function$;
revoke all on function public.edit_approve_master_addition(uuid, text, text) from public, anon;
grant execute on function public.edit_approve_master_addition(uuid, text, text) to authenticated;

commit;
