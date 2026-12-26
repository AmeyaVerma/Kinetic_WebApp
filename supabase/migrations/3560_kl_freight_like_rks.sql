-- A second run stops here and changes nothing; 3560_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3560 and signature = '(done)') then raise exception '3560 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3560 Kinetic like RKS, freight containers and dates (F37, F41, F47, F49, F51, F64, F65, F72, F75, F119, F120, F121, F128, F144, F149, F157, D10 to D12, D16).
-- Every rule has its own named test, so one can be switched off for Kinetic without touching the others: RKS always, Kinetic while its setting is true.
-- is_rks_tenant is never true for Kinetic. RKS and Fedrex answers do not change.
-- helpers of this file only: keep the body for the undo, then change one piece of text that must occur exactly as often as expected
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create or replace function public._kl_feature(p_tenant uuid, p_key text) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select coalesce((select s.value = 'true'::jsonb from public.kl_settings s where s.tenant_id = p_tenant and s.key = p_key), false)
$function$;
revoke all on function public._kl_feature(uuid, text) from public, anon, authenticated;

do $x$
declare r record;
begin
  for r in select * from (values
    ('box_days_rule',        'box_days',        'One last day per container on every screen (freight): own date, else DO date, else free days'),
    ('box_rights_rule',      'box_rights',      'Container dates, damage and repair cost only by the people ticked for them'),
    ('box_notice_rule',      'box_notices',     'Free-day notices go to the named people, per container'),
    ('date_order_rule',      'date_order',      'Dates that cannot be right are refused (freight jobs, containers, steps, voyages)'),
    ('weight_rule',          'weights',         'Booking weight follows the containers only when all are filled; net above gross is refused'),
    ('invoice_warning_rule', 'invoice_warnings','Invoice warnings show only to people who make invoices'),
    ('sail_by_date_rule',    'sail_by_date',    'Freight exports become Sailed the day after the ETD; On board follows its date on imports'),
    ('auto_close_rule',      'close_when_done', 'Finished freight jobs: the RKS closing checks')) v(fn, key, note)
  loop
    execute format('create or replace function public.%I(p_tenant uuid) returns boolean language sql stable security definer set search_path to ''public'' as $f$ select public.is_rks_tenant(p_tenant) or public._kl_feature(p_tenant, %L) $f$', r.fn, r.key);
    execute format('revoke all on function public.%I(uuid) from public, anon', r.fn);
    execute format('grant execute on function public.%I(uuid) to authenticated, service_role', r.fn);
    insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, r.key, 'true'::jsonb, r.note, 'migration 3560' from public.tenants t where public.kl_tenant(t.id) on conflict (tenant_id, key) do nothing;
  end loop;
  insert into public.kl_settings (tenant_id, key, value, note, updated_by) select t.id, v.key, v.val::jsonb, v.note, 'migration 3560' from public.tenants t, (values
    ('icd_days_from_port', 'true', 'Free days of an ICD import start at the port of discharge (RKS: at the ICD)'),
    ('auto_close_on', 'false', 'The ERP closes finished bookings by itself. Off until an Admin has seen the list of what would close and says yes')) v(key, val, note)
   where public.kl_tenant(t.id) on conflict (tenant_id, key) do nothing;
end $x$;

