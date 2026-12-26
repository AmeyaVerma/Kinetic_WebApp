-- A second run stops here and changes nothing; 3631_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3631 and signature = '(done)') then raise exception '3631 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3631 (A7: Y14): phone alerts have a switch per company, and Kinetic's approvals ring too.
--  * The value of today is copied to RKS, Kinetic and Fedrex, so nothing changes by itself at RKS and Fedrex. The old row stays where it is and is no longer read.
--  * Kinetic: a House BL waiting for a yes, a release asked before payment, a Customs hold waiting. The text says the booking number and nothing else: no customer, no amount.
--  * One phone holds one registration, made in the company that was open. An Admin of Kinetic gets Kinetic's approvals on it as well.
--  * What was waiting before sending was switched on is not sent.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public.security_settings (key, value, updated_by)
select 'phone_notifications:' || t.id, s.value || case when t.company_kind = 'kinetic' then jsonb_build_object('since', now()) else '{}' end, s.updated_by from public.security_settings s cross join public.tenants t where s.key = 'phone_notifications' and t.company_kind is not null on conflict (key) do nothing;

create policy "phone switch of the open company" on public.security_settings as restrictive for all to authenticated
  using (key not like 'phone\_notifications:%' or key = 'phone_notifications:' || (select public.auth_tenant_id())) with check (key not like 'phone\_notifications:%' or key = 'phone_notifications:' || (select public.auth_tenant_id()));
create policy "signed-in read own phone switch" on public.security_settings for select to authenticated using (key = 'phone_notifications:' || (select public.auth_tenant_id()));

create or replace function public._phone_switch(p_tenant uuid) returns jsonb language sql stable security definer set search_path to 'public' as $function$ select s.value from public.security_settings s where s.key = 'phone_notifications:' || p_tenant $function$;

select pg_temp.swap(3631, 'public.set_phone_notifications(boolean,boolean,boolean)', 'declare v jsonb; v_was boolean;', $b$declare v jsonb; v_was boolean; v_on boolean; v_ten uuid := public.auth_tenant_id(); v_key text := 'phone_notifications:' || public.auth_tenant_id();$b$);
select pg_temp.swap(3631, 'public.set_phone_notifications(boolean,boolean,boolean)', $a$  select coalesce((value ->> 'approvals_only')::boolean, false) into v_was from public.security_settings where key = 'phone_notifications';$a$,
  $b$  select coalesce((value ->> 'approvals_only')::boolean, false), coalesce((value ->> 'on')::boolean, false) into v_was, v_on from public.security_settings where key = v_key;$b$);
select pg_temp.swap(3631, 'public.set_phone_notifications(boolean,boolean,boolean)', $a$coalesce(p_approvals_only, v_was, true));$a$, $b$coalesce(p_approvals_only, v_was, true),
         'since', case when coalesce(p_on, false) and not coalesce(v_on, false) then to_jsonb(now()) else coalesce((select value -> 'since' from public.security_settings where key = v_key), to_jsonb(now())) end);$b$);
select pg_temp.swap(3631, 'public.set_phone_notifications(boolean,boolean,boolean)', $a$values ('phone_notifications', v, now(), auth.uid())$a$, $b$values (v_key, v, now(), auth.uid())$b$);
select pg_temp.swap(3631, 'public.set_phone_notifications(boolean,boolean,boolean)', $a$  if coalesce(v_was, false) and not (v ->> 'approvals_only')::boolean then update public.push_subscriptions set baselined_at = null; end if;$a$,
  $b$  if coalesce(v_was, false) and not (v ->> 'approvals_only')::boolean or (v ->> 'on')::boolean and not coalesce(v_on, false) then update public.push_subscriptions set baselined_at = null where tenant_id = v_ten; end if;$b$);

