-- A7 (SQL 3631, 3632): phone alerts per company, and the public answer for the down alert. On a local copy; nothing is sent or kept (push_run, which sends, is never called).
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/phone-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); update public.profiles set active_tenant_id = t where id = u; perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
create function pg_temp.root() returns void language plpgsql as $$ begin perform set_config('role', 'postgres', true); perform set_config('request.jwt.claims', '', true); end $$;
do $$ declare
  k uuid := (select id from tenants where company_kind = 'kinetic'); r uuid := (select id from tenants where company_kind = 'rks'); f uuid := (select id from tenants where company_kind = 'fedrex');
  sid uuid := '594349ec-eea9-40e1-82c9-3cf75ec36ac2'; see uuid := '75e73303-a118-4169-a636-e74549d5e03e'; ame uuid := '03fa248f-d9df-4be8-b43b-8e43d22c40e2'; chi uuid := '0137b53c-1264-43df-82ca-938a564fc977'; ff_was text; b uuid; c uuid; a uuid; n int; j jsonb;
begin
  delete from push_queue; delete from push_subscriptions; -- the copy's, inside this transaction only
  ff_was := coalesce(_phone_switch(f)::text, 'none');
  -- each company its own value: on at Kinetic and at RKS, off again at Kinetic
  perform pg_temp.be(sid, r); perform set_phone_notifications(true, false, true); perform pg_temp.be(sid, k); perform set_phone_notifications(true, false, true);
  if (select count(*) from security_settings where key like 'phone\_notifications:%') <> 1 then raise exception 'a company reads the switch of another'; end if;
  if pg_temp.err(format('insert into security_settings (key, value) values (%L, ''{"on":true}'')', 'phone_notifications:' || f)) is null then raise exception 'Kinetic wrote the switch of Fedrex'; end if;
  perform pg_temp.be(chi, k); if pg_temp.err('select set_phone_notifications(false, true, true)') is null then raise exception 'staff changed the switch'; end if;
  perform pg_temp.be(sid, k); perform set_phone_notifications(false, false, true); perform pg_temp.root();
  if not (_phone_switch(r) ->> 'on')::boolean or (_phone_switch(k) ->> 'on')::boolean then raise exception 'off at Kinetic moved RKS'; end if;
  if coalesce(_phone_switch(f)::text, 'none') <> ff_was then raise exception 'Fedrex moved'; end if;
  -- phones: Siddharth registered at Kinetic, Seema at RKS, Ameya at Kinetic, Chitra (staff) at Kinetic
  insert into push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, baselined_at) values (k, sid, 'https://t/1', 'x', 'x', now()), (r, see, 'https://t/2', 'x', 'x', now()), (k, ame, 'https://t/3', 'x', 'x', now()), (k, chi, 'https://t/4', 'x', 'x', now());
  select id into b from bookings where tenant_id = k and module = 'nvocc' and direction = 'Import' limit 1; select container_id into c from booking_containers where booking_id = b limit 1;
  insert into approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, status, requested_by, requested_by_user, requested_at, payload) values (k, 'bl_draft_to_real', gen_random_uuid()::text, b, 'TEST0', 'Sample Customer', 'Pending', 'Chitra', chi, now() - interval '1 day', '{"stamp":"old"}');
  perform push_scan(); if exists (select 1 from push_queue where tenant_id = k) then raise exception 'sent while switched off'; end if;
  perform pg_temp.be(sid, k); perform set_phone_notifications(true, false, true); perform pg_temp.root();
  update security_settings set value = value || jsonb_build_object('since', now() - interval '1 minute') where key = 'phone_notifications:' || k; -- one transaction has one time
  perform push_scan(); if exists (select 1 from push_queue where tenant_id = k and status = 'Queued') then raise exception 'an old one was sent when it was switched on'; end if;
  -- a BL sent for approval: one line for each Admin with a phone, none for staff; a second look adds none; asked again with new content rings again
  insert into approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, status, requested_by, requested_by_user, payload) values (k, 'bl_draft_to_real', gen_random_uuid()::text, b, 'TEST1', 'Sample Customer', 'Pending', 'Chitra', chi, '{"stamp":"a"}') returning id into a;
  perform push_scan(); perform push_scan();
  select count(*) into n from push_queue where tenant_id = k and kind = 'kl_bl_draft_to_real'; if n <> 3 then raise exception 'BL: % lines, not 3', n; end if;
  if exists (select 1 from push_queue where user_id = chi) then raise exception 'staff got one'; end if;
  if exists (select 1 from push_queue where title || body ~* 'sample customer|₹|USD') then raise exception 'a name or an amount in the text'; end if;
  update approvals set payload = '{"stamp":"b"}' where id = a; perform push_scan(); select count(*) into n from push_queue where kind = 'kl_bl_draft_to_real'; if n <> 6 then raise exception 'asked again: %', n; end if;
  -- a release asked by an Admin does not ring that Admin
  perform set_config('request.jwt.claims', json_build_object('sub', ame, 'role', 'authenticated')::text, true);
  insert into approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, status, requested_by, requested_by_user, payload) values (k, 'do_release', b::text, b, 'TEST1', 's', 'Pending', 'Ameya', ame, '{}'); perform pg_temp.root();
  insert into kl_customs_holds (tenant_id, booking_id, container_id, held_from, status, created_by) values (k, b, c, current_date, 'waiting', chi); perform push_scan();
  if (select count(*) from push_queue where kind = 'kl_do_release') <> 2 or exists (select 1 from push_queue where kind = 'kl_do_release' and user_id = ame) then raise exception 'release'; end if;
  select count(*) into n from push_queue where kind = 'kl_customs_hold'; if n <> (select count(*) from container_notice_people p join memberships m on m.user_id = p.user_id and m.tenant_id = p.tenant_id and m.role = 'admin' where p.tenant_id = k and not p.only_late and p.user_id in (sid, see, ame)) then raise exception 'customs: %', n; end if;
  -- a proforma of Kinetic reaches an approver whose phone was registered at RKS, once
  insert into notifications (tenant_id, user_id, type, title, link) values (k, see, 'invoice_approval', 'Proforma TEST is waiting', '/invoice-approvals'); perform push_scan(); perform push_scan();
  if (select count(*) from push_queue where tenant_id = k and user_id = see and kind = 'invoice_approval') <> 1 then raise exception 'proforma'; end if;
  -- the answer for the down alert: without a login, ok and time only
  perform set_config('role', 'anon', true); j := erp_alive(); perform pg_temp.root();
  if (select string_agg(x, ',' order by x) from jsonb_object_keys(j) x where x <> 'failing' or (j ->> 'ok')::boolean) <> 'ok,time' then raise exception 'erp_alive says more: %', j; end if;
  insert into cron.job_run_details (jobid, runid, status, start_time, end_time) values (1, 2000000000, 'succeeded', now(), now()); if not (erp_alive() ->> 'ok')::boolean then raise exception 'jobs ran and it says not ok'; end if;
  update cron.job_run_details set start_time = now() - interval '2 hours' where start_time > now() - interval '2 hours'; if (erp_alive() ->> 'ok')::boolean then raise exception 'jobs stand still and it says ok'; end if;
  raise notice 'ok phone alerts, erp_alive';
end $$;
rollback;
