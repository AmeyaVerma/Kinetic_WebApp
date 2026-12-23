/* Company report at Kinetic with its NVOCC bookings, and the figures of the monthly MIS report (Siddharth, 24 Dec: "capt sir would need the monthly mis report as well, build it for both kinetic and rks";
   "me and seema ma'am would have it too"). Admins only, inside the functions. NOT APPLIED until he says yes. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
begin if n <> 1 then raise exception 'swap on %: found % times: %', p_fn, n, left(p_old, 80); end if; execute replace(d, p_old, p_new); end $$;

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
  -- "old": an invoice brought over from the old ERP. Whether it was paid was never entered, so it is not shown as money to receive.
  perform pg_temp.swap('public.md_company_report()', $a$jsonb_build_object('id', i.id, 'ff', i.ff_shipment_id, 'no', coalesce(i.erp_ref, i.invoice_no),$a$, $a$jsonb_build_object('id', i.id, 'ff', coalesce(i.ff_shipment_id, i.booking_id), 'old', not coalesce(i.made_in_erp, false) and i.status = 'Draft', 'no', coalesce(i.erp_ref, i.invoice_no),$a$);
  perform pg_temp.swap('public.md_company_report()', $a$jsonb_build_object('id', d.id, 'ff', d.ff_shipment_id, 'kind', d.kind$a$, $a$jsonb_build_object('id', d.id, 'ff', coalesce(d.ff_shipment_id, d.booking_id), 'kind', d.kind$a$);
end $m$;

/* What the MIS needs beyond the Company report: every Zoho invoice and bill of the last 13 months (paid ones too) and each customer receipt by its date. */
create or replace function public.mis_report_data() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_from date := date_trunc('month', (now() at time zone 'Asia/Kolkata')::date - interval '12 months')::date;
begin
  if v_t is null or not public.is_admin() then raise exception 'The MIS report is for Admins.' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    -- the day the booking request came in (Lifecycle step 1), as Reports and Home count new bookings
    'booked', coalesce((select jsonb_object_agg(q.id, q.d) from (select d.ff_shipment_id id, min(d.step_date) d from public.ff_step_dates d join public.ff_shipments f on f.id = d.ff_shipment_id where f.tenant_id = v_t and d.step_code in ('imp_request', 'exp_request') and d.step_date is not null group by 1) q), '{}'::jsonb),
    'zdocs', coalesce((select jsonb_agg(jsonb_build_object('id', z.zoho_id, 'k', z.kind, 'no', z.number, 'party', z.party_name, 'date', z.doc_date, 'due', z.due_date, 'ff', z.ff_shipment_id, 'net', round(z.sub_total * coalesce(z.exchange_rate, 1)), 'inr', round(z.total * coalesce(z.exchange_rate, 1)), 'bal', round(z.balance * coalesce(z.exchange_rate, 1))) order by z.doc_date)
      from public.zoho_books_docs z where z.tenant_id = v_t and z.kind in ('invoice', 'bill') and z.removed_at is null and z.status not in ('void', 'draft') and z.doc_date >= v_from), '[]'::jsonb),
    'credits', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'no', coalesce(i.erp_ref, i.invoice_no), 'party', i.party_name, 'date', i.invoice_date, 'net', round(i.total_inr * i.subtotal / nullif(coalesce(i.grand_total, i.total_inr), 0)))) from public.invoices i
      where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind = 'Credit Note' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void') and not coalesce(i.is_test, false) and i.invoice_date >= v_from), '[]'::jsonb),
    'receipts', coalesce((select jsonb_agg(jsonb_build_object('on', r.received_on, 'inr', round(r.amount * case when coalesce(i.currency, 'INR') = 'INR' then 1 else coalesce(i.total_inr / nullif(i.grand_total, 0), 1) end), 'tds', round(coalesce(r.tds_amount, 0)), 'party', i.party_name, 'no', coalesce(i.erp_ref, i.invoice_no)) order by r.received_on)
      from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id where i.tenant_id = v_t and r.voided_at is null and i.deleted_at is null and r.received_on >= v_from), '[]'::jsonb));
end $$;
revoke all on function public.mis_report_data() from public, anon; grant execute on function public.mis_report_data() to authenticated;