select pg_temp.swap(3631, 'public.push_scan()', $a$  select value into s from public.security_settings where key = 'phone_notifications';
  if coalesce((s ->> 'on')::boolean, false) = false then return 0; end if;
$a$, '');
select pg_temp.swap(3631, 'public.push_scan()', $a$    select distinct ps.user_id, ps.tenant_id from public.push_subscriptions ps
      join public.profiles p on p.id = ps.user_id and p.status = 'Active'
      join public.memberships m on m.user_id = ps.user_id and m.tenant_id = ps.tenant_id and m.role not in ('customer', 'agent')
     where public.ff_rules_tenant(ps.tenant_id) and (coalesce((s ->> 'test_only')::boolean, true) = false or public._is_test_user(ps.user_id))
  loop
    if exists (select 1 from public.push_subscriptions ps where ps.user_id = r.user_id and ps.baselined_at is null) then$a$, $b$    -- 3631: each company by its own switch; an Admin of Kinetic also gets Kinetic's approvals on a phone registered in another company
    select q.*, exists (select 1 from public.push_subscriptions z where z.user_id = q.user_id and z.baselined_at is null) fresh from (
    select distinct ps.user_id, ps.tenant_id, false extra from public.push_subscriptions ps
      join public.profiles p on p.id = ps.user_id and p.status = 'Active'
      join public.memberships m on m.user_id = ps.user_id and m.tenant_id = ps.tenant_id and m.role not in ('customer', 'agent')
     where public.ff_rules_tenant(ps.tenant_id)
    union
    select distinct ps.user_id, m.tenant_id, true from public.push_subscriptions ps join public.profiles p on p.id = ps.user_id and p.status = 'Active' join public.memberships m on m.user_id = ps.user_id and m.role = 'admin' and public.kl_tenant(m.tenant_id)
     where not exists (select 1 from public.push_subscriptions o where o.user_id = ps.user_id and o.tenant_id = m.tenant_id)) q
  loop
    s := public._phone_switch(r.tenant_id);
    if not coalesce((s ->> 'on')::boolean, false) or coalesce((s ->> 'test_only')::boolean, true) and not public._is_test_user(r.user_id) then continue; end if;
    if public.kl_tenant(r.tenant_id) then total := total + public._kl_push_collect(r.user_id, r.tenant_id, (s ->> 'since')::timestamptz, coalesce((s ->> 'approvals_only')::boolean, false) or r.extra); end if;
    if r.extra then continue; end if;
    if r.fresh then$b$);

select pg_temp.swap(3631, 'public._push_collect(uuid,uuid,text)', $a$coalesce((select (value ->> 'approvals_only')::boolean from public.security_settings where key = 'phone_notifications'), false)$a$, $b$coalesce((public._phone_switch(p_ten) ->> 'approvals_only')::boolean, false)$b$);

-- Kinetic's own approvals, from where they stand, for one Admin. Asked again (another content) rings again; one's own request does not ring.
create or replace function public._kl_push_collect(p_user uuid, p_ten uuid, p_since timestamptz, p_only boolean) returns integer language plpgsql security definer set search_path to 'public' as $function$
declare n integer;
begin
  if not exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_ten and m.role = 'admin') then return 0; end if;
  insert into public.push_queue (tenant_id, user_id, ref_key, kind, title, body, url, status)
  -- with every alert on, a waiting approval already comes by the general way
  select p_ten, p_user, 'kl-ap-' || a.id || '-' || left(md5(coalesce(a.payload ->> 'stamp', '')), 8), 'kl_' || a.entity_type, case a.entity_type when 'bl_draft_to_real' then 'Kinetic: House BL to approve' else 'Kinetic: release asked before payment' end,
         coalesce(a.entity_ref || '. ', '') || 'Open the app to decide', '/approvals', 'Queued'
    from public.approvals a where p_only and a.tenant_id = p_ten and a.status = 'Pending' and a.entity_type in ('bl_draft_to_real', 'do_release') and a.requested_at > coalesce(p_since, now()) and a.requested_by_user is distinct from p_user
  union all
  select p_ten, p_user, 'kl-cu-' || h.id || '-' || coalesce(h.held_to::text, ''), 'kl_customs_hold', 'Kinetic: Customs hold to approve', k.booking_ref || '. Open the app to decide', '/nvocc/' || k.booking_ref || '?tab=container', 'Queued'
    from public.kl_customs_holds h join public.bookings k on k.id = h.booking_id where h.tenant_id = p_ten and h.status = 'waiting' and h.created_at > coalesce(p_since, now()) and h.created_by is distinct from p_user
     and exists (select 1 from public.container_notice_people q where q.tenant_id = p_ten and q.user_id = p_user and not q.only_late)
  union all
  -- a proforma waiting for this approver: the same line and key as the general way, for a phone registered in another company
  select p_ten, p_user, 'nt-' || x.id, x.type, x.title, 'Open the app to approve or reject', coalesce(x.link, '/'), 'Queued'
    from public.notifications x where x.user_id = p_user and x.tenant_id = p_ten and x.read_at is null and x.type = 'invoice_approval' and x.created_at > coalesce(p_since, now())
  on conflict (user_id, ref_key) do nothing;
  get diagnostics n = row_count; return n;
end $function$;
revoke all on function public._phone_switch(uuid), public._kl_push_collect(uuid, uuid, timestamptz, boolean) from public, anon, authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3631, '(done)', 'select 1');
notify pgrst, 'reload schema';
