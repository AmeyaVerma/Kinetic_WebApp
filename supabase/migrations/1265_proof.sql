-- 1265 + 1266 proof (one block, everything rolled back). Applies 1265 inside the block. RKS rows are only read; Kinetic test rows are made and rolled back.
do $proof$
declare res text[] := '{}'; v_k uuid := '346b813c-572d-487a-ba55-e800f04753fd'; v_r uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; v_f uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8';
  v_ff uuid; v_nv uuid; i1 uuid; i2 uuid; i3 uuid; q1 uuid; v_pi uuid; r text; r2 text; b_disc text; b_q text;
begin
create temp table _who (tag text, uid uuid) on commit drop;
insert into _who
select 'K_ADMIN', p.id from public.profiles p where p.email = 'test-admin@kinetic-test.example' union all
select 'K_STAFF', p.id from public.profiles p where p.email = 'test-sales@kinetic-test.example' union all
select 'K_OPS', p.id from public.profiles p where p.email = 'test-ops@kinetic-test.example';
update public.profiles set active_tenant_id = v_k where id in (select uid from _who);
grant select on _who to authenticated;
create function pg_temp.try_as(p_tag text, p_sql text) returns text language plpgsql as $f$
declare v text; o text;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select uid from _who where tag = p_tag), 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin execute p_sql into o; v := 'allowed: ' || coalesce(o, ''); exception when others then v := 'refused: ' || sqlerrm; end;
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;

-- Kinetic test rows: 2 freight proformas, 1 NVOCC proforma, 1 loss-making draft quotation
select id into v_ff from public.ff_shipments where tenant_id = v_k and ref = 'KLF2627000001';
select id into v_nv from public.bookings where tenant_id = v_k order by id limit 1;
insert into public.invoices (tenant_id, series, type, doc_kind, status, made_in_erp, ff_shipment_id, booking_id, erp_ref, invoice_no, party_name, currency)
values (v_k, 'KLINV', 'AR', 'Proforma', 'Draft', true, v_ff, null, 'PROOF-1265-A', 'PROOF-1265-A', 'TEST proof', 'INR') returning id into i1;
insert into public.invoices (tenant_id, series, type, doc_kind, status, made_in_erp, ff_shipment_id, booking_id, erp_ref, invoice_no, party_name, currency)
values (v_k, 'KLINV', 'AR', 'Proforma', 'Draft', true, v_ff, null, 'PROOF-1265-B', 'PROOF-1265-B', 'TEST proof', 'INR') returning id into i2;
insert into public.invoices (tenant_id, series, type, doc_kind, status, made_in_erp, ff_shipment_id, booking_id, erp_ref, invoice_no, party_name, currency)
values (v_k, 'KLINV', 'AR', 'Proforma', 'Draft', true, null, v_nv, 'PROOF-1265-N', 'PROOF-1265-N', 'TEST proof', 'INR') returning id into i3;
insert into public.quotations (tenant_id, quote_no, customer_name, valid_until, status) values (v_k, 'PROOF-1265-Q', 'TEST proof', current_date + 10, 'Draft') returning id into q1;
insert into public.quotation_lines (tenant_id, quotation_id, kind, description, amount) values (v_k, q1, 'sell', 'TEST sell', 100), (v_k, q1, 'cost', 'TEST cost', 150);

-- ===== before 1265 =====
b_disc := pg_temp.try_as('K_ADMIN', format($q$select 'ok' from (select public.request_invoice_discount(%L, 'TEST proof')) z$q$, i1));
b_disc := b_disc || ' / approvals waiting: ' || (select count(*) from public.approvals where entity_type = 'discount' and entity_id = i1::text and status = 'Pending');
b_q := pg_temp.try_as('K_ADMIN', format($q$select public.submit_quotation(%L)$q$, q1));
update public.quotations set status = 'Draft', approval_id = null where id = q1;
delete from public.approvals where entity_id = q1::text;

