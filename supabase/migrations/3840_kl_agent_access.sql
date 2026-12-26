-- A second run stops here and changes nothing; 3840_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3840 and signature = '(done)') then raise exception '3840 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3840 (docs/KINETIC_PORTAL_RULES.md, Agent portal, 26 Dec 2026): what an agent sees, their logins, View as, the activity record and the alerts. After 3830.
-- The staff side waits for the switch 'agent_portal' (3850). There is no agent login yet, so what an agent login itself may do changes at once.
-- For the files after this one:
--   _kl_agent_now()            the agent of the signed-in login; null for anybody else, while a temporary password waits, and without an active agreement
--   _kl_agent_writer()         the same, and for 60 days after the agreement ended: the SOA and the messages;  kl_agent_access() tells the page which of the two it is
--   _kl_agent_mine()           ids of their NVOCC bookings;  _kl_agent_end(booking) = 'POL', 'POD', 'Both' or null
--   _kl_agent_free(booking)    free days left per box;  _kl_agent_box_state(status), _kl_agent_move_name(event) = the words for agents
--   _portal_note_agent(tenant, agent, user, action, ref) = one line in the activity record
--   Whatever an agent login puts in approvals is told to the people who answer agents (tg_agent_request_to_staff), so no other alert is needed for it.
do $x$ declare v text; begin
  if not exists (select 1 from public._functions_before where migration = 3830 and signature = '(done)') then raise exception '3840: run 3830 first. Nothing was changed.'; end if;
end $x$;
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public._functions_before (migration, signature, body)
select 3840, p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p
 where p.pronamespace = 'public'::regnamespace and p.proname in ('portal_agent_id', 'portal_can_see_booking', 'kl_agent_my_bookings', 'portal_staff_all_logins', '_portal_view_as', 'portal_view_as_start', 'portal_log', 'tg_portal_login_room') on conflict do nothing;

-- ---------- the switch, off
insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select t.id, 'agent_portal', 'false'::jsonb, 'Agent portal: logins and the staff screens for it', 'migration 3840' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;
create or replace function public._agent_portal_on(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$ select public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'agent_portal') $$;

-- ---------- rules 1 to 3: who the agent is, and their bookings
create or replace function public.portal_agent_id() returns uuid language sql stable security definer set search_path to 'public' as $$
  select a.agent_id from public.portal_accounts a where a.id = public._portal_me() and not (a.user_id = auth.uid() and public._portal_must_change(a.user_id)) $$;
create or replace function public._kl_agent_agreement(p_agent uuid) returns uuid language sql stable security definer set search_path to 'public' as $$
  select g.id from public.kl_agency_agreements g join public.agents a on a.id = g.agent_id and a.tenant_id = g.tenant_id
   where g.agent_id = p_agent and g.status in ('active', 'terminated') and (now() at time zone 'Asia/Kolkata')::date between g.valid_from and coalesce(g.valid_to, 'infinity'::date) order by (g.status = 'active') desc, g.valid_from desc limit 1 $$; -- ended for a later day: good until that day
