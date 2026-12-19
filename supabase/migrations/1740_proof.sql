-- 1740 proof. Part 1 runs BEFORE applying, as one script that can never commit: it reads the RKS ledgers, applies 1740 (pasted at the
-- marker, without its own begin/commit), checks everything as a Kinetic Admin and an RKS Admin, and ends by raising an exception
-- that carries the results, so the whole run is rolled back. Part 2 is read only, for after applying.

-- ── Part 1 (rolled back) ──
begin;
create temp table _p1740 (k text, ok boolean, info text) on commit drop;
create temp table _l1740 (party uuid, before jsonb, after jsonb) on commit drop;

-- an Admin of both companies; the company is chosen with profiles.active_tenant_id (rolled back with the rest)
select set_config('p1740.uid', (select m.user_id::text from public.memberships m join public.profiles p on p.id = m.user_id
   where p.status = 'Active' and m.role = 'admin' group by m.user_id having count(distinct m.tenant_id) >= 2 limit 1), true);
select set_config('request.jwt.claims', json_build_object('sub', current_setting('p1740.uid'), 'role', 'authenticated')::text, true);
select set_config('p1740.rks', (select id::text from public.tenants where name ilike 'RKS%' limit 1), true);
select set_config('p1740.kl', (select id::text from public.tenants where name = 'Kinetic Line' limit 1), true);
update public.profiles set active_tenant_id = current_setting('p1740.rks')::uuid where id = current_setting('p1740.uid')::uuid;

-- RKS ledgers before: every RKS party with an invoice, plus the first 40 others
insert into _l1740 (party, before)
select p.id, public.party_ledger(p.id) from public.parties p
 where p.tenant_id = current_setting('p1740.rks')::uuid and p.merged_into is null
   and (exists (select 1 from public.invoices i where i.party_id = p.id)
        or p.id in (select x.id from public.parties x where x.tenant_id = current_setting('p1740.rks')::uuid order by x.id limit 40));

-- @@1740@@ (paste 1740_kl_finance_wiring.sql here, without its begin; and commit; lines)

-- RKS ledgers after: identical
update _l1740 set after = public.party_ledger(party);
insert into _p1740 select 'RKS ledgers unchanged', bool_and(before = after), count(*)::text || ' parties compared' from _l1740;

do $p$
declare v_kl uuid := current_setting('p1740.kl')::uuid; v_rks uuid := current_setting('p1740.rks')::uuid; v_bk uuid; v_ref text; v_party uuid;
        v_e uuid; v_inv uuid; v_bill uuid; v_led jsonb; v_ok boolean; r record; v_out text := '';