-- ===== 1265 (file text) =====
execute $mig0$create or replace function public._co_short(p_tenant uuid) returns text
language sql stable security definer set search_path = public as $f$
  select case when public.is_rks_tenant(p_tenant) then 'RKS'
              when public.kl_tenant(p_tenant) then 'Kinetic'
              else coalesce((select split_part(t.name, ' ', 1) from public.tenants t where t.id = p_tenant), 'company') end
$f$$mig0$;
execute $mig1$revoke all on function public._co_short(uuid) from public, anon$mig1$;
execute $mig2$grant execute on function public._co_short(uuid) to authenticated$mig2$;
execute $mig3$create table if not exists public._functions_1265_before as
select p.proname::text as name, pg_get_functiondef(p.oid) as def
  from pg_proc p
 where p.pronamespace = 'public'::regnamespace
   and p.proname in ('request_invoice_change', 'request_invoice_discount', 'submit_purchase_invoice', 'submit_quotation')$mig3$;
execute $mig4$revoke all on public._functions_1265_before from anon, authenticated$mig4$;
execute $mig5$do $m$
declare
  c record; v_def text; v_new text; f text;
begin
  if (select count(*) from public._functions_1265_before) <> 4 then raise exception '1265: expected 4 functions, found %.', (select count(*) from public._functions_1265_before); end if;
  for f in select distinct name from public._functions_1265_before loop
    select def into v_new from public._functions_1265_before where name = f;
    for c in select * from (values
        ('request_invoice_change', 'if public.is_rks_tenant(i.tenant_id) then  -- 1161: no approval for any invoicing step on RKS',
                                   'if public.ff_rks_invoice(i.tenant_id, i.booking_id) then  -- 1161/1265: no approval for any invoicing step (RKS, Kinetic freight)'),
        ('request_invoice_change', '''No approval needed (RKS)''',
                                   '''No approval needed ('' || public._co_short(i.tenant_id) || '')'''),
        ('request_invoice_discount', 'if public.is_rks_tenant(inv.tenant_id) then  -- 1161: no approval for any invoicing step on RKS',
                                     'if public.ff_rks_invoice(inv.tenant_id, inv.booking_id) then  -- 1161/1265: no approval (RKS, Kinetic freight)'),
        ('request_invoice_discount', '''No approval needed (RKS) · ''',
                                     '''No approval needed ('' || public._co_short(inv.tenant_id) || '') · '''),
        ('submit_purchase_invoice', 'if public.is_rks_tenant(s.tenant_id) and not v_usd then  -- 1161: no approval for an INR purchase invoice on RKS',
                                    'if public.ff_rules_tenant(s.tenant_id) and not v_usd then  -- 1161/1265: no approval for an INR purchase invoice (RKS, Kinetic)'),
        ('submit_purchase_invoice', 'case when public.is_rks_tenant(s.tenant_id) then ''Type the USD rate: purchase invoice ''',
                                    'case when public.ff_rules_tenant(s.tenant_id) then ''Type the USD rate: purchase invoice '''),
        ('submit_quotation', 'if v_margin < 0 and public.is_rks_tenant(q.tenant_id) and not public.is_admin() then',
                             'if v_margin < 0 and public.ff_rules_tenant(q.tenant_id) and not public.is_admin() then'),
        ('submit_quotation', 'if v_margin < 0 and not (public.is_rks_tenant(q.tenant_id) and public.is_admin()) then',
                             'if v_margin < 0 and not (public.ff_rules_tenant(q.tenant_id) and public.is_admin()) then')
      ) as t(fn, old_text, new_text) where t.fn = f
    loop
      if (length(v_new) - length(replace(v_new, c.old_text, ''))) / length(c.old_text) <> 1 then
        raise exception '1265: % does not contain the expected text exactly once; nothing changed.', c.fn;
      end if;
      v_new := replace(v_new, c.old_text, c.new_text);
    end loop;
    execute v_new;
  end loop;
  -- only the purchase invoice series check may still name RKS
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
        and p.proname in ('request_invoice_change', 'request_invoice_discount', 'submit_quotation') and p.prosrc like '%is_rks_tenant(%') > 0
     or (select (length(prosrc) - length(replace(prosrc, 'is_rks_tenant(', ''))) / length('is_rks_tenant(') from pg_proc
          where pronamespace = 'public'::regnamespace and proname = 'submit_purchase_invoice') <> 1 then
    raise exception '1265: an RKS-only check is left (or the series check was lost).';
  end if;
