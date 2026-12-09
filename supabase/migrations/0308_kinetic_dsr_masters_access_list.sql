-- 0308  KP3b: the DSR and the booking-master functions follow the booking-rules switch (ff_rules_tenant) instead of the company NAME,
-- and Kinetic's own permission keys stay on the Detailed access list now that the booking rules are on.
-- (1) dsr_customer_sheet, dsr_export_rows, dsr_import_rows, dsr_sheet_customers, rks_master_add, route_master_change: is_rks_tenant( -> ff_rules_tenant(.
--     The DSR "RKS only" message now says "this company".
-- (2) person_grants / set_grant: the 'kinetic' keys (NVOCC, MNR, HR, ...) are hidden only for RKS itself, not for every company with the booking rules on.
--     (0307 turned the rules on for Kinetic, which would otherwise have hidden its own 126 keys and refused to tick them.)
-- Not touched on purpose (later phases): free_day_warnings, rks_alerts, digest_email_run (alerts and mails), guard_approval_decision (Approvals),
-- allocate_invoice_number / guard_cn_cap / guard_note_issue / profit_actual / stmt_admin / monthly_pack / zoho_begin_bill (Invoicing, SOA), kyc_decide, save_agent_rates.

do $$
declare f text; d text; oid_ oid;
begin
  foreach f in array array['dsr_customer_sheet','dsr_export_rows','dsr_import_rows','dsr_sheet_customers','rks_master_add','route_master_change'] loop
    select p.oid into oid_ from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    if oid_ is null then raise exception 'missing function %', f; end if;
    d := pg_get_functiondef(oid_);
    if position('is_rks_tenant(' in d) = 0 then raise exception 'unexpected function %', f; end if;
    d := replace(d, 'is_rks_tenant(', 'ff_rules_tenant(');
    d := replace(d, 'The DSR is available for RKS only.', 'The DSR is not available for this company.');
    execute d;
  end loop;
end $$;

create or replace function public.person_grants(p_user uuid)
returns table(key text, page text, label text, kind text, requires text, sort integer, granted boolean, set_by text, set_at timestamp with time zone)
language plpgsql stable security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_rks boolean := public.is_rks_tenant(public.auth_tenant_id()); v_tk boolean := public.ticks_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  return query
    select c.key, c.page, c.label, c.kind, c.requires, c.sort, (g.key is not null), g.granted_by, g.granted_at
      from public.access_catalogue c
      left join public.access_grants g on g.tenant_id = v_ten and g.user_id = p_user and g.key = c.key
     where c.company = 'both' or (c.company = 'rks' and v_tk) or (c.company = 'kinetic' and not v_rks)
     order by c.sort;
end $$;

create or replace function public.set_grant(p_user uuid, p_key text, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_ten uuid := public.auth_tenant_id(); v_me text; c record; v_rks boolean := public.is_rks_tenant(public.auth_tenant_id()); v_tk boolean := public.ticks_tenant(public.auth_tenant_id());
begin
  perform public.access_admin_check(p_user);
  select * into c from public.access_catalogue where key = p_key;
  if not found then raise exception 'Unknown permission %.', p_key using errcode = 'no_data_found'; end if;
  if (c.company = 'rks' and not v_tk) or (c.company = 'kinetic' and v_rks) then raise exception 'That permission does not exist for this company.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_on then
    if c.requires is not null and not exists (select 1 from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key = c.requires) then
      raise exception 'Tick the View first: %.', (select label from public.access_catalogue where key = c.requires) using errcode = 'restrict_violation';
    end if;
    insert into public.access_grants (tenant_id, user_id, key, granted_by) values (v_ten, p_user, p_key, 'Admin ' || coalesce(v_me, '?'))
    on conflict (tenant_id, user_id, key) do nothing;
  else
    delete from public.access_grants g where g.tenant_id = v_ten and g.user_id = p_user and g.key in (select k.key from public.access_catalogue k where k.key = p_key or k.requires = p_key);
  end if;
end $$;
