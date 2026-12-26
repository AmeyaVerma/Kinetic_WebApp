-- A second run stops here and changes nothing; 3581_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3581 and signature = '(done)') then raise exception '3581 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* 3581 Company report at Kinetic with its NVOCC bookings, and the figures of the MIS report for RKS and Kinetic (package kexp, part B). Admins only, inside the functions.
   RKS: md_company_report and fin_staff_ar give exactly what they gave before.
   Kinetic: what customers owe comes from the one definition of 3360 (_rks_owed) in the Company report, the MIS and Finance > Receivables. The invoices brought over from the old ERP
   as drafts are sales of their month and count as paid (owner's decision D3): "old" marks them, and _rks_owed leaves them out.
   Office expenses (3580) count before GST that can be claimed back; a renewal counts in the month it was renewed.
   Staff salaries (owner, 26 Dec, later): the month's TOTAL counts in the MIS, for Admins only. Never a person's pay: with one person paid in a month, the total is given only together with
   that month's office expenses, and those lines are not listed. A month with nothing entered is simply not in the list, so it is never read as zero. Undo: 3581_undo.sql. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception '3581: swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;

/* NVOCC bookings in the shape the Company report reads. The line's step codes stand for Kinetic's own: Kinetic is the line, so its DO is received and released in one step. */
create or replace function public._nv_report_bookings(p_tenant uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  with b as materialized (select b.* from public.bookings b where b.tenant_id = p_tenant and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false)),
  s as materialized (select m.booking_id, jsonb_object_agg(m.key, (m.completed_at at time zone 'Asia/Kolkata')::date) j from public.booking_milestones m join b on b.id = m.booking_id where m.completed_at is not null group by 1),
  k as materialized (select m.booking_id, upper(btrim(m.container_no)) no, jsonb_object_agg(m.key, (m.completed_at at time zone 'Asia/Kolkata')::date) j from public.container_activity_marks m join b on b.id = m.booking_id where m.completed_at is not null group by 1, 2),
  x as materialized (select bc.booking_id, jsonb_agg(jsonb_build_object('s', coalesce(bc.size_group, b.container_type), 'dis', k.j ->> 'discharge', 'out', coalesce(k.j ->> 'port_out', k.j ->> 'delivery'), 'cin', k.j ->> 'cfs_in', 'fin', null, 'fout', null, 'drop', k.j ->> 'empty_return',
            'sail', k.j ->> 'vessel_sailed', 'back', bc.release_reason in ('returned', 'history_backfill') and bc.released_at is not null)) j, count(*) n
      from public.booking_containers bc join b on b.id = bc.booking_id join public.containers c on c.id = bc.container_id left join k on k.booking_id = bc.booking_id and k.no = upper(btrim(c.container_no))
     where coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'handed_to_import') group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('nv', true, 'id', b.id, 'ref', b.booking_ref, 'type', b.direction, 'customer', b.booking_party_name, 'shipper', b.shipper, 'consignee', b.consignee, 'line', nullif(btrim(b.shipping_line), ''), 'line_no', nullif(btrim(b.mbl_no), ''),
      'pol', b.pol, 'pod', b.pod, 'fpod', nullif(btrim(b.final_place_of_discharge), ''), 'inland', public.ff_fpod_differs(b.final_place_of_discharge, b.pod), 'cfs', nullif(btrim(b.cfs), ''), 'cha', null,
      'vessel', nullif(concat_ws(' ', b.vessel_name, b.voyage_no), ''), 'hbl', b.hbl_no, 'mbl', b.mbl_no, 'etd', (b.etd at time zone 'Asia/Kolkata')::date, 'eta', (b.eta at time zone 'Asia/Kolkata')::date, 'fpod_eta', null,
      'n', greatest(coalesce(b.container_qty, 0), coalesce(x.n, 0)), 'size', b.container_type, 'mbl_t', b.freight_terms, 'hbl_t', b.freight_terms, 'rates', '[]'::jsonb, 'hold', b.hold_reason is not null,
      'closed', s.j ? 'lc_close', 'closed_on', s.j ->> 'lc_close', 'created', coalesce(b.booking_date::date, (b.created_at at time zone 'Asia/Kolkata')::date), 'do_valid', b.do_valid_upto, 'actual', b.arrival_date,
      't', jsonb_strip_nulls(jsonb_build_object('imp_obl_received', coalesce(s.j ->> 'lc_obl_received', s.j ->> 'lc_hbl_surrendered'), 'imp_do_received', s.j ->> 'lc_do_released', 'imp_do_release_cha', s.j ->> 'lc_do_released', 'exp_bl_released', s.j ->> 'lc_hbl_released')),
      'boxes', coalesce(x.j, '[]')) order by b.booking_ref), '[]')
    from b left join s on s.booking_id = b.id left join x on x.booking_id = b.id $$;
