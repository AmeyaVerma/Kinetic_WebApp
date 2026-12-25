-- 3382 (RKS audit F167, F182). Each person at RKS gets the live alerts, warnings and to-do lines of their own job in place of the same 120 for everyone:
--   documents person: booking data, steps, papers. Containers person: containers. Accounts: invoices and Zoho. Admins: everything except the daily
--   "did this step happen" questions. A person with none of these jobs still sees everything, so nothing is lost for a new login.
-- Also at RKS: no question about optional steps, invoice steps or the job order of an ICD booking; a step done per container is asked only when every container has its date; an answered or read question
-- does not come back the next day; "At risk" no longer marks a booking that is simply at sea. Kinetic sees what it sees today.
insert into public._functions_before (migration, signature, body)
select 3382, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.rks_alerts()', 'public.rks_warnings()', 'public.rks_today_items()', 'public.rks_at_risk()']) x on conflict do nothing;

create or replace function public.rks_hidden_alerts() returns text[] language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public.auth_tenant_id(); v_me text[] := '{}';
begin
  if v_t is null or auth.uid() is null or not public.is_rks_tenant(v_t) then return '{}'; end if;
  if public.is_admin() then v_me := array['admin'];
  else
    if public.can('home.card.missing.view') then v_me := v_me || 'docs'::text; end if;
    if public.can('home.card.containers.view') then v_me := v_me || 'box'::text; end if;
    if public.can('acc.receipts.use') then v_me := v_me || 'money'::text; end if;
    if v_me = '{}' then return '{}'; end if;
  end if;
  return (select coalesce(array_agg(k.kind), '{}') from (values
    ('step_confirm', '{docs}'::text[]), ('eta_changed', '{docs}'), ('lifecycle_stale', '{docs}'), ('cro_expiring', '{docs,admin}'), ('document_missing', '{docs,admin}'), ('duplicate_hbl', '{docs,admin}'),
    ('quote_expiring', '{admin}'), ('eta_passed', '{docs,box,admin}'), ('do_expiring', '{docs,box,admin}'), ('invoice_unpaid', '{money,admin}'), ('zoho_failed', '{money,admin}'), ('tds_form16a', '{money,admin}'), ('no_dues_chase', '{money,admin}'),
    ('container_type', '{docs,box,admin}'), ('container_count', '{docs,box,admin}'), ('container_check', '{docs,box,admin}'), ('container_duplicate', '{docs,box,admin}'), ('moved_no_do', '{docs,box,admin}'),
    ('dates_missing', '{docs,admin}'), ('route', '{docs,admin}'), ('no_agent', '{docs,admin}'), ('etd_passed', '{docs,admin}'), ('document_deleted', '{docs,admin}'),
    ('delivered_no_invoice', '{money,admin}'), ('not_ready_to_invoice', '{money,admin}'), ('fx_rate', '{money,admin}'),
    ('etd_today', '{docs,admin}'), ('docs_soon', '{docs,admin}'), ('arriving', '{docs,box,admin}')) k(kind, jobs) where not k.jobs && v_me);
end $function$;
revoke all on function public.rks_hidden_alerts() from public, anon;
grant execute on function public.rks_hidden_alerts() to authenticated;

