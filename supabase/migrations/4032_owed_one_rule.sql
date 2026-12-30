-- 4032 (test of 28 Dec 2026): one rule for what customers owe, on every screen of RKS and Kinetic.
-- Owed: tax invoices not paid, and proformas made here that are APPROVED and not paid. Credit notes, receipts and TDS come off.
-- Not owed: a proforma that is rejected, waiting for approval, or never sent for approval (it is given apart, with its reason), deleted and cancelled ones, drafts,
-- anything marked Paid, and the old Kinetic invoices from before the ERP. No record is changed; only what is read from them.
-- Also: a freight certificate is not ocean freight; days to collect count from the day the proforma was approved; a proforma paid in full reads Paid to Kinetic staff.
-- The website may go live before or after this file. Undo: 4032_undo.sql
do $once$ begin if exists (select 1 from public._functions_before where migration = 4032) then raise exception '4032 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again

-- why a proforma does not count yet; nothing when it counts. The last time it was sent decides. Where proformas need no approval, every one counts.
create function public._rks_pf_hold(p_inv uuid, p_tenant uuid) returns text language sql stable security definer set search_path to 'public' as $f$
  select case when not public._rks_appr_on(p_tenant, 'Proforma') then null else
    case coalesce((select a.status from public.rks_invoice_approvals a where a.invoice_id = p_inv and a.doc_kind = 'Proforma' order by a.sent_at desc, a.id limit 1), '')
      when 'Approved' then null when 'Waiting' then 'Waiting for approval' when 'Rejected' then 'Rejected' else 'Not sent for approval' end end $f$;

-- the proformas that are left out of "owed", with the reason
create function public._rks_owed_held(p_tenant uuid) returns table(doc_id uuid, doc_no text, party_id uuid, party text, doc_date date, currency text, balance numeric, inr numeric, ff_shipment_id uuid, booking_id uuid, state text)
language sql stable security definer set search_path to 'public' as $f$
  select q.id, coalesce(nullif(q.erp_ref, ''), q.invoice_no), q.party_id, coalesce(nullif(trim(q.party_name), ''), 'No customer name'), q.invoice_date, coalesce(q.currency, 'INR'), q.bal,
         round(q.bal * case when coalesce(q.grand_total, 0) <> 0 and q.total_inr is not null then q.total_inr / q.grand_total else 1 end, 2), q.ff_shipment_id, q.booking_id, q.state
    from (select i.*, public._rks_pf_hold(i.id, p_tenant) state, round(coalesce(i.grand_total, i.total_inr, 0) + public._note_adjust(i.id) - public._invoice_settled(i.id), 2) bal
            from public.invoices i
           where i.tenant_id = p_tenant and i.type = 'AR' and i.doc_kind = 'Proforma' and i.made_in_erp and i.deleted_at is null and i.cancelled_at is null and i.paid_at is null
             and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and coalesce(i.zoho_status, '') <> 'Paid') q
   where q.state is not null and q.bal > 0.005 $f$;

-- the same test as the screens (freightDue.ts, isFreightLine)
create function public._is_freight_line(p text) returns boolean language sql immutable set search_path to 'public' as $f$ select p ~* 'freight' and p !~* 'certificate' $f$;

revoke all on function public._rks_pf_hold(uuid, uuid), public._rks_owed_held(uuid), public._is_freight_line(text) from public, anon, authenticated;

