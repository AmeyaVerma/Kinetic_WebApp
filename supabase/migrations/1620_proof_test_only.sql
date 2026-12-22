-- 1620 proof, TEST rows only (DEV 36, 22 Dec). Same checks as 1620_proof.sql, but it never touches a real RKS row:
-- it makes its own TEST party, TEST tax invoice, TEST receipt and TEST login inside the transaction, and the last
-- statement raises the result, so everything (the 1620 functions included, when pasted in) is rolled back.
-- Staff are picked by the x-sd-company header (1390 auth_tenant_id), so no staff profile is changed either.
begin;
-- >>> 1620_rks_customer_portal.sql goes here (leave it out after 1620 is applied) <<<
create temp table pr (n serial, check_name text, ok boolean, detail text) on commit drop;
create temp table ids (k text primary key, v uuid) on commit drop;
grant all on pr, ids to authenticated;
grant usage on sequence pr_n_seq to authenticated;

-- TEST data (triggers paused only for these inserts: the KYC/GSTIN/approval guards are not what is being proved)
set local session_replication_role = replica;
do $$
declare v_t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_party uuid := gen_random_uuid(); v_inv uuid := gen_random_uuid();
begin
  insert into public.parties (id, tenant_id, code, legal_name, display_name, is_test)
  values (v_party, v_t, 'TEST1620', 'TEST Portal Party 1620', 'TEST Portal Party 1620', true);
  insert into public.invoices (id, tenant_id, type, series, party_id, doc_kind, status, published_to_portal, invoice_date, currency,
                               grand_total, total_inr, is_test, invoice_no)
  values (v_inv, v_t, 'AR', 'TEST', v_party, 'Tax Invoice', 'Sent', true, current_date - 3, 'INR', 9924, 9924, true, 'TEST-1620-INV');
  insert into public.invoice_receipts (tenant_id, invoice_id, received_on, amount, currency, mode, reference, tds_amount, is_test)
  values (v_t, v_inv, current_date - 1, 5000, 'INR', 'Bank transfer', 'TEST-UTR-1620', 200, true);
  insert into ids values ('party', v_party), ('inv', v_inv);
end $$;
set local session_replication_role = origin;

-- Staff: Siddharth (RKS Admin), company picked by header
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
do $$
declare v_party uuid := (select v from ids where k = 'party'); v_t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430';
        v_uid uuid := gen_random_uuid(); v_pre jsonb; v_acc uuid; v_n int; v_prof_before int; v_staff_before int;
begin
  insert into pr (check_name, ok, detail) values ('staff tenant from header is RKS', public.auth_tenant_id() = v_t, public.auth_tenant_id()::text);
  select count(*) into v_staff_before from public.profiles where coalesce(role, '') not in ('customer', 'agent');
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, email_confirmed_at)
  values (v_uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'test-proof1620@example.invalid',
          '{"provider":"email","sd_portal_login":"true"}', '{"name":"TEST Proof Person"}', now(), now(), now());
  insert into ids values ('uid', v_uid);
  insert into pr (check_name, ok, detail) values ('new login gets a profile (Suspended until finished)',
    exists (select 1 from public.profiles where id = v_uid and status = 'Suspended' and role is null), null);
  insert into pr (check_name, ok, detail) values ('staff count used by the 50 cap', true, v_staff_before::text);

  v_pre := public.portal_staff_login_precheck(v_party, 'Test-Proof1620@example.invalid', 'TEST Proof Person', 'Admin');
  insert into pr (check_name, ok, detail) values ('precheck as RKS Admin finds the existing sign-in', (v_pre->>'existing_user')::boolean and (v_pre->>'tenant_id')::uuid = v_t, v_pre::text);
  v_acc := public.portal_staff_login_finish('594349ec-eea9-40e1-82c9-3cf75ec36ac2', v_t, v_uid, v_party, 'TEST Proof Person', 'test-proof1620@example.invalid', 'Admin', true);
  update public.portal_accounts set is_test = true where id = v_acc;
  insert into ids values ('acc', v_acc);
  insert into pr (check_name, ok, detail) values ('profile is now an Active customer of RKS',
    exists (select 1 from public.profiles where id = v_uid and status = 'Active' and role = 'customer' and tenant_id = v_t), null);
  insert into pr (check_name, ok, detail) values ('portal account linked to the party',
    exists (select 1 from public.portal_accounts where id = v_acc and party_id = v_party and tenant_id = v_t and kind = 'customer' and portal_role = 'Admin'), null);
  insert into pr (check_name, ok, detail) values ('invite mail queued or skipped, never sent',
    exists (select 1 from public.notification_outbox where event_type = 'portal_invite' and entity_id = v_acc::text and status in ('Queued', 'Skipped') and sent_at is null),
    (select status || ' | ' || coalesce(link, '-') || ' | ' || subject from public.notification_outbox where entity_id = v_acc::text));
  select count(*) into v_n from public.portal_staff_logins(v_party);
  insert into pr (check_name, ok, detail) values ('party page lists the login', v_n = 1, v_n::text);
  begin
    perform public.portal_staff_login_precheck(v_party, 'test-proof1620@example.invalid', 'TEST Proof Person', 'Admin');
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
end $$;