end $m$$mig5$;

-- ===== after =====
res := res || (case when not exists (select 1 from public.invoices x where x.tenant_id = v_r and not public.ff_rks_invoice(x.tenant_id, x.booking_id))
                         and public.ff_rules_tenant(v_r) and public._co_short(v_r) = 'RKS'
                    then 'PROOF OK: RKS unchanged: every RKS invoice (' || (select count(*) from public.invoices where tenant_id = v_r) || ') still takes the no-approval path, the RKS purchase/quotation rule still applies, and the text still reads "(RKS)"'
                    else 'PROOF FAILED: RKS path changed' end);
res := res || (case when not public.ff_rules_tenant(v_f) and not public.ff_rks_invoice(v_f, null) then 'PROOF OK: Fedrex unchanged (keeps approvals)' else 'PROOF FAILED: Fedrex' end);
res := res || (case when b_disc like 'allowed:%waiting: 1' then 'PROOF OK: before, a Kinetic freight discount went to Approvals' else 'INFO: before discount: ' || b_disc end);
r := pg_temp.try_as('K_ADMIN', format($q$select 'ok' from (select public.request_invoice_discount(%L, 'TEST proof')) z$q$, i2));
res := res || (case when r like '%audit_log_action_check%' then 'PROOF OK: without 1266 the discount reason fails on the audit check (the same happens on RKS today)' else 'INFO: discount without 1266: ' || r end);
execute $m66$do $m$
declare v_def text;
begin
  select pg_get_constraintdef(oid) into v_def from pg_constraint where conname = 'audit_log_action_check' and conrelid = 'public.audit_log'::regclass;
  if v_def is null then raise exception '1266: audit_log_action_check not found.'; end if;
  if v_def like '%INVOICE_DISCOUNT_ACCEPTED%' then raise notice '1266: already allowed.'; return; end if;
  if v_def not like '%''PURCHASE_INVOICE_EDITED''::text])))' then raise exception '1266: the check is not the expected one; nothing changed.'; end if;
  alter table public.audit_log drop constraint audit_log_action_check;
  execute 'alter table public.audit_log add constraint audit_log_action_check '
       || replace(v_def, '''PURCHASE_INVOICE_EDITED''::text])))', '''PURCHASE_INVOICE_EDITED''::text, ''INVOICE_DISCOUNT_ACCEPTED''::text])))');
end $m$$m66$;
r := pg_temp.try_as('K_ADMIN', format($q$select 'ok' from (select public.request_invoice_discount(%L, 'TEST proof')) z$q$, i2));
r2 := (select discount_approved_by from public.invoices where id = i2);
res := res || (case when r like 'allowed:%' and r2 like 'No approval needed (Kinetic) · %' and not exists (select 1 from public.approvals where entity_id = i2::text)
                    then 'PROOF OK: Kinetic freight discount: reason only, no approval ("' || r2 || '")' else 'PROOF FAILED: discount ' || r || ' / ' || coalesce(r2, 'empty') end);
r := pg_temp.try_as('K_ADMIN', format($q$select 'ok' from (select public.request_invoice_discount(%L, 'TEST proof')) z$q$, i3));
res := res || (case when r like 'allowed:%' and exists (select 1 from public.approvals where entity_type = 'discount' and entity_id = i3::text and status = 'Pending')
                    then 'PROOF OK: Kinetic NVOCC discount still goes to Approvals (NVOCC keeps its rules)' else 'PROOF FAILED: NVOCC discount ' || r end);