-- the last day of the 60 after the agreement ended; null while one is active, when there was none, and after that day
create or replace function public._kl_agent_until(p_agent uuid) returns date language sql stable security definer set search_path to 'public' as $$
  select x.d from (select max(g.valid_to) + 60 d from public.kl_agency_agreements g join public.agents a on a.id = g.agent_id and a.tenant_id = g.tenant_id where g.agent_id = p_agent and g.status in ('active', 'terminated') and g.valid_from <= (now() at time zone 'Asia/Kolkata')::date) x
   where public._kl_agent_agreement(p_agent) is null and x.d >= (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function public._kl_agent_now() returns uuid language sql stable security definer set search_path to 'public' as $$
  select x.a from (select public.portal_me_agent() a) x where x.a is not null and public.kl_on() and public._kl_agent_agreement(x.a) is not null $$;
-- who may send the SOA and write to us. Another company's agents are not asked for an agreement
create or replace function public._kl_agent_writer() returns uuid language sql stable security definer set search_path to 'public' as $$
  select x.a from (select public.portal_me_agent() a) x where x.a is not null and (not public.kl_on() or public._kl_agent_agreement(x.a) is not null or public._kl_agent_until(x.a) is not null) $$;
create or replace function public.kl_agent_access() returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('state', case when public._kl_agent_agreement(x.a) is not null then 'on' when public._kl_agent_until(x.a) is not null then 'late' else 'closed' end, 'until', public._kl_agent_until(x.a))
    from (select public.portal_me_agent() a) x where x.a is not null and public.kl_on() $$;
create or replace function public._kl_agent_no() returns text language sql stable security definer set search_path to 'public' as $$
  select 'Your agreement with us is not active. ' || coalesce('You can send your SOA and write to us until ' || public._day(public._kl_agent_until(public.portal_me_agent())) || '.', 'Write to us by mail.') $$;
select pg_temp.swap(3840, 'public.portal_owns_thread(uuid,uuid,text)', 'p_agent = public.portal_me_agent()', 'p_agent = public._kl_agent_writer() /* 3840 */');
select pg_temp.swap(3840, 'public.portal_new_thread(text,text,text,jsonb,uuid)', 'v_agent uuid := public.portal_me_agent()', 'v_agent uuid := public._kl_agent_writer() /* 3840 */');
select pg_temp.swap(3840, 'public.portal_thread_folder_mine(text,boolean)', 'public.portal_me_agent() is not null', 'public._kl_agent_writer() is not null /* 3840 */');
-- At Nhava Sheva and Mundra we are the agent ourselves, whoever stands on the booking there. A test booking is for a test login.
create or replace function public._kl_agent_rows(p_booking uuid default null) returns table(booking_id uuid, at_pol boolean, at_pod boolean) language sql stable security definer set search_path to 'public' as $$
  with me as materialized (select public._kl_agent_now() a, public.auth_tenant_id() t, public.rks_portal_is_test_login() tst)
  select b.id, x.o, x.d from me join public.bookings b on b.tenant_id = me.t and b.module = 'nvocc' and (p_booking is null or b.id = p_booking)
   cross join lateral (select coalesce(b.booking_date, (b.created_at at time zone 'Asia/Kolkata')::date) dy) y
   cross join lateral (select coalesce(public.try_uuid(b.origin_agent_id) = me.a, false) and not public._kl_we_are_agent_on(b.tenant_id, b.pol, y.dy) o,
                              coalesce(coalesce(b.pod_agent_id, public.try_uuid(b.destination_agent_id)) = me.a, false) and not public._kl_we_are_agent_on(b.tenant_id, b.pod, y.dy) d) x
   where me.a is not null and (b.pod_agent_id = me.a or me.a::text in (lower(btrim(b.origin_agent_id)), lower(btrim(b.destination_agent_id))))
     and not coalesce(b.voided, false) and (me.tst or not coalesce(b.is_test, false)) and (x.o or x.d) $$;
create or replace function public._kl_agent_mine() returns setof uuid language sql stable security definer set search_path to 'public' as $$ select r.booking_id from public._kl_agent_rows() r $$;
create or replace function public._kl_agent_end(p_booking uuid) returns text language sql stable security definer set search_path to 'public' as $$
  select case when r.at_pol and r.at_pod then 'Both' when r.at_pol then 'POL' else 'POD' end from public._kl_agent_rows(p_booking) r where p_booking is not null $$;

-- the agent's ports: on their record and on their active agreements, not ours. 'Jebel Ali, AE' and 'JEBEL ALI' are one port
create or replace function public._kl_agent_ports(p_agent uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select coalesce(array_agg(z.p order by z.p), '{}') from (select distinct on (lower(btrim(x.p))) btrim(x.p) p from (
      select a.tenant_id t, unnest(a.ports_covered) p from public.agents a where a.id = p_agent
      union all select g.tenant_id, g.port from public.kl_agency_agreements g where g.agent_id = p_agent and g.status in ('active', 'terminated') and (now() at time zone 'Asia/Kolkata')::date between g.valid_from and coalesce(g.valid_to, 'infinity'::date)) x
    where coalesce(btrim(x.p), '') <> '' and not public._kl_we_are_agent_on(x.t, x.p, (now() at time zone 'Asia/Kolkata')::date) order by lower(btrim(x.p)), btrim(x.p)) z $$;
create or replace function public._kl_agent_port_in(p_port text, p_ports text[]) returns boolean language sql immutable set search_path to 'public' as $$
  select coalesce(public._kl_port_key(regexp_replace(p_port, '\s*[,(].*$', '')) in (select public._kl_port_key(regexp_replace(x, '\s*[,(].*$', '')) from unnest(p_ports) x), false) $$;

create or replace function public._kl_agent_free(p_booking uuid) returns table(container_id uuid, free_left int) language sql stable security definer set search_path to 'public' as $$
  select e.container_id, e.free - e.used from public._kl_export_clocks(p_booking) e where (select b.direction from public.bookings b where b.id = p_booking) = 'Export' and e.clock = 't' and e.stop is null and e.src not in ('form', 'none')
  union all select k.container_id, k.free_left - k.chargeable_days from public._kl_box_clock(p_booking) k
   where (select b.direction from public.bookings b where b.id = p_booking) is distinct from 'Export' and k.clock_start is not null and k.clock_end is null and public._kl_free_ok(p_booking, k.container_id) $$;
create or replace function public._kl_agent_box_state(p_status text) returns text language sql immutable set search_path to 'public' as $$
  select case p_status when 'available' then 'Empty in depot' when 'empty_out' then 'With shipper' when 'full_in' then 'Full at port' when 'on_vessel' then 'On board' when 'in_transshipment' then 'In transhipment' when 'discharged' then 'Discharged'
    when 'full_out' then 'With consignee' when 'empty_returned' then 'Empty, to survey' when 'damaged' then 'Damaged' when 'hold' then 'On hold' else 'No move yet' end $$;
create or replace function public._kl_agent_move_name(p_event text) returns text language sql immutable set search_path to 'public' as $$
  select case when p_event is null then null when p_event in ('off_hire', 'on_hire', 'lease_out', 'lease_return', 'total_loss') then 'Fleet change' else upper(left(w.w, 1)) || substr(w.w, 2) end from (select public._kl_move_words(p_event) w) w $$;

create or replace function public.portal_can_see_booking(b_id uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select case public.portal_kind()
    when 'customer' then exists (select 1 from public.bookings b where b.id = b_id and b.tenant_id = public.auth_tenant_id() and b.booking_party_id = public.portal_party_id()::text)
    when 'agent' then exists (select 1 from public._kl_agent_rows(b_id) r where b_id is not null) /* 3840: POL or POD agent, and no others */
    else false end $$;
create or replace function public.kl_agent_my_bookings()
returns table(booking_id uuid, booking_ref text, direction text, pol text, pod text, etd date, eta date, status text, hbl_no text) language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.kl_portal_check('agent');
  return query
  select b.id, b.booking_ref, b.direction, b.pol, b.pod, b.etd::date, b.eta::date, public.kl_booking_status(b.id),
         (select l.bl_number from public.bls l where l.booking_id = b.id and l.role = 'House' and l.status = 'Issued' order by l.created_at desc limit 1) /* 3840: an issued BL only */
    from public.bookings b where b.id in (select public._kl_agent_mine()) order by b.created_at desc limit 500;
end $$;
-- rule 6: no booking document shows by itself, and nobody is told that one is there
select pg_temp.swap(3840, 'public.portal_my_documents()', 'where public.portal_kind() is not null', $b$where public.portal_kind() is not null and public.portal_kind() <> 'agent' /* 3840 */$b$);
select pg_temp.swap(3840, 'public.portal_booking_document_file(uuid)', 'and public.portal_kind() is not null', $b$and public.portal_kind() is not null and public.portal_kind() <> 'agent' /* 3840 */$b$);
select pg_temp.swap(3840, 'public.tg_portal_booking_document()', $a$case when v_type = 'do_ready' then null else b.pod_agent_id end$a$, 'null::uuid /* 3840 */');
-- tables an agent could still read by themselves, with our inside words in them
create policy "agents read by function only" on public.booking_amendments as restrictive for select to authenticated using ((select public.portal_kind()) is distinct from 'agent');
create policy "agents read by function only" on public.booking_messages as restrictive for select to authenticated using ((select public.portal_kind()) is distinct from 'agent');
create policy "agents read by function only" on public.container_activities as restrictive for select to authenticated using ((select public.portal_kind()) is distinct from 'agent');
-- nothing is sent before the temporary password is changed
select pg_temp.swap(3840, 'public.portal_role_require(text)', 'if not public.portal_role_can(p_area) then', $b$if public.portal_kind() = 'agent' and public.portal_agent_id() is null then raise exception 'Set your own password first.' using errcode = 'insufficient_privilege'; end if; /* 3840 */
  if not public.portal_role_can(p_area) then$b$);

-- ---------- the activity record
alter table public.portal_activity add column if not exists agent_id uuid;
alter table public.portal_activity alter column party_id drop not null;
alter table public.portal_activity add constraint portal_activity_one_owner check (num_nonnulls(party_id, agent_id) = 1);
create index if not exists portal_activity_agent on public.portal_activity (tenant_id, agent_id, at desc) where agent_id is not null;
create or replace function public._portal_note_agent(p_tenant uuid, p_agent uuid, p_user uuid, p_action text, p_ref text) returns void language sql security definer set search_path to 'public' as $$
  insert into public.portal_activity (tenant_id, agent_id, user_id, action, ref) select p_tenant, p_agent, p_user, left(p_action, 60), left(p_ref, 160) $$;
create or replace function public.portal_log(p_action text, p_ref text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_party uuid; v_agent uuid;
begin
  if p_action not in ('Signed in', 'Opened shipment', 'Opened HBL draft', 'Downloaded') then return; end if;
  if public._portal_rules_on(v_t) and public.portal_kind() = 'customer' then v_party := public.portal_party_id(); end if;
  v_agent := public.portal_me_agent(); /* 3840 */
  if v_party is null and v_agent is null then return; end if;
  -- the same thing opened again within 10 minutes is one entry; answers, payments and messages below are always written
  if exists (select 1 from public.portal_activity a where a.user_id = auth.uid() and a.tenant_id = v_t and a.action = p_action and a.ref is not distinct from left(nullif(btrim(p_ref), ''), 160) and a.at > now() - interval '10 minutes') then return; end if;
  if v_agent is not null then perform public._portal_note_agent(v_t, v_agent, auth.uid(), p_action, nullif(btrim(p_ref), ''));
  else perform public._portal_note(v_t, v_party, auth.uid(), p_action, nullif(btrim(p_ref), '')); end if;
end $$;
select pg_temp.swap(3840, 'public.tg_portal_activity()', 'if v_party is null or not', $b$if tg_table_name = 'portal_thread_messages' and public.portal_me_agent() is not null then /* 3840 */
    if new.from_portal then perform public._portal_note_agent(new.tenant_id, public.portal_me_agent(), auth.uid(), 'Sent a message', (select t.topic from public.portal_threads t where t.id = new.thread_id)); end if;
    return null;
  end if;
  if v_party is null or not$b$);

-- ---------- View as
create or replace function public._portal_view_as() returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare h text := current_setting('request.headers', true); v uuid; v_t uuid;
begin
  if h is null or position('x-sd-view-as' in h) = 0 then return null; end if;
  perform set_config('transaction_read_only', 'on', true);
  v := public.try_uuid(h::json ->> 'x-sd-view-as'); v_t := public.auth_tenant_id();
  if v is null or not exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id where m.user_id = auth.uid() and m.tenant_id = v_t and m.role = 'admin' and p.status = 'Active')
     or not exists (select 1 from public.portal_accounts a where a.id = v and a.tenant_id = v_t and case a.kind when 'customer' then public._portal_rules_on(v_t) when 'agent' then public._agent_portal_on(v_t) else false end) then /* 3840 */
    raise exception 'Only an Admin can view the portal as a customer or an agent.' using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
create or replace function public.portal_view_as_start(p_account uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare a public.portal_accounts%rowtype; v text;
begin
  select * into a from public.portal_accounts where id = p_account and tenant_id = public.auth_tenant_id();
  if not found or not public.is_admin() or not (case a.kind when 'customer' then public._portal_rules_on(a.tenant_id) when 'agent' then public._agent_portal_on(a.tenant_id) else false end) then /* 3840 */
    raise exception 'Only an Admin can view the portal as a customer or an agent.' using errcode = 'insufficient_privilege'; end if;
  select coalesce(nullif(p.name, ''), p.email) into v from public.profiles p where p.id = a.user_id;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data) values (a.tenant_id, 'portal_accounts', a.id, 'VIEW_AS', auth.uid(), jsonb_build_object('account_user', a.user_id));
  return v;
end $$;
select pg_temp.swap(3840, 'public.view_as_portal(uuid)', $a$if v_acc.kind = 'customer' and public._portal_rules_on(v_acc.tenant_id) and not$a$, $b$if (v_acc.kind = 'agent' or v_acc.kind = 'customer' and public._portal_rules_on(v_acc.tenant_id)) and not$b$);

-- ---------- logins: an active agreement and a port, 5 at most, by an Admin
alter table public.agents add column if not exists portal_login_max int check (portal_login_max between 1 and 50);
create or replace function public.tg_agent_login_max() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.portal_login_max is distinct from (case when tg_op = 'UPDATE' then old.portal_login_max end) and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an Admin can allow more logins.' using errcode = 'insufficient_privilege'; end if;
  return new;
end $$;
create trigger agent_login_max before insert or update of portal_login_max on public.agents for each row execute function public.tg_agent_login_max();

create or replace function public._agent_staff_can(p_user uuid, p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select public._agent_portal_on(p_tenant) and exists (select 1 from public.memberships m join public.profiles p on p.id = m.user_id where m.user_id = p_user and m.tenant_id = p_tenant and m.role = 'admin' and coalesce(p.status, 'Active') = 'Active') $$;
create or replace function public._agent_login_missing(p_agent uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select array_remove(array[case when public._kl_agent_agreement(p_agent) is null then 'an active agreement'
      -- a renewal whose file is not uploaded yet closes no login that is there; it only stops a new one
      when not exists (select 1 from public.kl_agency_agreements g where g.agent_id = p_agent and g.status in ('active', 'terminated') and jsonb_array_length(g.signed_files) > 0 and (now() at time zone 'Asia/Kolkata')::date between g.valid_from and coalesce(g.valid_to, 'infinity'::date)) then 'the signed agreement file' end, case when cardinality(public._kl_agent_ports(p_agent)) = 0 then 'a port' end], null) $$;
create or replace function public._agent_login_room(p_agent uuid) returns void language plpgsql stable security definer set search_path to 'public' as $$
declare a record; n int; m text[] := public._agent_login_missing(p_agent);
begin
  select x.tenant_id, coalesce(x.portal_login_max, 5) lim into a from public.agents x where x.id = p_agent;
  if cardinality(m) > 0 then raise exception 'No portal login yet. Missing: %.', array_to_string(m, ' and ') using errcode = 'restrict_violation'; end if;
  select count(*) into n from public.portal_accounts x where x.tenant_id = a.tenant_id and x.agent_id = p_agent and x.kind = 'agent' and not coalesce(x.is_test, false);
  if n >= a.lim then raise exception 'This agent already has % logins, which is the limit. Allow one more first.', n using errcode = 'restrict_violation'; end if;
end $$;
-- the same rules however a login is linked
create or replace function public.tg_portal_login_room() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.kind = 'customer' and not coalesce(new.is_test, false) and public._portal_rules_on(new.tenant_id)
     and (tg_op = 'INSERT' or coalesce(old.is_test, false) or old.kind is distinct from new.kind or old.party_id is distinct from new.party_id) then perform public._portal_login_room(new.party_id); end if;
  if new.kind = 'agent' and not coalesce(new.is_test, false) and public._agent_portal_on(new.tenant_id) /* 3840 */
     and (tg_op = 'INSERT' or coalesce(old.is_test, false) or old.kind is distinct from new.kind or old.agent_id is distinct from new.agent_id) then perform public._agent_login_room(new.agent_id); end if;
  return new;
end $$;
drop trigger portal_login_room on public.portal_accounts;
create trigger portal_login_room before insert or update of is_test, party_id, agent_id, kind on public.portal_accounts for each row execute function public.tg_portal_login_room();

create or replace function public._agent_role_ok(p_role text) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(p_role, '') in ('Admin', 'Operations', 'Accounts', 'Gate moves', 'Viewer') $$;
create or replace function public.agent_staff_login_precheck(p_agent uuid, p_email text, p_name text, p_role text) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_email text := lower(btrim(coalesce(p_email, ''))); v_uid uuid; v_role text;
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can add agent logins.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.tenants t where t.id = v_t and 'agent' = any (t.portal_kinds)) then raise exception 'This company has no agent portal.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_t) then raise exception 'Agent not found in this company.' using errcode = 'no_data_found'; end if;
  perform public._agent_login_room(p_agent);
  if length(btrim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the person''s name.' using errcode = 'check_violation'; end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then raise exception 'Check the email address.' using errcode = 'check_violation'; end if;
  if not public._agent_role_ok(p_role) then raise exception 'Pick a role.' using errcode = 'check_violation'; end if;
  select id into v_uid from auth.users where lower(email) = v_email;
  if v_uid is not null then
    select p.role into v_role from public.profiles p where p.id = v_uid;
    if coalesce(v_role, '') not in ('customer', 'agent', '') or exists (select 1 from public.memberships m where m.user_id = v_uid) then raise exception 'That email is a staff login. Use another email for the portal.' using errcode = 'restrict_violation'; end if;
    if exists (select 1 from public.portal_accounts x where x.user_id = v_uid and x.tenant_id = v_t) then raise exception 'That email already has a portal login at this company.' using errcode = 'unique_violation'; end if;
  end if;
  return jsonb_build_object('tenant_id', v_t, 'actor', auth.uid(), 'existing_user', v_uid is not null, 'user_id', v_uid, 'portal_url', (select c.portal_url from public.company_email_settings c where c.tenant_id = v_t));
end $$;
-- service role only, from the edge function portal-login-create
create or replace function public.agent_staff_login_finish(p_actor uuid, p_tenant uuid, p_user uuid, p_agent uuid, p_name text, p_email text, p_role text, p_new_user boolean) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_id uuid; v_email text := lower(btrim(p_email));
begin
  if not public._agent_staff_can(p_actor, p_tenant) then raise exception 'The caller cannot add agent logins here.' using errcode = 'insufficient_privilege'; end if;
  perform 1 from public.agents where id = p_agent and tenant_id = p_tenant for update; -- two at once cannot pass the limit
  if not found then raise exception 'Agent not found in this company.'; end if;
  perform public._agent_login_room(p_agent);
  if not public._agent_role_ok(p_role) then raise exception 'Pick a role.'; end if;
  if exists (select 1 from public.memberships m where m.user_id = p_user) then raise exception 'That email is a staff login.'; end if;
  if p_new_user then
    update public.profiles set name = left(btrim(p_name), 120), email = v_email, role = 'agent', status = 'Active', tenant_id = p_tenant where id = p_user;
  else
    update public.profiles set role = coalesce(role, 'agent'), status = case when status = 'Suspended' and role is null then 'Active' else status end where id = p_user and coalesce(role, 'agent') in ('customer', 'agent');
  end if;
  insert into public.portal_accounts (user_id, tenant_id, kind, agent_id, portal_role, created_by)
  values (p_user, p_tenant, 'agent', p_agent, p_role, (select coalesce(nullif(name, ''), 'Staff') from public.profiles where id = p_actor)) returning id into v_id;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data)
  values (p_tenant, 'portal_accounts', v_id, 'PORTAL_LOGIN_ADDED', p_actor, jsonb_build_object('agent_id', p_agent, 'email', v_email, 'portal_role', p_role, 'new_login', p_new_user));
  update public.portal_login_requests set made_at = now() where tenant_id = p_tenant and agent_id = p_agent and lower(email) = v_email and made_at is null;
  return v_id;
end $$;
create or replace function public.agent_staff_logins(p_agent uuid)
returns table(id uuid, user_id uuid, name text, email text, portal_role text, created_at timestamptz, created_by text, last_sign_in_at timestamptz, invite_status text, is_test boolean) language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then return; end if;
  return query select a.id, a.user_id, p.name, p.email, a.portal_role, a.created_at, a.created_by, u.last_sign_in_at, 'Skipped'::text /* we give the password, nothing is mailed */, coalesce(a.is_test, false)
    from public.portal_accounts a join public.profiles p on p.id = a.user_id left join auth.users u on u.id = a.user_id
   where a.tenant_id = v_t and a.agent_id = p_agent and a.kind = 'agent' order by a.created_at;
end $$;
-- the customer's shape (kyc is never asked of an agent), with the agreement, the ports and what is missing for a login
create or replace function public.agent_staff_overview(p_agent uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) or not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_t) then return null; end if;
  return jsonb_build_object('limit', (select coalesce(a.portal_login_max, 5) from public.agents a where a.id = p_agent), 'kyc', 'Not needed', 'kyc_missing', '[]'::jsonb,
    'agreement', (select g.ref from public.kl_agency_agreements g where g.id = public._kl_agent_agreement(p_agent)), 'ports', to_jsonb(public._kl_agent_ports(p_agent)), 'missing', to_jsonb(public._agent_login_missing(p_agent)),
    'must_change', coalesce((select jsonb_agg(a.id) from public.portal_accounts a where a.tenant_id = v_t and a.agent_id = p_agent and public._portal_must_change(a.user_id)), '[]'),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'email', r.email, 'role', r.portal_role, 'at', r.created_at, 'approved', r.status = 'Approved') order by r.created_at) from public.portal_login_requests r
       where r.tenant_id = v_t and r.agent_id = p_agent and (r.status = 'Pending' or (r.status = 'Approved' and r.made_at is null and r.created_at > now() - interval '60 days'
         and not exists (select 1 from public.portal_accounts a join public.profiles p on p.id = a.user_id where a.tenant_id = v_t and lower(p.email) = lower(r.email))))), '[]'),
    'activity', coalesce((select jsonb_agg(to_jsonb(x)) from (select coalesce(nullif(p.name, ''), p.email, 'Removed login') who, a.action, a.ref, a.at from public.portal_activity a left join public.profiles p on p.id = a.user_id
       where a.tenant_id = v_t and a.agent_id = p_agent order by a.at desc limit 200) x), '[]'));
