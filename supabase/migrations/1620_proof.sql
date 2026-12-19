-- 1620 proof: run as ONE script with 1620_rks_customer_portal.sql pasted where marked; it ends by raising its result, so nothing is kept.
begin;
-- >>> 1620_rks_customer_portal.sql goes here <<<
create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
create temp table ids (k text primary key, v uuid) on commit drop;
grant all on pr, ids to authenticated;
grant usage on sequence pr_n_seq to authenticated;
-- Staff: Siddharth (Admin) in RKS
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id = '594349ec-eea9-40e1-82c9-3cf75ec36ac2';
do $$
declare v_party uuid := '3a50ed25-951d-4c85-b3e6-6458e7178552'; v_t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
        v_uid uuid := gen_random_uuid(); v_pre jsonb; v_acc uuid; v_inv uuid := '33e28ad5-20da-45c3-80e0-ea2e0beedabe'; v_n int;
begin
  -- the login the edge function makes: app metadata marks it as a staff-made portal login
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
  values (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'proof1620@example.invalid',
          '{"provider":"email","sd_portal_login":"true"}', '{"name":"Proof Person"}', now(), now(), now());
  insert into ids values ('uid', v_uid);
  insert into pr (check_name, ok, detail) values ('new login gets a profile (Suspended until finished)',
    exists (select 1 from public.profiles where id = v_uid and status = 'Suspended' and role is null), null);

  v_pre := public.portal_staff_login_precheck(v_party, 'Proof1620@example.invalid', 'Proof Person', 'Admin');
  insert into pr (check_name, ok, detail) values ('precheck as RKS Admin finds the existing sign-in', (v_pre->>'existing_user')::boolean and (v_pre->>'tenant_id')::uuid = v_t, v_pre::text);
  -- the edge function makes the user before finish, so finish runs with p_new_user = true for a login it just made
  v_acc := public.portal_staff_login_finish('594349ec-eea9-40e1-82c9-3cf75ec36ac2', v_t, v_uid, v_party, 'Proof Person', 'proof1620@example.invalid', 'Admin', true);
  insert into ids values ('acc', v_acc);
  insert into pr (check_name, ok, detail) values ('profile is now an Active customer of RKS',
    exists (select 1 from public.profiles where id = v_uid and status = 'Active' and role = 'customer' and tenant_id = v_t), null);
  insert into pr (check_name, ok, detail) values ('portal account linked to the party',
    exists (select 1 from public.portal_accounts where id = v_acc and party_id = v_party and tenant_id = v_t and kind = 'customer' and portal_role = 'Admin'), null);
  insert into pr (check_name, ok, detail) values ('invite mail queued, not sent',
    exists (select 1 from public.notification_outbox where event_type = 'portal_invite' and entity_id = v_acc::text and status = 'Queued' and sent_at is null and link = 'https://rks.shippingdesk.in'),
    (select subject from public.notification_outbox where entity_id = v_acc::text));
  select count(*) into v_n from public.portal_staff_logins(v_party);
  insert into pr (check_name, ok, detail) values ('party page lists the login', v_n = 1, v_n::text);
  begin
    perform public.portal_staff_login_precheck(v_party, 'proof1620@example.invalid', 'Proof Person', 'Admin');
    insert into pr (check_name, ok, detail) values ('second login for same email at RKS refused', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('second login for same email at RKS refused', sqlerrm like '%already has a portal login%', sqlerrm);
  end;
  begin
    perform public.portal_staff_login_precheck(v_party, (select email from public.profiles where id = '03fa248f-d9df-4be8-b43b-8e43d22c40e2'), 'Staff', 'Admin');
    insert into pr (check_name, ok, detail) values ('staff email refused', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('staff email refused', sqlerrm like '%staff login%', sqlerrm);
  end;
  perform public.portal_staff_login_role(v_acc, 'Accounts');
  insert into pr (check_name, ok, detail) values ('role change', exists (select 1 from public.portal_accounts where id = v_acc and portal_role = 'Accounts'), null);
  perform public.portal_staff_login_role(v_acc, 'Admin');

  -- a published tax invoice and a receipt for the statement
  update public.invoices set doc_kind = 'Tax Invoice', status = 'Sent', published_to_portal = true, invoice_date = current_date - 3 where id = v_inv;
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount)
  values (v_t, v_inv, current_date - 1, 5000, 'INR', 'Bank transfer', 'UTR-PROOF-1620', 200);
end $$;

-- Now the customer, on rks.shippingdesk.in
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'uid'), 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
set local role authenticated;
do $$
declare h jsonb; st jsonb; v_inv_seen boolean; v_n int; v_other int;
begin
  insert into pr (check_name, ok, detail) values ('login check on rks says customer', public.portal_login_check('rks') = 'customer', public.portal_login_check('rks'));
  insert into pr (check_name, ok, detail) values ('login check on kinetic refuses', public.portal_login_check('kinetic') is null, public.portal_login_check('kinetic'));
  h := public.rks_portal_home();
  insert into pr (check_name, ok, detail) values ('portal home answers for RKS', h->>'company_code' = 'rks', h::text);
  select exists (select 1 from public.rks_portal_invoices() where id = '33e28ad5-20da-45c3-80e0-ea2e0beedabe') into v_inv_seen;
  select count(*) into v_n from public.rks_portal_receipts();
  insert into pr (check_name, ok, detail) values ('receipts follow the invoices the portal shows', (v_inv_seen and v_n = 1) or (not v_inv_seen and v_n = 0), v_inv_seen::text || '/' || v_n);
  st := public.rks_portal_statement(current_date - 30, current_date);
  insert into pr (check_name, ok, detail) values ('statement: invoice, payment and TDS lines',
    (not v_inv_seen) or (jsonb_array_length(st->'rows') = 3
      and (select sum((e->>'debit')::numeric) from jsonb_array_elements(st->'rows') e) = 9924
      and (select sum((e->>'credit')::numeric) from jsonb_array_elements(st->'rows') e) = 5200), left(st::text, 400));
  insert into pr (check_name, ok, detail) values ('statement has no proforma, buy, rebate or vendor lines',
    not exists (select 1 from jsonb_array_elements(st->'rows') e where e->>'kind' not in ('Invoice', 'Debit note', 'Credit note', 'Payment received', 'TDS deducted', 'Advance received')), null);
  st := public.rks_portal_statement(current_date, current_date);
  insert into pr (check_name, ok, detail) values ('opening balance carries earlier lines', (not v_inv_seen) or (st->>'opening')::numeric = 4724, st->>'opening');
  select count(*) into v_n from public.rks_portal_detention();
  select count(*) into v_other from public.rks_portal_detention() d
   where not exists (select 1 from public.ff_shipments s where s.ref = d.ref and '3a50ed25-951d-4c85-b3e6-6458e7178552' in (s.booking_party_id::text, s.customer_id::text));
  insert into pr (check_name, ok, detail) values ('detention lists own boxes only', v_n > 0 and v_other = 0, v_n || ' rows, ' || v_other || ' other');
  begin
    perform public.portal_staff_login_precheck('3a50ed25-951d-4c85-b3e6-6458e7178552', 'x@example.invalid', 'X Y', 'Admin');
    insert into pr (check_name, ok, detail) values ('customer cannot add logins', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('customer cannot add logins', sqlerrm like 'Only an Admin%', sqlerrm);
  end;
  begin
    perform public.portal_staff_login_finish('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '1aca8f16-a17c-4a99-96a9-a67302d0a430', gen_random_uuid(), '3a50ed25-951d-4c85-b3e6-6458e7178552', 'X', 'x@example.invalid', 'Admin', true);
    insert into pr (check_name, ok, detail) values ('finish is service role only', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('finish is service role only', sqlerrm like 'permission denied%', sqlerrm);
  end;
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
select set_config('request.headers', '{}', true);
do $$ begin
  perform public.portal_staff_login_remove((select v from ids where k = 'acc'));
  insert into pr (check_name, ok, detail) values ('remove takes away the RKS access', not exists (select 1 from public.portal_accounts where id = (select v from ids where k = 'acc')), null);
end $$;
do $$ begin
  raise exception 'PROOF 1620: % of % ok || %', (select count(*) filter (where ok) from pr), (select count(*) from pr),
    (select string_agg(n || '. ' || case when ok then 'ok ' else 'FAIL ' end || check_name || coalesce(' [' || left(detail, 200) || ']', ''), ' || ' order by n) from pr);
end $$;
rollback;