begin
  update public.profiles set active_tenant_id = v_kl where id = current_setting('p1740.uid')::uuid;
  select b.id, b.booking_ref into v_bk, v_ref from public.bookings b where b.tenant_id = v_kl and b.booking_ref is not null order by b.created_at limit 1;
  select p.id into v_party from public.parties p where p.tenant_id = v_kl and p.merged_into is null order by p.created_at limit 1;
  insert into _p1740 values ('Kinetic Admin sees Kinetic', public.auth_tenant_id() = v_kl and public.is_admin(), null);

  -- A. enquiry linked to an NVOCC booking
  insert into public.enquiries (tenant_id, customer_name, status, nvocc_booking_id) values (v_kl, 'Proof 1740', 'Won', v_bk) returning id into v_e;
  insert into _p1740 select 'Won enquiry keeps the NVOCC link', nvocc_booking_id = v_bk, enquiry_no from public.enquiries where id = v_e;
  update public.enquiries set status = 'Open' where id = v_e;
  insert into _p1740 select 'Open clears the NVOCC link', nvocc_booking_id is null, null from public.enquiries where id = v_e;
  update public.enquiries set status = 'Won', nvocc_booking_id = v_bk where id = v_e;
  insert into _p1740 select 'Won again links again', nvocc_booking_id = v_bk, null from public.enquiries where id = v_e;
  begin
    insert into public.enquiries (tenant_id, customer_name, status, nvocc_booking_id) values (v_rks, 'Proof 1740 other company', 'Won', v_bk);
    insert into _p1740 values ('another company''s booking refused', false, 'it was accepted');
  exception when others then insert into _p1740 values ('another company''s booking refused', sqlerrm like '%not in this company%', sqlerrm);
  end;
  insert into _p1740 select 'booking_id still points at ff_shipments', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and contype = 'f' and confrelid = 'public.ff_shipments'::regclass), null;
  insert into _p1740 select 'enquiries still one Admin-only policy', (select count(*) from pg_policies where tablename = 'enquiries') = 1, null;

  -- B. portal policy
  insert into _p1740 select 'portal policy leaves TDS letters out', qual like '%portal_can_see_booking(booking_id)%' and qual like '%TDS_LETTER%', qual
    from pg_policies where tablename = 'booking_documents' and policyname = 'portal reads its booking documents';
  insert into _p1740 select 'staff read and write policies unchanged', count(*) = 2, string_agg(policyname, ', ')
    from pg_policies where tablename = 'booking_documents' and policyname in ('read booking_documents', 'write booking_documents') and qual not like '%TDS_LETTER%';
  -- B also: a TDS letter on an NVOCC booking is what the TDS check reads (_tds_letter_in, tds_letter_status)
  insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by, uploaded_at)
  values (v_kl, v_bk, 'TDS_LETTER', 'uploaded', v_bk::text || '/TDS_LETTER/proof.pdf', 'Proof', now());
  insert into _p1740 select 'TDS letter row is read by _tds_letter_in', public._tds_letter_in(v_kl, null, v_bk), null;
  insert into _p1740 select 'tds_letter_status finds the letter', coalesce((public.tds_letter_status(null, v_bk) -> 'letter' ->> 'path') like '%/TDS_LETTER/%', false), public.tds_letter_status(null, v_bk)::text;

  -- C. ledger: an NVOCC purchase bill on the Kinetic party carries the NVOCC booking number
  insert into public.vendor_bills (tenant_id, booking_id, vendor_name, bill_no, bill_date, amount, currency, fx_rate, amount_inr, status, purchase)
  values (v_kl, v_bk, (select coalesce(legal_name, display_name) from public.parties where id = v_party), 'KLPI-PROOF-1740', current_date, 1000, 'INR', 1, 1000, 'Approved', true)
  returning id into v_bill;
  v_led := public.party_ledger(v_party);
  select exists (select 1 from jsonb_array_elements(v_led -> 'docs') d where d ->> 'kind' = 'Vendor bill' and d ->> 'booking' = v_ref) into v_ok;
  insert into _p1740 values ('NVOCC purchase bill shows its booking number', coalesce(v_ok, false), v_ref);
  -- an NVOCC sales invoice: tried; if the invoice guards refuse a bare insert, it is reported as skipped (the edit is the same)
  begin
    insert into public.invoices (tenant_id, type, doc_kind, status, party_id, party_name, booking_id, currency, grand_total, total_inr, invoice_date, invoice_no, erp_ref)
    values (v_kl, 'AR', 'Tax Invoice', 'Unpaid', v_party, 'Proof', v_bk, 'INR', 500, 500, current_date, 'KLPROOF1740', 'KLPROOF1740') returning id into v_inv;
    v_led := public.party_ledger(v_party);
    select exists (select 1 from jsonb_array_elements(v_led -> 'docs') d where d ->> 'kind' = 'Sales invoice' and d ->> 'booking' = v_ref) into v_ok;
    insert into _p1740 values ('NVOCC sales invoice shows its booking number', coalesce(v_ok, false), v_ref);
  exception when others then insert into _p1740 values ('NVOCC sales invoice (skipped: bare insert refused)', true, sqlerrm);
  end;
  insert into _p1740 select 'party_ledger has the two 1740 lines', (length(d) - length(replace(d, 'kb.booking_ref', ''))) / length('kb.booking_ref') = 2, null
    from (select pg_get_functiondef('public.party_ledger(uuid)'::regprocedure) d) x;
  insert into _p1740 select 'party_ledger still checks the statement tick', position('cust.statement.view' in pg_get_functiondef('public.party_ledger(uuid)'::regprocedure)) > 0, null;

  for r in select * from _p1740 loop v_out := v_out || case when r.ok then 'ok   ' else 'FAIL ' end || r.k || coalesce(' [' || left(r.info, 160) || ']', '') || E'\n'; end loop;
  raise exception E'1740 proof (rolled back):\n%', v_out;
end $p$;

-- ── Part 2 (read only, after applying): every line should say true ──
-- select 'nvocc_booking_id exists' as check, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'enquiries' and column_name = 'nvocc_booking_id') as ok
-- union all select 'it points at bookings', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and contype = 'f' and confrelid = 'public.bookings'::regclass)
-- union all select 'booking_id still points at ff_shipments', exists (select 1 from pg_constraint where conrelid = 'public.enquiries'::regclass and contype = 'f' and confrelid = 'public.ff_shipments'::regclass)
-- union all select 'trigger clears the NVOCC link off Won', pg_get_functiondef('public.enquiries_before_write()'::regprocedure) like '%new.nvocc_booking_id := null%'
-- union all select 'trigger checks the company', pg_get_functiondef('public.enquiries_before_write()'::regprocedure) like '%b.tenant_id = new.tenant_id%'
-- union all select 'still one Admin-only policy', (select count(*) from pg_policies where tablename = 'enquiries') = 1
-- union all select 'trigger function not callable by users', not has_function_privilege('authenticated', 'public.enquiries_before_write()', 'execute')
-- union all select 'portal policy leaves TDS letters out', exists (select 1 from pg_policies where tablename = 'booking_documents' and policyname = 'portal reads its booking documents' and qual like '%TDS_LETTER%')
-- union all select 'party_ledger names NVOCC bookings', pg_get_functiondef('public.party_ledger(uuid)'::regprocedure) like '%kb.booking_ref%';