r := pg_temp.try_as('K_ADMIN', format($q$select coalesce(public.request_invoice_change(%L, 'cancel', 'TEST proof', null, null)::text, 'no approval')$q$, i2));
res := res || (case when r = 'allowed: no approval' and (select status from public.invoices where id = i2) = 'Cancelled'
                         and exists (select 1 from public.invoice_changes where invoice_id = i2 and decided_by = 'No approval needed (Kinetic)')
                    then 'PROOF OK: Kinetic freight invoice cancel applies at once, logged "No approval needed (Kinetic)"' else 'PROOF FAILED: change ' || r end);
r := pg_temp.try_as('K_ADMIN', format($q$select coalesce(public.request_invoice_change(%L, 'cancel', 'TEST proof', null, null)::text, 'no approval')$q$, i3));
res := res || (case when r like 'allowed:%' and r <> 'allowed: no approval' and (select status from public.invoices where id = i3) <> 'Cancelled'
                    then 'PROOF OK: Kinetic NVOCC invoice cancel still waits for approval' else 'PROOF FAILED: NVOCC change ' || r end);
r := pg_temp.try_as('K_ADMIN', format($q$select public.submit_purchase_invoice(%L, 'TEST vendor', null, '[{"item_name":"TEST","amount":500,"currency":"INR"}]'::jsonb, 'proof/1265-inr.pdf')::text$q$, v_ff));
select id into v_pi from public.vendor_bills where id::text = substr(r, 10);
res := res || (case when v_pi is not null and (select status from public.vendor_bills where id = v_pi) = 'Approved' and (select bill_no from public.vendor_bills where id = v_pi) like 'KLPI%'
                    then 'PROOF OK: Kinetic INR purchase invoice needs no approval, number ' || (select bill_no from public.vendor_bills where id = v_pi) || ' (own series)' else 'PROOF FAILED: PI INR ' || r end);
r := pg_temp.try_as('K_ADMIN', format($q$select public.submit_purchase_invoice(%L, 'TEST vendor', null, '[{"item_name":"TEST","amount":50,"currency":"USD"}]'::jsonb, 'proof/1265-usd.pdf')::text$q$, v_ff));
res := res || (case when r like 'allowed:%' and exists (select 1 from public.approvals where entity_id = substr(r, 10) and summary like 'Type the USD rate: purchase invoice KLPI%')
                    then 'PROOF OK: Kinetic USD purchase invoice asks for the USD rate (as RKS)' else 'PROOF FAILED: PI USD ' || r end);
r := pg_temp.try_as('K_STAFF', format($q$select public.submit_quotation(%L)$q$, q1));
r := r || ' | ops: ' || pg_temp.try_as('K_OPS', format($q$select public.submit_quotation(%L)$q$, q1));
r2 := pg_temp.try_as('K_ADMIN', format($q$select public.submit_quotation(%L)$q$, q1));
res := res || (case when b_q = 'allowed: Awaiting approval' and r2 = 'allowed: Sent' and r like '%Only an Admin%' and r not like '%allowed%'
                    then 'PROOF OK: loss-making quotation at Kinetic: Admin sends it at once (before: went to Approvals); staff refused (' || r || ')'
                    when b_q = 'allowed: Awaiting approval' and r2 = 'allowed: Sent' and r not like '%allowed%'
                    then 'PROOF OK: loss-making quotation at Kinetic: Admin sends it at once (before: went to Approvals); INFO no staff test login may send quotations (' || r || ')'
                    else 'PROOF FAILED: quotation staff ' || r || ' admin ' || r2 || ' before ' || b_q end);
res := res || (case when (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('request_invoice_change','request_invoice_discount','submit_quotation') and prosrc like '%is_rks_tenant(%') = 0
                    then 'PROOF OK: 3 functions no longer RKS-only; submit_purchase_invoice keeps only its series check' else 'PROOF FAILED: RKS-only left' end);
raise exception 'ROLLBACK_RESULT:%', E'\n' || array_to_string(res, E'\n');
end $proof$;