end $$;
create or replace function public.agent_login_limit_raise(p_agent uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); n int;
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can allow more logins.' using errcode = 'insufficient_privilege'; end if;
  update public.agents set portal_login_max = coalesce(portal_login_max, 5) + 1 where id = p_agent and tenant_id = v_t returning portal_login_max into n;
  if n is null then raise exception 'Agent not found in this company.' using errcode = 'no_data_found'; end if;
  return n;
end $$;
create or replace function public.agent_staff_login_role(p_account uuid, p_role text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  if not public._agent_role_ok(p_role) then raise exception 'Pick a role.' using errcode = 'check_violation'; end if;
  update public.portal_accounts set portal_role = p_role where id = p_account and tenant_id = v_t and kind = 'agent';
  if not found then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data) values (v_t, 'portal_accounts', p_account, 'PORTAL_LOGIN_ROLE', auth.uid(), jsonb_build_object('portal_role', p_role));
end $$;
create or replace function public.agent_staff_login_remove(p_account uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r public.portal_accounts%rowtype;
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  delete from public.portal_accounts where id = p_account and tenant_id = v_t and kind = 'agent' returning * into r;
  if not found then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, new_data) values (v_t, 'portal_accounts', p_account, 'PORTAL_LOGIN_REMOVED', auth.uid(), jsonb_build_object('agent_id', r.agent_id, 'user_id', r.user_id));
