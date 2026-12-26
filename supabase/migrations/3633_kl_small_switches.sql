-- A second run stops here and changes nothing; 3633_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3633 and signature = '(done)') then raise exception '3633 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3633 (A8: Y18, S27): five small switches for Kinetic. RKS and Fedrex answer as before.
--  report_problem    a problem reported at Kinetic rings the same person as at RKS. Who that is stands in a setting, no longer in the code.
--  mail_needs_sender no mail is queued while the company has no mailbox (kl_settings mailbox_connected). Sign-in codes are not touched.
--  credit_limit_off  a typed credit limit stops nobody and is not shown on the portal.
--  comment_tick      writing a comment on a freight booking needs its tick, as at RKS.
--  The lowest margin of a quote has one value per company, starting with the value of today.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public.security_settings (key, value) values ('problem_report_to', jsonb_build_object('user', '03fa248f-d9df-4be8-b43b-8e43d22c40e2')) on conflict (key) do nothing;
select pg_temp.swap(3633, 'public.tg_problem_report_bell()', $a$
begin
  if public.is_rks_tenant(new.tenant_id) then
    perform public.notify_user(new.tenant_id, '03fa248f-d9df-4be8-b43b-8e43d22c40e2', 'problem_report',$a$, $b$
declare v_to uuid := (select public.try_uuid(s.value ->> 'user') from public.security_settings s where s.key = 'problem_report_to');
begin
  if v_to is not null and public.feature_on(new.tenant_id, 'report_problem') then
    perform public.notify_user(new.tenant_id, v_to, 'problem_report',$b$);

insert into public.kl_settings (tenant_id, key, value, note) select t.id, 'mailbox_connected', 'false', 'Mail is sent only once a mailbox is connected for the company. Until then no mail is queued.' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;
select pg_temp.swap(3633, 'public._mail_sender_ready(uuid)', 'select not public.is_rks_tenant(p_tenant)', $b$select case when public.feature_on(p_tenant, 'mail_needs_sender') then public._kl_feature(p_tenant, 'mailbox_connected') else true end$b$);

select pg_temp.swap(3633, 'public.credit_position(uuid,uuid)', 'if ca.credit_limit is not null and not public.is_rks_tenant(p_tenant) then -- 3332: RKS does not use credit limits', $b$if ca.credit_limit is not null and not public.feature_on(p_tenant, 'credit_limit_off') then -- 3332: RKS does not use credit limits; 3633: nor does Kinetic$b$);
do $p$ declare r regprocedure; begin
  select oid::regprocedure into strict r from pg_proc where proname = 'portal_profile' and pronamespace = 'public'::regnamespace;
  perform pg_temp.swap(3633, r::text, $a$'creditLimit', case when not public.is_rks_tenant(v_t) then$a$, $b$'creditLimit', case when not public.feature_on(v_t, 'credit_limit_off') then$b$);
end $p$;

select pg_temp.swap(3633, 'public.add_record_comment(text,uuid,text,uuid[])', $a$(p_table = 'ff_shipments' and public.is_rks_tenant(v_ten) and$a$, $b$(p_table = 'ff_shipments' and public.feature_on(v_ten, 'comment_tick') and$b$);

insert into public.security_settings (key, value) select 'min_margin_pct:' || t.id, coalesce((select s.value from public.security_settings s where s.key = 'rks_min_margin_pct'), '10'::jsonb) from public.tenants t where t.company_kind in ('rks', 'kinetic') on conflict (key) do nothing;
create policy "small switches of the open company" on public.security_settings as restrictive for all to authenticated
  using ((key not like 'min\_margin\_pct:%' or key = 'min_margin_pct:' || (select public.auth_tenant_id())) and (key <> 'problem_report_to' or (select public.ff_rules_tenant(public.auth_tenant_id()))))
  with check ((key not like 'min\_margin\_pct:%' or key = 'min_margin_pct:' || (select public.auth_tenant_id())) and (key <> 'problem_report_to' or (select public.ff_rules_tenant(public.auth_tenant_id()))));
create or replace function public.min_margin_pct() returns numeric language sql stable security definer set search_path to 'public' as $function$
  select (s.value #>> '{}')::numeric from public.security_settings s where s.key = 'min_margin_pct:' || public.auth_tenant_id() and public.is_admin()
$function$;
revoke all on function public.min_margin_pct() from public, anon; grant execute on function public.min_margin_pct() to authenticated;
comment on function public.min_margin_pct() is 'The lowest margin of a quote for the open company, Admins only (3633). No screen asks for it while quotations stay closed.';

insert into public._functions_before (migration, signature, body) values (3633, '(done)', 'select 1');
notify pgrst, 'reload schema';
