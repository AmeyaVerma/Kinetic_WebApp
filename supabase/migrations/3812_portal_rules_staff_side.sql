-- A second run stops here and changes nothing; 3812_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3812 and signature = '(done)') then raise exception '3812 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3812 (docs/RKS_PORTAL_RULES.md, 26 Dec 2026): logins, alerts, activity, papers and "view as customer" at Kinetic, by the RKS rules. After 3811.
-- RKS: the same answers. Kinetic: as before until 3830. The agent portal keeps its own rules: agent logins and agent messages go as before.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

do $x$
declare c record;
begin
  for c in select * from (values ('public._portal_view_as()'), ('public.portal_view_as_start(uuid)'), ('public._portal_login_room(uuid)'), ('public.tg_portal_login_room()'), ('public.portal_log(text,text)'), ('public.tg_portal_activity()'),
    ('public.rks_portal_send_paper(text,text,jsonb,uuid)'), ('public._portal_staff_can(uuid,uuid)'), ('public.view_as_portal(uuid)')) v(fn) loop
    perform pg_temp.swap(3812, c.fn, 'public.is_rks_tenant(', 'public._portal_rules_on(');
  end loop;
end $x$;
-- a paper sent for an NVOCC booking keeps its booking
select pg_temp.swap(3812, 'public.rks_portal_send_paper(text,text,jsonb,uuid)', 'party_id, ff_shipment_id, doc_type', 'party_id, ff_shipment_id, booking_id, doc_type');
select pg_temp.swap(3812, 'public.rks_portal_send_paper(text,text,jsonb,uuid)', 't.party_id, t.ff_shipment_id, v_type', 't.party_id, t.ff_shipment_id, t.booking_id, v_type');
-- who hears of it: at Kinetic the document desks have their own ticks
select pg_temp.swap(3812, 'public._portal_alert(uuid,text)', $a$(public.is_rks_tenant(p_tenant) and public.access_new(p_tenant, m.user_id, m.role, p_key))$a$,
  $b$(public._portal_rules_on(p_tenant) and (public.access_new(p_tenant, m.user_id, m.role, p_key) or (p_key = 'rb.documents.approve_file.use' and not public.is_rks_tenant(p_tenant)
        and (public.access_new(p_tenant, m.user_id, m.role, 'kb.documents.use') or public.access_new(p_tenant, m.user_id, m.role, 'kf.documents.use')))))$b$);
select pg_temp.swap(3812, 'public.tg_portal_message_to_staff()', $a$public._portal_alert(th.tenant_id, 'cust.portal.view') a$a$, $b$public._portal_alert(th.tenant_id, case when th.portal_kind = 'agent' then null else 'cust.portal.view' end) a$b$);
select pg_temp.swap(3812, 'public.tg_portal_message_to_staff()', $a$where public.is_rks_tenant(th.tenant_id) and$a$, $b$where public._portal_rules_on(th.tenant_id) and th.portal_kind is distinct from 'agent' and$b$);
-- rule 4: we give the password ourselves
select pg_temp.swap(3812, 'public.portal_staff_login_finish(uuid,uuid,uuid,uuid,text,text,text,boolean)', $a$if public.is_rks_tenant(p_tenant) then -- 3803$a$, $b$if public._portal_rules_on(p_tenant) then -- 3803$b$);
select pg_temp.swap(3812, 'public.portal_staff_login_finish(uuid,uuid,uuid,uuid,text,text,text,boolean)', $a$last_error = 'The password is given by RKS.'$a$, $b$last_error = case when public.is_rks_tenant(p_tenant) then 'The password is given by RKS.' else 'We give the password.' end$b$);
-- rule 2, for customer logins
select pg_temp.swap(3812, 'public.decide_login_request(uuid,boolean,text)', $a$if public.is_rks_tenant(r.tenant_id) and not public.is_admin()$a$, $b$if public._portal_rules_on(r.tenant_id) and r.agent_id is null and not public.is_admin()$b$);
-- the credit limit and the sales person stay with us
select pg_temp.swap(3812, 'public.portal_profile()', 'not public.is_rks_tenant(v_t)', 'not public._portal_rules_on(v_t)'); -- the sales person
select pg_temp.swap(3812, 'public.portal_profile()', $a$not public.feature_on(v_t, 'credit_limit_off')$a$, $b$not public.feature_on(v_t, 'credit_limit_off') and not public._portal_rules_on(v_t)$b$); -- the limit, also while limits are in use

insert into public._functions_before (migration, signature, body) values (3812, '(done)', 'select 1');
notify pgrst, 'reload schema';
