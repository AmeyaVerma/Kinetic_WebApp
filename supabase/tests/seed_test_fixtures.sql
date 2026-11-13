-- Fixtures that make the portal isolation test mean something: a TEST agent in
-- the agents master linked to the agent test login, a booking for that agent,
-- and one published invoice, one upload and one message for each of the two TEST
-- customers. NOT a migration. Run after seed_test_users.sql. Idempotent; it
-- never touches passwords. Everything is named TEST-ROLE-*.

do $$
declare
  k uuid := (select id from public.tenants where name ilike '%kinetic%' order by created_at limit 1);
  ua uuid := (select id from auth.users where lower(email) = 'test-customer-a@kinetic-test.example');
  ub uuid := (select id from auth.users where lower(email) = 'test-customer-b@kinetic-test.example');
  ug uuid := (select id from auth.users where lower(email) = 'test-agent@kinetic-test.example');
  pa uuid := (select id from public.parties where tenant_id = k and code = 'TESTCUSTA');
  pb uuid := (select id from public.parties where tenant_id = k and code = 'TESTCUSTB');
  ba uuid := (select id from public.bookings where booking_ref = 'TEST-ROLE-A');
  bb uuid := (select id from public.bookings where booking_ref = 'TEST-ROLE-B');
  bg uuid; agent_x uuid; tpl record;
begin
  -- agent
  select id into agent_x from public.agents where tenant_id = k and name = 'TEST Agent';
  if agent_x is null then
    insert into public.agents (tenant_id, name) values (k, 'TEST Agent') returning id into agent_x;
  end if;
  delete from public.portal_accounts where user_id = ug;
  insert into public.portal_accounts (user_id, tenant_id, kind, agent_id) values (ug, k, 'agent', agent_x);

  select id into bg from public.bookings where booking_ref = 'TEST-ROLE-AGENT';
  if bg is null then
    insert into public.bookings (tenant_id, booking_ref, direction, pod_agent_id) values (k, 'TEST-ROLE-AGENT', 'Import', agent_x) returning id into bg;
  end if;

  -- one published invoice per customer, shaped like an existing invoice
  select series, type into tpl from public.invoices where tenant_id = k limit 1;
  insert into public.invoices (tenant_id, series, type, party_id, booking_id, invoice_no, published_to_portal)
    select k, tpl.series, tpl.type, pa, ba, 'TEST-ROLE-INV-A', true
     where not exists (select 1 from public.invoices where invoice_no = 'TEST-ROLE-INV-A');
  insert into public.invoices (tenant_id, series, type, party_id, booking_id, invoice_no, published_to_portal)
    select k, tpl.series, tpl.type, pb, bb, 'TEST-ROLE-INV-B', true
     where not exists (select 1 from public.invoices where invoice_no = 'TEST-ROLE-INV-B');

  -- uploads and messages
  insert into public.customer_uploads (tenant_id, booking_id, uploader_user, doc_type, file_path, file_name)
    select k, ba, ua, 'other', 'test-role/a.pdf', 'TEST-ROLE-a.pdf' where not exists (select 1 from public.customer_uploads where file_name = 'TEST-ROLE-a.pdf');
  insert into public.customer_uploads (tenant_id, booking_id, uploader_user, doc_type, file_path, file_name)
    select k, bb, ub, 'other', 'test-role/b.pdf', 'TEST-ROLE-b.pdf' where not exists (select 1 from public.customer_uploads where file_name = 'TEST-ROLE-b.pdf');
  insert into public.booking_messages (tenant_id, booking_id, author_user, body, from_portal)
    select k, ba, ua, 'TEST-ROLE message from A', true where not exists (select 1 from public.booking_messages where body = 'TEST-ROLE message from A');
  insert into public.booking_messages (tenant_id, booking_id, author_user, body, from_portal)
    select k, bb, ub, 'TEST-ROLE message from B', true where not exists (select 1 from public.booking_messages where body = 'TEST-ROLE message from B');
end $$;