do $m$
declare b text; f text; t text; n int;
begin
  -- the bell's live list
  b := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  foreach t in array array['v_inv boolean;', 'where v_admin and public.notify_critical(r.k)
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);', '''sc-'' || p.ff_id || ''-'' || p.code || ''-'' || ((now() at time zone ''Asia/Kolkata'')::date)',
      '''su-'' || p.ff_id || ''-'' || p.code || ''-'' || ((now() at time zone ''Asia/Kolkata'')::date)', '         group by f.id, f.ref, x.code, x.name
      ) p', ' day(s)'', ''/approvals'', ''ap-'''] loop
    if (length(b) - length(replace(b, t, ''))) / length(t) <> 1 then raise exception '3382: rks_alerts has changed near %', left(t, 60); end if;
  end loop;
  b := replace(b, 'v_inv boolean;', 'v_inv boolean; v_rks boolean; v_hide text[];');
  b := replace(b, 'v_admin := v_role = ''admin'';', 'v_rks := public.is_rks_tenant(v_ten); v_hide := public.rks_hidden_alerts(); v_admin := v_role = ''admin'';');
  b := replace(b, 'where v_admin and public.notify_critical(r.k)
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false);',
    'where r.k <> all (v_hide) and (v_admin and public.notify_critical(r.k)
      or not exists (select 1 from public.notification_prefs p where p.tenant_id = v_ten and p.user_id = auth.uid() and p.type = r.k and p.enabled = false));');
  -- a question once read stays read: at RKS the key holds the planned day, not today
  b := replace(b, '''sc-'' || p.ff_id || ''-'' || p.code || ''-'' || ((now() at time zone ''Asia/Kolkata'')::date)', '''sc-'' || p.ff_id || ''-'' || p.code || ''-'' || case when v_rks then p.d else ((now() at time zone ''Asia/Kolkata'')::date) end');
  b := replace(b, '''su-'' || p.ff_id || ''-'' || p.code || ''-'' || ((now() at time zone ''Asia/Kolkata'')::date)', '''su-'' || p.ff_id || ''-'' || p.code || ''-'' || case when v_rks then p.d else ((now() at time zone ''Asia/Kolkata'')::date) end');
  -- no optional steps; invoices stand on Accounts' own list, not in the documents person's questions; an ICD booking needs no job order (F76)
  t := 's.active and (not s.invoicing or v_inv)';
  n := (length(b) - length(replace(b, t, ''))) / length(t);
  if n <> 4 then raise exception '3382: rks_alerts step questions have changed (%)', n; end if;
  b := replace(b, t, 's.active and not (v_rks and (s.optional or s.invoicing or s.code = ''imp_job_order'' and public.ff_fpod_differs(f.fpod, f.destination))) and (not s.invoicing or v_inv)');
  -- a container step is asked only when the last container has its date too
  b := replace(b, '         group by f.id, f.ref, x.code, x.name
      ) p', '         group by f.id, f.ref, x.code, x.name, x.container_field
        having not v_rks or count(*) = (select count(*) from public.ff_containers a where a.ff_shipment_id = f.id)
      ) p');
  -- the Approvals page is gone at RKS: open the booking, or Home
  b := replace(b, ' day(s)'', ''/approvals'', ''ap-''', ' day(s)'', case when v_rks then case when a.entity_type like ''booking%'' and a.entity_id ~ ''^[0-9a-f-]{36}$'' then ''/freight/'' || a.entity_id else ''/home'' end else ''/approvals'' end, ''ap-''');
  execute b;

  -- the triangle's list
  b := pg_get_functiondef('public.rks_warnings()'::regprocedure);
  if (length(b) - length(replace(b, 'return query
  with b as (', ''))) / length('return query
  with b as (') <> 1 or (length(b) - length(replace(b, 'r.currency = ''USD'');', ''))) / length('r.currency = ''USD'');') <> 1 or position('v_today date := (now() at time zone ''Asia/Kolkata'')::date;' in b) = 0 then raise exception '3382: rks_warnings has changed'; end if;
  b := replace(b, 'v_today date := (now() at time zone ''Asia/Kolkata'')::date;', 'v_today date := (now() at time zone ''Asia/Kolkata'')::date; v_hide text[] := public.rks_hidden_alerts();');
  b := replace(b, 'return query
  with b as (', 'return query select z.* from (
  with b as (');
  b := replace(b, 'r.currency = ''USD'');', 'r.currency = ''USD'')
  ) z(z_rule, z_ff, z_ref, z_message, z_tab) where z.z_rule <> all (v_hide);');
  execute b;

  b := pg_get_functiondef('public.rks_today_items()'::regprocedure);
  if (length(b) - length(replace(b, 'where not coalesce(s.done, false) and (', ''))) / length('where not coalesce(s.done, false) and (') <> 1 then raise exception '3382: rks_today_items has changed'; end if;
  b := replace(b, 'v_n int;', 'v_n int; v_hide text[] := public.rks_hidden_alerts();');
  if position('v_hide' in b) = 0 then raise exception '3382: rks_today_items has changed (2)'; end if;
  execute replace(b, 'where not coalesce(s.done, false) and (', 'where split_part(i.k, '':'', 1) <> all (v_hide) and not coalesce(s.done, false) and (');

  -- At risk: the two noisy rules
  b := pg_get_functiondef('public.rks_at_risk()'::regprocedure);
  f := 'case when coalesce(f.lc_last_at, f.created_at) < now() - interval ''7 days'' then ''Lifecycle has not moved in 7 days'' end';
  t := 'l.old_data->>''pod_eta'' is not null and l.old_data->>''pod_eta'' is distinct from l.new_data->>''pod_eta'') >= 3
             then ''ETA has moved 3 or more times'' end';
  if position(f in b) = 0 or position(t in b) = 0 then raise exception '3382: rks_at_risk has changed'; end if;
  -- a booking quietly at sea is not at risk: only one that should be moving (not sailed yet and past its ETD, or within 7 days of its ETA, or past it)
  b := replace(b, f, 'case when public.is_rks_tenant(v_t) then
                    case when coalesce(f.lc_last_at, f.created_at) < now() - interval ''14 days'' and not coalesce(f.on_hold, false)
                          and (coalesce(f.fpod_eta, f.pod_eta, f.eta)::date <= v_today + 7 or coalesce(f.pol_etd, f.etd)::date < v_today and coalesce(f.fpod_eta, f.pod_eta, f.eta) is null)
                         then ''No step ticked for 14 days although it is due'' end
                  when coalesce(f.lc_last_at, f.created_at) < now() - interval ''7 days'' then ''Lifecycle has not moved in 7 days'' end');
  execute replace(b, t, 'l.old_data->>''pod_eta'' is not null and l.old_data->>''pod_eta'' is distinct from l.new_data->>''pod_eta''
                    and (not public.is_rks_tenant(v_t) or left(l.old_data->>''pod_eta'', 10) is distinct from left(l.new_data->>''pod_eta'', 10) and l.changed_at > now() - interval ''21 days'' and coalesce(f.fpod_eta, f.pod_eta, f.eta)::date >= v_today)) >= 3
             then case when public.is_rks_tenant(v_t) then ''ETA has moved 3 or more times in 3 weeks'' else ''ETA has moved 3 or more times'' end end');
end $m$;