revoke all on function public._nv_report_bookings(uuid) from public, anon, authenticated;

do $m$ begin
  perform pg_temp.swap('public.md_company_report()', $a$and s.booking_type in ('Import', 'Export')), '[]'::jsonb),$a$, $a$and s.booking_type in ('Import', 'Export')), '[]'::jsonb) || case when public.kl_tenant(v_t) then public._nv_report_bookings(v_t) else '[]'::jsonb end,$a$);
  perform pg_temp.swap('public.md_company_report()', $a$jsonb_build_object('id', i.id, 'ff', i.ff_shipment_id, 'no', coalesce(i.erp_ref, i.invoice_no),$a$,
    $a$case when (select public.kl_tenant(v_t)) then jsonb_build_object('old', not coalesce(i.made_in_erp, false) and i.status = 'Draft') else '{}'::jsonb end || jsonb_build_object('id', i.id, 'ff', case when (select public.kl_tenant(v_t)) then coalesce(i.ff_shipment_id, i.booking_id) else i.ff_shipment_id end, 'no', coalesce(i.erp_ref, i.invoice_no),$a$);
  perform pg_temp.swap('public.md_company_report()', $a$jsonb_build_object('id', d.id, 'ff', d.ff_shipment_id, 'kind', d.kind$a$, $a$jsonb_build_object('id', d.id, 'ff', case when (select public.kl_tenant(v_t)) then coalesce(d.ff_shipment_id, d.booking_id) else d.ff_shipment_id end, 'kind', d.kind$a$);
  perform pg_temp.swap('public.md_company_report()', $a$'owed', case when public.is_rks_tenant(v_t) then$a$, $a$'owed', case when public._rks_pay_rules(v_t) then$a$);
  perform pg_temp.swap('public.fin_staff_ar(text, date, date)', $a$if p_mode = 'open' and public.is_rks_tenant(v_t) then$a$, $a$if p_mode = 'open' and public._rks_pay_rules(v_t) then$a$);
end $m$;

/* The total of each month's salaries, by the month the salary is FOR, not the day it was paid: pay less unpaid leave. An advance taken back is not a saving (it was paid earlier), so it is not taken off.
   RKS: the salary runs of HR (1103). Kinetic: the payroll register; a run still in draft is not entered. Employer's PF, ESI or bonus are not kept anywhere. n = people paid, never given out. */
create function public._mis_salaries(p_tenant uuid, p_from date) returns table(m date, inr numeric, n int) language sql stable security definer set search_path to 'public' as $$
  select to_date(r.month || '-01', 'YYYY-MM-DD'), sum(l.gross_inr - l.leave_deduct_inr), (count(*) filter (where l.gross_inr - l.leave_deduct_inr > 0))::int
    from public.rks_salary_runs r join public.rks_salary_lines l on l.run_id = r.id where r.tenant_id = p_tenant and public.is_rks_tenant(p_tenant) and r.month >= to_char(p_from, 'YYYY-MM') group by 1 having sum(l.gross_inr - l.leave_deduct_inr) > 0
  union all
  select to_date(x.month || '-01', 'YYYY-MM-DD'), sum(x.g - x.d), coalesce(sum(x.n), 0)::int
    from (select p.month, coalesce((p.data ->> 'grossInr')::numeric, 0) g, coalesce((p.data ->> 'lopDeductionsInr')::numeric, 0) d, (p.data ->> 'employees')::numeric n from public.payroll_runs p
           where p.tenant_id = p_tenant and public.kl_tenant(p_tenant) and p.month ~ '^\d{4}-(0[1-9]|1[0-2])$' and p.month >= to_char(p_from, 'YYYY-MM') and coalesce(p.status, p.data ->> 'status', 'Draft') <> 'Draft') x group by 1 having sum(x.g - x.d) > 0 $$;
revoke all on function public._mis_salaries(uuid, date) from public, anon, authenticated;

/* What the MIS needs beyond the Company report: every Zoho invoice and bill of the last 13 months (paid ones too) and each customer receipt by its date. */
create or replace function public.mis_report_data() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_from date := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date - interval '12 months')::date;
begin
  if v_t is null or not public._rks_pay_rules(v_t) or not public.is_admin() then raise exception 'The MIS report is for Admins.' using errcode = 'insufficient_privilege'; end if;
  return (with v_sal as materialized (select * from public._mis_salaries(v_t, v_from)), v_off as materialized (
        select b.month m, b.name, public._office_cost(b) inr from public.office_expense_bills b where b.tenant_id = v_t and b.removed_at is null and b.month >= v_from
        union all select date_trunc('month', r.last_renewed)::date, r.name, round(r.amount / (1 + case when r.gst_claimable then coalesce(r.gst_pct, 0) else 0 end / 100), 2) from public.office_expense_renewals r where r.tenant_id = v_t and r.removed_at is null and r.amount > 0 and r.last_renewed >= v_from)
  select jsonb_build_object(
    -- the day the booking request came in (Lifecycle step 1), as Reports and Home count new bookings
    'booked', coalesce((select jsonb_object_agg(q.id, q.d) from (select d.ff_shipment_id id, min(d.step_date) d from public.ff_step_dates d join public.ff_shipments f on f.id = d.ff_shipment_id where f.tenant_id = v_t and d.step_code in ('imp_request', 'exp_request') and d.step_date is not null group by 1) q), '{}'::jsonb),
    'zdocs', coalesce((select jsonb_agg(jsonb_build_object('id', z.zoho_id, 'k', z.kind, 'no', z.number, 'party', z.party_name, 'date', z.doc_date, 'due', z.due_date, 'ff', z.ff_shipment_id, 'net', round(z.sub_total * coalesce(z.exchange_rate, 1)), 'inr', round(z.total * coalesce(z.exchange_rate, 1)), 'bal', round(z.balance * coalesce(z.exchange_rate, 1))) order by z.doc_date)
      from public.zoho_books_docs z where z.tenant_id = v_t and z.kind in ('invoice', 'bill') and z.removed_at is null and z.status not in ('void', 'draft') and z.doc_date >= v_from), '[]'::jsonb),
    'credits', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'no', coalesce(i.erp_ref, i.invoice_no), 'party', i.party_name, 'date', i.invoice_date, 'net', round(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0)))) from public.invoices i
      where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind = 'Credit Note' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false) and i.invoice_date >= v_from), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('on', r.received_on, 'inr', round(r.amount * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(i.total_inr / nullif(i.grand_total, 0), 1) end), 'tds', round(coalesce(r.tds_amount, 0)), 'party', i.party_name, 'no', coalesce(i.erp_ref, i.invoice_no)) order by r.received_on)
      from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id where i.tenant_id = v_t and r.voided_at is null and i.deleted_at is null and r.received_on >= v_from), '[]'::jsonb),
    -- office expenses by the month they are listed in, before claimable GST; a renewal in the month it was renewed
    'office', coalesce((select jsonb_agg(jsonb_build_object('m', to_char(x.m, 'YYYY-MM'), 'name', x.name, 'inr', x.inr) order by x.inr desc) from v_off x where x.m not in (select s.m from v_sal s where s.n <= 1)), '[]'::jsonb),
    -- total salaries of the month. one = one person paid: the figure is office and staff together, and without any office expense there is no figure at all
    'salaries', coalesce((select jsonb_agg(case when s.n > 1 then jsonb_build_object('m', to_char(s.m, 'YYYY-MM'), 'inr', round(s.inr, 2)) else jsonb_build_object('m', to_char(s.m, 'YYYY-MM'), 'one', true, 'inr', round(s.inr + (select sum(x.inr) from v_off x where x.m = s.m), 2)) end order by s.m) from v_sal s), '[]'::jsonb),
    -- monthly items with nothing typed yet, per month
    'office_wait', coalesce((select jsonb_object_agg(to_char(x.m, 'YYYY-MM'), x.n) from (select g.m::date m, count(*) n from public.office_expense_items i cross join generate_series(v_from, date_trunc('month', (now() at time zone 'Asia/Kolkata')::date), interval '1 month') g(m)
        where i.tenant_id = v_t and i.first_month <= g.m and (i.last_month is null or i.last_month >= g.m) and not exists (select 1 from public.office_expense_bills b where b.item_id = i.id and b.month = g.m::date and (b.removed_at is null or b.skipped)) group by 1) x), '{}'::jsonb),
    'renewals', coalesce((select jsonb_agg(jsonb_build_object('name', r.name, 'by', r.renew_by) order by r.renew_by) from public.office_expense_renewals r where r.tenant_id = v_t and r.removed_at is null and r.renewed_at is null and r.renew_by <= (now() at time zone 'Asia/Kolkata')::date + 30), '[]'::jsonb)));
end $$;
revoke all on function public.mis_report_data() from public, anon; grant execute on function public.mis_report_data() to authenticated;

insert into public._functions_before (migration, signature, body) values (3581, '(done)', 'select 1');