end $$;
create or replace function public.agent_staff_login_reset_check(p_account uuid) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); u uuid;
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can do this.' using errcode = 'insufficient_privilege'; end if;
  select a.user_id into u from public.portal_accounts a where a.id = p_account and a.tenant_id = v_t and a.kind = 'agent' and not exists (select 1 from public.memberships m where m.user_id = a.user_id);
  if u is null then raise exception 'Login not found.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.portal_accounts a where a.user_id = u and a.tenant_id <> v_t) then raise exception 'This person also uses the portal of our other company. Ask them to use Forgot password.' using errcode = 'restrict_violation'; end if;
  return u;
end $$;
create or replace function public.agent_staff_logins_close(p_agent uuid) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); r record; n int := 0;
begin
  if v_t is null or not public._agent_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can close logins.' using errcode = 'insufficient_privilege'; end if;
  for r in select a.id from public.portal_accounts a where a.agent_id = p_agent and a.tenant_id = v_t and a.kind = 'agent' loop perform public.agent_staff_login_remove(r.id); n := n + 1; end loop;
  for r in select q.id from public.portal_login_requests q where q.agent_id = p_agent and q.tenant_id = v_t and q.status = 'Pending' loop perform public.decide_login_request(r.id, false, 'Portal closed for this agent'); end loop;
  update public.portal_login_requests set made_at = now() where agent_id = p_agent and tenant_id = v_t and status = 'Approved' and made_at is null;
  return n;