-- Now the TEST customer, on rks.shippingdesk.in
select set_config('request.jwt.claims', json_build_object('sub', (select v from ids where k = 'uid'), 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
set local role authenticated;
do $$
declare st jsonb; v_inv_seen boolean; v_n int; v_other int;
begin
  insert into pr (check_name, ok, detail) values ('login check on rks says customer', public.portal_login_check('rks') = 'customer', public.portal_login_check('rks'));
  insert into pr (check_name, ok, detail) values ('login check on kinetic refuses', public.portal_login_check('kinetic') is null, public.portal_login_check('kinetic'));
  select exists (select 1 from public.rks_portal_invoices() where id = (select v from ids where k = 'inv')) into v_inv_seen;
  insert into pr (check_name, ok, detail) values ('TEST invoice visible to the TEST login', v_inv_seen, null);
  st := public.rks_portal_statement(current_date - 30, current_date);
  insert into pr (check_name, ok, detail) values ('statement: invoice, payment and TDS lines',
    jsonb_array_length(st->'rows') = 3
      and (select sum((e->>'debit')::numeric) from jsonb_array_elements(st->'rows') e) = 9924
      and (select sum((e->>'credit')::numeric) from jsonb_array_elements(st->'rows') e) = 5200, left(st::text, 400));
  insert into pr (check_name, ok, detail) values ('statement has no proforma, buy, rebate or vendor lines',
    not exists (select 1 from jsonb_array_elements(st->'rows') e where e->>'kind' not in ('Invoice', 'Debit note', 'Credit note', 'Payment received', 'TDS deducted', 'Advance received')), null);
  insert into pr (check_name, ok, detail) values ('statement letterhead has no bank details', not (st->'company_block' ? 'bank') and not (st::text ilike '%ifsc%'), null);
  st := public.rks_portal_statement(current_date, current_date);
  insert into pr (check_name, ok, detail) values ('opening balance carries earlier lines', (st->>'opening')::numeric = 4724, st->>'opening');
  select count(*) into v_n from public.rks_portal_detention();
  select count(*) into v_other from public.rks_portal_detention() d
   where not exists (select 1 from public.ff_shipments s where s.ref = d.ref and (select v from ids where k = 'party')::text in (s.booking_party_id::text, s.customer_id::text));
  insert into pr (check_name, ok, detail) values ('detention runs and shows no one else''s boxes (TEST party has none)', v_other = 0, v_n || ' rows, ' || v_other || ' other');
  begin
    perform public.portal_staff_login_precheck((select v from ids where k = 'party'), 'x@example.invalid', 'X Y', 'Admin');
    insert into pr (check_name, ok, detail) values ('customer cannot add logins', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('customer cannot add logins', sqlerrm like 'Only an Admin%', sqlerrm);
  end;
  begin
    perform public.portal_staff_login_finish('594349ec-eea9-40e1-82c9-3cf75ec36ac2', '1aca8f16-a17c-4a99-96a9-a67302d0a430', gen_random_uuid(), (select v from ids where k = 'party'), 'X', 'x@example.invalid', 'Admin', true);
    insert into pr (check_name, ok, detail) values ('finish is service role only', false, null);
  exception when others then insert into pr (check_name, ok, detail) values ('finish is service role only', sqlerrm like 'permission denied%', sqlerrm);
  end;
end $$;
-- The same TEST login on kinetic.shippingdesk.in sees nothing
select set_config('request.headers', '{"x-sd-company":"kinetic"}', true);
do $$ begin
  insert into pr (check_name, ok, detail) values ('on kinetic header: no party, no statement, no detention',
    public.rks_portal_party() is null and public.rks_portal_statement(null, null) is null and not exists (select 1 from public.rks_portal_detention()), null);
end $$;
reset role;
select set_config('request.jwt.claims', json_build_object('sub', '594349ec-eea9-40e1-82c9-3cf75ec36ac2', 'role', 'authenticated')::text, true);
select set_config('request.headers', '{"x-sd-company":"rks"}', true);
do $$ begin
  perform public.portal_staff_login_remove((select v from ids where k = 'acc'));
  insert into pr (check_name, ok, detail) values ('remove takes away the RKS access', not exists (select 1 from public.portal_accounts where id = (select v from ids where k = 'acc')), null);
end $$;
do $$ begin
  raise exception 'PROOF 1620: % of % ok || %', (select count(*) filter (where ok) from pr), (select count(*) from pr),
    (select string_agg(n || '. ' || case when ok then 'ok ' else 'FAIL ' end || check_name || coalesce(' [' || left(detail, 200) || ']', ''), ' || ' order by n) from pr);
end $$;
rollback;
