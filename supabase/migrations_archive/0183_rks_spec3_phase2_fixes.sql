-- 0183 Spec v3 Phase 2 fixes (found by the role test on 1bacb17)
-- 1. log_security_event (0182) writes events the login_history check did not allow, so issue_otp, forget_device and
--    revoke_all_devices all failed (and forget_device rolled back its own delete). Allow the new events.
-- 2. route_master_change turned an RKS staff member's Master Data write into a pending approval BEFORE the Master-tab
--    policy could refuse it. Without the Master tab the server now refuses outright (insufficient_privilege).

alter table public.login_history drop constraint if exists login_history_event_check;
alter table public.login_history add constraint login_history_event_check
  check (event in ('sign_in','failed_attempt','locked_out','sign_out_everywhere','logout','device_forgotten','otp_sent','otp_failed','otp_locked','otp_verified'));

create or replace function public.route_master_change()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_me text; v_label text;
begin
  if current_setting('app.master_change_apply', true) = '1' or auth.uid() is null or public.is_admin() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  -- RKS: Master Data is for people with the Master tab only (0181); do not even file a request without it
  if tg_table_name in ('sea_ports','air_ports','icds','sea_port_terminals','vessels','vessel_voyages','lines','vendors','package_types','container_types','units_of_measurement','currencies')
     and public.is_rks_tenant(coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()))
     and not public.has_tab('master') then
    raise exception 'new row violates row-level security policy for table "%"', tg_table_name using errcode = '42501';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_label := coalesce(v_row ->> 'name', v_row ->> 'legal_name', v_row ->> 'label', v_row ->> 'doc_type', v_row ->> 'code', v_row ->> 'id');
  insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, status, payload)
  values (coalesce((v_row ->> 'tenant_id')::uuid, public.auth_tenant_id()), 'master_change', coalesce(v_row ->> 'id', ''), v_label,
          initcap(lower(tg_op)) || ' ' || replace(tg_table_name, '_', ' ') || ': ' || coalesce(v_label, ''),
          coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('table', tg_table_name, 'op', tg_op, 'old', v_old, 'new', v_new));
  if tg_op = 'UPDATE' then return old; end if;
  return null;
end $function$;