do $x$ declare f record; r text[]; d text; begin
  for f in select * from (values
    ('public._rks_owed(uuid)', array[
      ['or coalesce(i.zoho_status, '''') = ''Paid'' paid', 'or coalesce(i.zoho_status, '''') = ''Paid'' or public._kl_old_paid(i.id) paid'],
      ['i.doc_kind = ''Proforma'' and i.made_in_erp and coalesce(i.status, '''') not in (''Cancelled'', ''Void'')', 'i.doc_kind = ''Proforma'' and i.made_in_erp and coalesce(i.status, '''') not in (''Cancelled'', ''Void'') and public._rks_pf_hold(i.id, p_tenant) is null']]),
    ('public.rks_customers_owe(boolean)', array[
      ['  return v;
end', '  -- 4032: proformas that are not approved, apart and never in the total; NVOCC ones only for those who see the amounts there
  v := v || (select jsonb_build_object(''held'', jsonb_build_object(''n'', count(*), ''inr'', coalesce(sum(h.inr), 0), ''by'', (select coalesce(jsonb_object_agg(k.state, k.j), ''{}''::jsonb) from (select g.state, jsonb_build_object(''n'', count(*), ''inr'', sum(g.inr)) j
                 from public._rks_owed_held(v_t) g where g.booking_id is null or not public.kl_tenant(v_t) or public.kl_sees_amounts() group by g.state) k))
               || case when p_rows then jsonb_build_object(''rows'', coalesce(jsonb_agg(jsonb_build_object(''id'', h.doc_id, ''no'', h.doc_no, ''party_id'', h.party_id, ''party'', h.party, ''date'', h.doc_date, ''currency'', h.currency, ''balance'', h.balance, ''inr'', h.inr, ''ff'', h.ff_shipment_id, ''nv'', h.booking_id,
                    ''ref'', coalesce((select s.ref from public.ff_shipments s where s.id = h.ff_shipment_id), (select b.booking_ref from public.bookings b where b.id = h.booking_id)), ''state'', h.state) order by h.state, h.doc_date), ''[]''::jsonb)) else ''{}''::jsonb end)
          from public._rks_owed_held(v_t) h where h.booking_id is null or not public.kl_tenant(v_t) or public.kl_sees_amounts());
  return v;
end']]),
    ('public.rks_invoice_report(boolean)', array[
      ['or coalesce(i.zoho_status, '''') = ''Paid'') as paid_flag,', 'or coalesce(i.zoho_status, '''') = ''Paid'' or i.paid_at is not null or public._kl_old_paid(i.id)) as paid_flag,
           case when i.doc_kind = ''Proforma'' then public._rks_pf_hold(i.id, v_t) end as hold,'],
      ['              when b.cash + b.tds > 0.005 then ''Part paid''', '              when b.hold is not null then b.hold
              when b.cash + b.tds > 0.005 then ''Part paid'''],
      ['case when b.bal <= 0.005 then 0 else greatest(b.d, 0) end', 'case when b.bal <= 0.005 or b.hold is not null then 0 else greatest(b.d, 0) end']]),
    ('public.receivables_ageing(boolean)', array[
      ['i.ff_shipment_id, s.ref booking_ref,', 'i.ff_shipment_id, coalesce(s.ref, (select b.booking_ref from public.bookings b where b.id = i.booking_id)) booking_ref,'],
      ['not in (''Cancelled'', ''Void'', ''Draft'')', 'not in (''Cancelled'', ''Void'', ''Draft'', ''Paid'') and i.paid_at is null and i.cancelled_at is null and coalesce(i.zoho_status, '''') <> ''Paid'' and not public._kl_old_paid(i.id)']]),
    ('public.rks_customer_check(uuid)', array[
      ['v_out numeric;', 'v_out numeric; v_o jsonb;'],
      ['  return jsonb_build_object(
    ''outstanding'', round(v_out, 2),', '  -- 4032: the same figure as Finance, with the proformas named; what is not approved stands apart
  if public.feature_on(v_t, ''owed_one_figure'') then
    select jsonb_build_object(''outstanding'', coalesce(round(sum(o.inr), 2), 0), ''tax'', coalesce(round(sum(o.inr) filter (where o.part <> ''proforma''), 2), 0), ''proforma'', coalesce(round(sum(o.inr) filter (where o.part = ''proforma''), 2), 0),
             ''n'', count(*), ''late_n'', count(*) filter (where o.days_late > 0), ''late_inr'', coalesce(round(sum(o.inr) filter (where o.days_late > 0), 2), 0),
             ''held_n'', (select count(*) from public._rks_owed_held(v_t) h where h.party_id = p_party), ''held_inr'', (select coalesce(sum(h.inr), 0) from public._rks_owed_held(v_t) h where h.party_id = p_party)) into v_o
      from public._rks_owed(v_t) o where o.party_id = p_party or o.src = ''zoho'' and upper(regexp_replace(o.party, ''[^A-Za-z0-9]'', '''', ''g'')) in (upper(regexp_replace(coalesce(p.legal_name, ''-''), ''[^A-Za-z0-9]'', '''', ''g'')), upper(regexp_replace(coalesce(p.display_name, ''-''), ''[^A-Za-z0-9]'', '''', ''g'')));
  end if;
  return jsonb_build_object(''outstanding'', round(v_out, 2)) || coalesce(v_o, ''{}''::jsonb) || jsonb_build_object(']]),
    ('public.kl_booking_glance_md(uuid)', array[
      ['or i.zoho_status = ''Paid'' then 0', 'or i.zoho_status = ''Paid'' or public._kl_old_paid(i.id) then 0'],
      ['''late'', greatest(', '''hold'', case when i.doc_kind = ''Proforma'' and i.made_in_erp then public._rks_pf_hold(i.id, v_t) end, ''late'', greatest(']]),
    ('public.kl_invoice_status(uuid)', array[
      ['or coalesce(i.zoho_status, '''') = ''Paid'')', 'or coalesce(i.zoho_status, '''') = ''Paid'' or public._kl_old_paid(i.id)
          or public._invoice_balance(i.id) <= 0.005 and exists (select 1 from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null))']]),
    ('public.fin_staff_receipts(date,date)', array[
      ['(x.received_on - i.invoice_date)::integer', '-- 4032: from the day the proforma was approved, when there was one: the tax invoice itself is made after the money is in
         greatest(x.received_on - coalesce((select min(public.rks_ist_date(coalesce(a.closed_at, a.sent_at))) from public.rks_invoice_approvals a where a.invoice_id = i.id and a.doc_kind = ''Proforma'' and a.status = ''Approved''), i.invoice_date), 0)::integer']]),
    ('public._rks_mng_accounts(uuid,date)', array[
      ['from i join owed o on o.doc_id = i.id::text where i.doc_kind = ''Proforma'' and not i.live', 'from i join public._rks_owed_held(p_tenant) o on o.doc_id = i.id where i.doc_kind = ''Proforma'' and not i.live']]),
    ('public.rks_customer_account(uuid)', array[
      ['''paid'', i.paid_amount,', '''paid'', i.paid_amount, ''settled'', (select sum(r.amount + coalesce(r.tds_amount, 0) + coalesce(r.round_off, 0)) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null),
             ''tds'', (select sum(r.tds_amount) from public.invoice_receipts r where r.invoice_id = i.id and r.voided_at is null), ''made_here'', i.made_in_erp,']])
  ) v(s, rs) loop
    d := pg_get_functiondef(f.s::regprocedure);
    insert into public._functions_before (migration, signature, body) values (4032, f.s, d);
    foreach r slice 1 in array f.rs loop
      if (length(d) - length(replace(d, r[1], ''))) / length(r[1]) <> 1 then raise exception '4032: % has changed near: %', f.s, left(r[1], 60); end if;
      d := replace(d, r[1], r[2]);
    end loop;
    execute d;
  end loop;
  -- a freight certificate is no ocean freight, in all four
  foreach d in array array['public.dsr_import_rows()', 'public._rks_invoice_steps_resync(uuid)', 'public._rks_tax_invoice_kept_why(uuid)', 'public.ff_invoice_step_sync(uuid)'] loop
    insert into public._functions_before (migration, signature, body) values (4032, d, pg_get_functiondef(d::regprocedure));
    if pg_get_functiondef(d::regprocedure) not like '%l.particulars ilike ''\%freight\%''%' then raise exception '4032: % has changed.', d; end if;
    execute replace(replace(pg_get_functiondef(d::regprocedure), 'l.particulars not ilike ''%freight%''', 'not public._is_freight_line(l.particulars)'), 'l.particulars ilike ''%freight%''', 'public._is_freight_line(l.particulars)');
  end loop;
end $x$;
insert into public._functions_before (migration, signature, body) values (4032, '(done)', 'select 1');
notify pgrst, 'reload schema';