end $$;
-- a new password leaves history for an agent login too
select pg_temp.swap(3840, 'public.portal_temp_password_mark(uuid,uuid)', $a$jsonb_build_object('party_id', a.party_id, 'user_id', a.user_id, 'new_temporary_password', true) from public.portal_accounts a where a.user_id = p_user and a.kind = 'customer';$a$,
  $b$jsonb_build_object('party_id', a.party_id, 'user_id', a.user_id, 'new_temporary_password', true) || case when a.agent_id is null then '{}' else jsonb_build_object('agent_id', a.agent_id) end /* 3840 */ from public.portal_accounts a where a.user_id = p_user;
  insert into public.portal_activity (tenant_id, agent_id, user_id, action, ref)
  select a.tenant_id, a.agent_id, p_actor, 'Gave a new password', (select coalesce(nullif(p.name, ''), p.email) from public.profiles p where p.id = p_user) from public.portal_accounts a where a.user_id = p_user and a.kind = 'agent';$b$);
-- a colleague's login, asked for by the agent's own Admin: only our Admin decides
select pg_temp.swap(3840, 'public.decide_login_request(uuid,boolean,text)', 'if public._portal_rules_on(r.tenant_id) and r.agent_id is null and not public.is_admin()', 'if (case when r.agent_id is null then public._portal_rules_on(r.tenant_id) else public._agent_portal_on(r.tenant_id) end) /* 3840 */ and not public.is_admin()');
-- and the one who asked is told (the staff notice never reaches a portal login)
select pg_temp.swap(3840, 'public.decide_login_request(uuid,boolean,text)', '   where id = r.approval_id;', $b$   where id = r.approval_id;
  if r.agent_id is not null then perform public.portal_notify(r.tenant_id, r.requested_by, 'request_decided', 'Login for ' || r.name || case when p_approve then ' approved' else ' not approved' end,
    case when p_approve then 'We make the login and give the password.' else 'Reason: ' || btrim(p_reason) end, '/agent/profile'); end if;$b$);