-- ---------- one last day (F47, F51, F144, F121). Kinetic: the clock always starts at the port (owner, 25 Dec); RKS: at the final place as before
select pg_temp.swap(3560, 'public._container_days(uuid,boolean,uuid)', $a$public.is_rks_tenant(p_tenant) rks)$a$, $b$public.box_days_rule(p_tenant) rks, public._kl_feature(p_tenant, 'icd_days_from_port') at_port)$b$);
select pg_temp.swap(3560, 'public._container_days(uuid,boolean,uuid)', $a$case when f.onward then coalesce($a$, $b$case when f.onward and not t.at_port then coalesce($b$);
select pg_temp.swap(3560, 'public._detention_rows(uuid,boolean)', 'public.is_rks_tenant(p_tenant)', 'public.box_days_rule(p_tenant)');
select pg_temp.swap(3560, 'public._return_due(uuid,integer)', 'public.is_rks_tenant(p_tenant)', 'public.box_days_rule(p_tenant)');
select pg_temp.swap(3560, 'public.ff_free_days(uuid)', 'public.is_rks_tenant(s.tenant_id)', 'public.box_days_rule(s.tenant_id)');
select pg_temp.swap(3560, 'public.ff_free_days(uuid)', $a$  v_from := case when public.ff_fpod_differs$a$, $b$  v_from := case when not public._kl_feature(s.tenant_id, 'icd_days_from_port') and public.ff_fpod_differs$b$);
select pg_temp.swap(3560, 'public.do_valid_moves_containers()', 'public.is_rks_tenant(new.tenant_id)', 'public.box_days_rule(new.tenant_id)');

-- ---------- notices (F49, F149): the same people as RKS
select pg_temp.swap(3560, 'public._container_notice_to(uuid,boolean)', 'public.is_rks_tenant(p_tenant)', 'public.box_notice_rule(p_tenant)', 2);
select pg_temp.swap(3560, 'public._container_alert_for(uuid,uuid,boolean,boolean)', 'public.is_rks_tenant(p_tenant)', 'public.box_notice_rule(p_tenant)');
select pg_temp.swap(3560, 'public.free_day_warnings()', 'public.is_rks_tenant(id) rks', 'public.box_notice_rule(id) rks');
select pg_temp.swap(3560, 'public.detention_notice_back()', 'public.is_rks_tenant(new.tenant_id)', 'public.box_notice_rule(new.tenant_id)');
select pg_temp.swap(3560, 'public.rks_alerts()', 'v_ops and not public.is_rks_tenant(v_ten) and not exists', 'v_ops and not public.box_notice_rule(v_ten) and not exists');
select pg_temp.swap(3560, 'public.rks_alerts()', 'case when public.is_rks_tenant(v_ten) then 3 else 2 end', 'case when public.box_notice_rule(v_ten) then 3 else 2 end');
select pg_temp.swap(3560, 'public.rks_alerts()', 'v_ops and public.is_rks_tenant(v_ten) and public._container_alert_for', 'v_ops and public.box_notice_rule(v_ten) and public._container_alert_for');
select pg_temp.swap(3560, 'public.rks_alerts()', 'c.return_by is null and not public.is_rks_tenant(v_ten)', 'c.return_by is null and not public.box_notice_rule(v_ten)');
insert into public.container_notice_people (tenant_id, user_id, only_late)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, x.u::uuid, x.l from (values ('8b16fab2-7df4-442e-adf7-4275c75bc2cd', false), ('0137b53c-1264-43df-82ca-938a564fc977', false), ('594349ec-eea9-40e1-82c9-3cf75ec36ac2', false), ('2aee237f-6dc4-4a4a-8fc6-4d77839cd579', true)) x(u, l)
 where exists (select 1 from public.memberships m where m.user_id = x.u::uuid and m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd') on conflict do nothing;

-- ---------- who may change what (F37, F41): Chitra and Dhananjay hold the date tick at Kinetic already; Dhananjay gets the container and repair ticks as on RKS
select pg_temp.swap(3560, 'public.can_set_container_dates()', 'public.is_rks_tenant(public.auth_tenant_id())', 'public.box_rights_rule(public.auth_tenant_id())');
select pg_temp.swap(3560, 'public.container_return_dates(uuid,jsonb)', 'public.is_rks_tenant(public.auth_tenant_id())', 'public.box_rights_rule(public.auth_tenant_id())', 2);
select pg_temp.swap(3560, 'public.rks_mnr_repairs(uuid)', 'public.is_rks_tenant(v_ten)', 'public.box_rights_rule(v_ten)');
select pg_temp.swap(3560, 'public.guard_container_remove()', 'public.is_rks_tenant(old.tenant_id)', 'public.box_rights_rule(old.tenant_id)');
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select '346b813c-572d-487a-ba55-e800f04753fd'::uuid, '8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, k, '3560: Siddharth, same people as RKS' from unnest(array['rb.container.use', 'rb.container.repairs.use']) k
 where exists (select 1 from public.memberships m where m.user_id = '8b16fab2-7df4-442e-adf7-4275c75bc2cd' and m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd') on conflict do nothing;

-- ---------- dates and weights (F119, F120, F128, F64)
select pg_temp.swap(3560, 'public.guard_ff_dates()', 'public.is_rks_tenant(new.tenant_id)', 'public.date_order_rule(new.tenant_id)');
select pg_temp.swap(3560, 'public.guard_voyage_dates()', 'public.is_rks_tenant(new.tenant_id)', 'public.date_order_rule(new.tenant_id)');
select pg_temp.swap(3560, 'public.guard_ff_tick_date()', 'public.is_rks_tenant(new.tenant_id)', 'public.date_order_rule(new.tenant_id)');
select pg_temp.swap(3560, 'public.guard_ff_container_dates()', 'public.is_rks_tenant(new.tenant_id)', 'public.date_order_rule(new.tenant_id)');
do $x$ begin -- the release package (3523) opens this one for Kinetic too; whichever comes first is enough
  if position('_small_check_rules(' in pg_get_functiondef('public.guard_rks_booking_values()'::regprocedure)) = 0 then
    perform pg_temp.swap(3560, 'public.guard_rks_booking_values()', 'public.is_rks_tenant(new.tenant_id)', 'public.date_order_rule(new.tenant_id)');
  end if;
end $x$;
select pg_temp.swap(3560, 'public.ff_container_totals()', 'public.is_rks_tenant(s.tenant_id)', 'public.weight_rule(s.tenant_id)');
select pg_temp.swap(3560, 'public.guard_ff_net_gross()', 'public.is_rks_tenant(new.tenant_id)', 'public.weight_rule(new.tenant_id)');

-- ---------- warnings, sailing by date, cut-offs (F65, F72, F75)
select pg_temp.swap(3560, 'public.rks_warnings()', $a$(not public.is_rks_tenant(public.auth_tenant_id()) or public.can('acc.invoice.create.use'))$a$, $b$(not public.invoice_warning_rule(public.auth_tenant_id()) or public.can('acc.invoice.create.use'))$b$, 2);
select pg_temp.swap(3560, 'public.rks_booking_stages(uuid[])', 'public.is_rks_tenant(public.auth_tenant_id())', 'public.sail_by_date_rule(public.auth_tenant_id())', 2);
select pg_temp.swap(3560, 'public.rks_auto_on_board()', 'public.is_rks_tenant(s.tenant_id)', 'public.sail_by_date_rule(s.tenant_id)', 2);
select pg_temp.swap(3560, 'public.rks_cutoff_reminders()', 'public.is_rks_tenant(f.tenant_id)', 'public.sail_by_date_rule(f.tenant_id)');

-- ---------- closing (F157): the RKS checks for Kinetic freight. By itself only once an Admin has said yes to the list (auto_close_on)
select pg_temp.swap(3560, 'public.rks_close_blockers(uuid)', 'public.is_rks_tenant(s.tenant_id)', 'public.auto_close_rule(s.tenant_id)', 2);
select pg_temp.swap(3560, 'public.request_booking_close(uuid,text)', 'public.is_rks_tenant(s.tenant_id)', 'public.auto_close_rule(s.tenant_id)');
select pg_temp.swap(3560, 'public.rks_auto_close()', 'where public.is_rks_tenant(s.tenant_id)', $b$where (public.is_rks_tenant(s.tenant_id) or public.auto_close_rule(s.tenant_id) and public._kl_feature(s.tenant_id, 'auto_close_on'))$b$);

-- A Kinetic booking number is never used again (D16): 3525 refuses it.

insert into public._functions_before (migration, signature, body) values (3560, '(done)', 'select 1');
