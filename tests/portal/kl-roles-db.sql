-- A3 (SQL 3624): one login per portal role at Kinetic, customer and agent, with and without the switch. On a local copy; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/portal/kl-roles-db.sql
\set QUIET 1
begin;
create function pg_temp.be(u uuid, t uuid) returns void language plpgsql as $$ begin
  perform set_config('role', 'postgres', true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('role', 'authenticated', true); perform public.auth_tenant_id(); end $$;
create function pg_temp.err(q text) returns text language plpgsql as $$ begin execute q; return null; exception when others then return sqlerrm; end $$;
do $$ declare
  kin uuid := (select id from tenants where company_kind = 'kinetic'); u uuid; ag uuid; pt uuid; bk uuid; iv uuid; st uuid; r text; k text; sw boolean; n int; d uuid; docs text[]; ok boolean; bl uuid;
begin
  select m.user_id into strict u from memberships m join profiles p on p.id = m.user_id where m.tenant_id = kin and p.status = 'Suspended' and m.role = 'staff' and p.name ~* '\mtest\M' order by 1 limit 1;
  select b.id, try_uuid(b.booking_party_id) into strict bk, pt from bookings b where b.tenant_id = kin and b.module = 'nvocc' and b.direction = 'Export' and not coalesce(b.voided, false) and not coalesce(b.is_test, false) and try_uuid(b.booking_party_id) is not null order by b.booking_ref limit 1;
  select id into strict ag from agents where tenant_id = kin order by id limit 1;
  set local session_replication_role = replica;
  delete from bls where booking_id = bk; delete from booking_documents where booking_id = bk;
  update profiles set status = 'Active', active_tenant_id = kin, role = 'customer' where id = u; update memberships set role = 'customer' where user_id = u and tenant_id = kin; delete from memberships where user_id = u and tenant_id <> kin;
  delete from portal_accounts where user_id = u; insert into portal_accounts (user_id, tenant_id, kind, party_id, portal_role) values (u, kin, 'customer', pt, 'Viewer');
  iv := gen_random_uuid(); insert into invoices (id, tenant_id, booking_id, party_id, type, doc_kind, invoice_no, series, invoice_date, total_inr, grand_total, currency, status, locked_at, published_to_portal) values (iv, kin, bk, pt, 'AR', 'Proforma', 'TEST-PORTAL-1', 'TEST', current_date, 100, 100, 'INR', 'Sent', now(), true);
  st := gen_random_uuid(); insert into kl_settlements (id, tenant_id, agent_id, ref, month, currency, status, sent_at) values (st, kin, ag, 'TEST-SOA-1', date_trunc('month', current_date)::date, 'USD', 'sent', now());
  insert into kl_settlement_lines (tenant_id, settlement_id, side, kind, what, agent_collected, kinetic_due, agent_due, agent_says) values (kin, st, 'Import', 'freight_collect', 'test', 1, 2, 3, 'pending');
  foreach k in array array['BL draft', 'HBL', 'CAN', 'DO', 'Master BL', 'Line MBL release copy', 'BL surrender copy', 'OBL scan', 'line_do', 'Slot bill', 'CRO', 'MANIFEST', 'Weird thing', 'Arrival-notice'] loop insert into booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_at) values (kin, bk, k, 'uploaded', 'x/' || k, now()); end loop;
  bl := gen_random_uuid(); insert into bls (id, tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number) values (bl, kin, bk, 'House', 'Original', 'Issued', 'Approved', 'TEST-HBL-1');
  set local session_replication_role = origin;

  foreach sw in array array[false, true] loop
    update kl_settings set value = to_jsonb(sw) where tenant_id = kin and key = 'portal_money_roles';
    foreach r in array array['Admin', 'Accounts', 'Operations', 'Booker', 'Viewer'] loop
      ok := not sw or r in ('Admin', 'Accounts');
      update portal_accounts set kind = 'customer', party_id = pt, agent_id = null, portal_role = r where user_id = u;
      perform pg_temp.be(u, kin);
      select count(*) into n from kl_customer_invoices(null) where invoice_id = iv; if (n = 1) <> ok then raise exception 'customer % (switch %): invoices %', r, sw, n; end if;
      select count(*) into n from portal_my_invoices() where id = iv; if (n = 1) <> (r in ('Admin', 'Accounts')) then raise exception 'customer % : portal_my_invoices %', r, n; end if;
      select count(*) into n from portal_invoice_file(iv); if (n = 1) <> (r in ('Admin', 'Accounts')) then raise exception 'customer % : invoice file %', r, n; end if;
      select count(*) into n from account_statement(pt); if (n > 0) <> ok then raise exception 'customer % : statement %', r, n; end if;
      if not exists (select 1 from kl_customer_my_bookings() where booking_id = bk) then raise exception 'customer % lost its booking', r; end if;
      if (select count(*) from invoices) + (select count(*) from kl_settlements) + (select count(*) from booking_documents) > 0 then raise exception 'direct reads are open'; end if;
      select array_agg(doc_type order by doc_type) into docs from portal_my_documents() where booking_id = bk;
      if sw and docs <> array['Arrival-notice', 'BL draft', 'CAN'] then raise exception 'papers with an unreleased Original: %', docs; end if;
      if not sw and not 'Weird thing' = any (docs) then raise exception 'the old answer changed: %', docs; end if;
      perform set_config('role', 'postgres', true); update portal_accounts set kind = 'agent', party_id = null, agent_id = ag where user_id = u; perform pg_temp.be(u, kin);
      select count(*) into n from kl_agent_statements() where id = st; if (n = 1) <> ok then raise exception 'agent % (switch %): statements %', r, sw, n; end if;
      if (pg_temp.err(format('select * from public.kl_agent_statement_lines(%L)', st)) is null) <> ok then raise exception 'agent %: statement lines', r; end if;
      if not ok and pg_temp.err(format('select public.kl_agent_confirm_statement(%L)', st)) is null then raise exception 'agent %: confirmed a statement', r; end if;
      perform set_config('role', 'postgres', true);
    end loop;
  end loop;
  raise notice 'ok money by role, customer and agent, switch off and on';

  -- papers: a released House BL and an issued DO show, the rest never; a file cannot be opened either
  update portal_accounts set kind = 'customer', party_id = pt, agent_id = null, portal_role = 'Viewer' where user_id = u;
  select id into d from booking_documents where booking_id = bk and doc_type = 'HBL';
  perform pg_temp.be(u, kin); if (select count(*) from portal_booking_document_file(d)) <> 0 then raise exception 'an unreleased Original opens'; end if; perform set_config('role', 'postgres', true);
  set local session_replication_role = replica; update bls set status = 'Released' where id = bl; insert into kl_delivery_orders (tenant_id, booking_id, do_no, deliver_to, valid_till) values (kin, bk, 'TEST-DO-1', 'x', current_date); set local session_replication_role = origin;
  perform pg_temp.be(u, kin); select array_agg(doc_type order by doc_type) into docs from portal_my_documents() where booking_id = bk;
  if docs <> array['Arrival-notice', 'BL draft', 'CAN', 'DO', 'HBL'] or (select count(*) from portal_booking_document_file(d)) <> 1 then raise exception 'papers after release: %', docs; end if;
  perform set_config('role', 'postgres', true);
  for d in select id from booking_documents where booking_id = bk and doc_type in ('Master BL', 'Line MBL release copy', 'line_do', 'Slot bill', 'Weird thing', 'CRO') loop
    perform pg_temp.be(u, kin); if (select count(*) from portal_booking_document_file(d)) <> 0 then raise exception 'an internal paper opens'; end if; perform set_config('role', 'postgres', true); end loop;
  -- a second House BL that is not released closes both
  set local session_replication_role = replica; insert into bls (tenant_id, booking_id, role, bl_type, status, lifecycle, bl_number) values (kin, bk, 'House', 'Original', 'Issued', 'Approved', 'TEST-HBL-2'); set local session_replication_role = origin;
  if _kl_portal_doc_ok(bk, 'HBL') then raise exception 'one of two House BLs is still held'; end if;
  raise notice 'ok papers';
end $$;
rollback;