-- every login in one list. kind and agent_id are new at the end; for an agent party_id is empty and customer is the agent's name
drop function public.portal_staff_all_logins();
create function public.portal_staff_all_logins() returns table(id uuid, party_id uuid, customer text, name text, email text, portal_role text, created_at timestamptz, last_sign_in_at timestamptz, unused boolean, kind text, agent_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_agents boolean;
begin
  if v_t is null or not public._portal_staff_can(auth.uid(), v_t) then raise exception 'Only an Admin can see portal logins.' using errcode = 'insufficient_privilege'; end if;
  v_agents := public._agent_staff_can(auth.uid(), v_t);
  return query select a.id, a.party_id, coalesce(nullif(p.display_name, ''), p.legal_name, g.name), pr.name, pr.email, a.portal_role, a.created_at, u.last_sign_in_at, coalesce(u.last_sign_in_at, a.created_at) < now() - interval '90 days', a.kind, a.agent_id
    from public.portal_accounts a left join public.parties p on p.id = a.party_id left join public.agents g on g.id = a.agent_id join public.profiles pr on pr.id = a.user_id left join auth.users u on u.id = a.user_id
   where a.tenant_id = v_t and (a.kind = 'customer' or v_agents and a.kind = 'agent') order by 9 desc, 3, 4;
end $$;

-- ---------- rule 9: the people who answer customers answer agents
select pg_temp.swap(3840, 'public.tg_portal_message_to_staff()', $a$case when th.portal_kind = 'agent' then null else 'cust.portal.view' end$a$, $b$case when th.portal_kind = 'agent' and not public._agent_portal_on(th.tenant_id) /* 3840 */ then null else 'cust.portal.view' end$b$);
-- Admins hear of every approval already; this tells the others of the three
create or replace function public.tg_agent_request_to_staff() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_agent uuid := public.portal_me_agent(); r record;
begin
  if new.status <> 'Pending' or v_agent is null or not public._agent_portal_on(new.tenant_id) then return null; end if;
  for r in select a user_id from public._portal_alert(new.tenant_id, 'cust.portal.view') a where not exists (select 1 from public.memberships m where m.user_id = a and m.tenant_id = new.tenant_id and m.role = 'admin') loop
    perform public.notify_user(new.tenant_id, r.user_id, 'approval_waiting', 'From the agent ' || (select g.name from public.agents g where g.id = v_agent), coalesce(new.summary, 'A request'), public._kl_approval_link(new.tenant_id, new.entity_type, new.id));
  end loop;
  return null;
end $$;
create trigger zz_agent_request_to_staff after insert on public.approvals for each row execute function public.tg_agent_request_to_staff();

do $g$ declare s text; begin
  foreach s in array array['agent_staff_login_precheck(uuid,text,text,text)', 'agent_staff_logins(uuid)', 'agent_staff_overview(uuid)', 'agent_login_limit_raise(uuid)', 'agent_staff_login_role(uuid,text)', 'agent_staff_login_remove(uuid)',
                           'agent_staff_login_reset_check(uuid)', 'agent_staff_logins_close(uuid)', 'portal_staff_all_logins()', 'kl_agent_access()'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated, service_role', s);
  end loop;
  foreach s in array array['_agent_portal_on(uuid)', '_kl_agent_agreement(uuid)', '_kl_agent_now()', '_kl_agent_until(uuid)', '_kl_agent_writer()', '_kl_agent_no()', '_kl_agent_rows(uuid)', '_kl_agent_mine()', '_kl_agent_end(uuid)', '_kl_agent_ports(uuid)', '_kl_agent_port_in(text,text[])', '_kl_agent_free(uuid)',
                           '_kl_agent_box_state(text)', '_kl_agent_move_name(text)', '_portal_note_agent(uuid,uuid,uuid,text,text)', 'tg_agent_login_max()', '_agent_staff_can(uuid,uuid)', '_agent_login_missing(uuid)', '_agent_login_room(uuid)',
                           '_agent_role_ok(text)', 'agent_staff_login_finish(uuid,uuid,uuid,uuid,text,text,text,boolean)', 'tg_agent_request_to_staff()'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', s);
  end loop;
end $g$;
grant execute on function public.agent_staff_login_finish(uuid, uuid, uuid, uuid, text, text, text, boolean) to service_role;
insert into public._functions_before (migration, signature, body) values (3840, '(done)', 'select 1');
notify pgrst, 'reload schema';
