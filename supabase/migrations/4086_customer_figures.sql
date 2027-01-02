-- 4086 (kr/161): the Customers page, the customer scorecard, and the credit limit and credit days per customer. January 2027 document, changes 18, 19, 20, 22, 23, 32 and 40.
-- RKS and Kinetic, Admins only. The page reads company_figures (4083) beside this. Needs 4084 (admin_figures). Undo: 4086_undo.sql.
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4086) then raise exception '4086 has already been run'; end if;
  if not exists (select 1 from public._functions_before where migration = 4084) then raise exception 'Run 4084 first'; end if;
end $$;

-- the credit limit stands with the other figures an Admin types: in rupees, one per customer (scope = the party). It marks a customer and stops nothing.
alter table public.admin_figures drop constraint admin_figures_key_check;
alter table public.admin_figures add constraint admin_figures_key_check check (key in ('target_margin', 'margin_floor', 'target_teu', 'target_profit', 'target_customer_teu', 'credit_limit'));

-- A customer written on an invoice that carries no link (Zoho's own, older ones): the one party of the company with exactly that name.
create function public._party_by_name(p_t uuid, p_name text) returns uuid language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then (array_agg(y.id))[1] end from public.parties y
   where y.tenant_id = p_t and y.merged_into is null and public._purchase_tight(p_name) <> '' and public._purchase_tight(p_name) in (public._purchase_tight(y.display_name), public._purchase_tight(y.legal_name)) $$;

create function public.customer_figures(p_from date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._rates_admin(); m0 date := date_trunc('month', p_from)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_out jsonb;
begin
  if m0 is null or m0 < v_today - 1500 then raise exception 'Choose a period in the last four years.' using errcode = 'invalid_parameter_value'; end if;
  with r as (select r.invoice_id, max(r.received_on) paid from public.invoice_receipts r join public.invoices i on i.id = r.invoice_id where i.tenant_id = v_t and r.voided_at is null group by 1),
  -- an invoice counts once it is paid in full, on the day its last money came in. It was asked for on the day of its proforma, or of the invoice itself when that is earlier
  pays as (
    select i.id, coalesce(nullif(i.erp_ref, ''), nullif(i.invoice_no, ''), '—') no, coalesce(i.party_id, public._party_by_name(v_t, i.party_name)) cid, coalesce(nullif(btrim(i.party_name), ''), 'No customer name') party,
           least(i.invoice_date, case when i.proforma_no is not null then (i.created_at at time zone 'Asia/Kolkata')::date end) asked, coalesce(r.paid, (i.paid_at at time zone 'Asia/Kolkata')::date) paid,
           coalesce(i.ff_shipment_id, i.booking_id) bk, i.booking_id is not null and i.ff_shipment_id is null nv
      from public.invoices i left join r on r.invoice_id = i.id
     where i.tenant_id = v_t and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft')
       and i.paid_at is not null and not public._rks_sister(i.party_name)),
  bk as (select b.booking_id, b.nv, b.closed_on from public._book_profit(v_t) b),
  inc as (
    select bk.booking_id id, bk.nv, coalesce(s.ref, k.booking_ref) ref, coalesce(s.booking_party_id::text, k.booking_party_id) cid, coalesce(nullif(btrim(y.display_name), ''), nullif(btrim(coalesce(s.customer_name, k.booking_party_name)), ''), 'Customer not set') customer,
           d.currency cur, d.amount amt, bk.closed_on closed, p.paid_on, p.how, p.amount paid
      from bk left join public.ff_shipments s on s.id = bk.booking_id and not bk.nv left join public.bookings k on k.id = bk.booking_id and bk.nv
      cross join lateral public._incentive_due(s.id, k.id) d left join public.parties y on y.id::text = coalesce(s.booking_party_id::text, k.booking_party_id)
      left join public.incentive_payments p on p.undone_at is null and (p.ff_shipment_id = s.id or p.booking_id = k.id)
     where d.amount > 0),
  owed as (select o.*, coalesce(o.party_id, public._party_by_name(v_t, o.party)) cid from public._rks_owed(v_t) o where o.part <> 'group'),
  -- customers whose terms can be shown: whoever has a booking, owes something, or has terms typed
  who as (select distinct x.id from (select coalesce(s.booking_party_id::text, k.booking_party_id) id from bk left join public.ff_shipments s on s.id = bk.booking_id left join public.bookings k on k.id = bk.booking_id
            union all select owed.cid::text from owed union all select a.scope from public.admin_figures a where a.tenant_id = v_t and a.key = 'credit_limit') x where x.id is not null)
  select jsonb_build_object('today', v_today,
    'pays', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'no', q.no, 'cid', q.cid, 'party', q.party, 'asked', q.asked, 'paid', q.paid, 'days', greatest(q.paid - q.asked, 0), 'bk', q.bk, 'nv', q.nv) order by q.paid desc, q.no desc) from pays q where q.paid >= m0), '[]'::jsonb),
    'incentives', coalesce((select jsonb_agg(to_jsonb(inc) order by inc.closed desc nulls last, inc.ref desc) from inc), '[]'::jsonb),
    'enquiries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'no', e.enquiry_no, 'd', e.enquiry_date, 'cid', coalesce(e.customer_party_id, public._party_by_name(v_t, e.customer_name)), 'customer', e.customer_name, 'pol', coalesce(e.pol, ''), 'pod', coalesce(e.pod, ''), 'fpod', coalesce(e.fpod, ''), 'agent', e.agent_name,
         'status', e.status, 'reason', e.loss_reason, 'note', e.loss_note, 'rate', e.quoted_rate, 'cur', e.quoted_currency, 'wanted', e.wanted_rate, 'boxes', e.containers) order by e.enquiry_date desc, e.enquiry_no desc) from public.enquiries e where e.tenant_id = v_t and e.enquiry_date >= m0), '[]'::jsonb),
    'owed', coalesce((select jsonb_agg(jsonb_build_object('id', o.doc_id, 'no', o.doc_no, 'kind', o.doc_kind, 'z', o.src = 'zoho', 'cid', o.cid, 'party', o.party, 'd', o.doc_date, 'due', o.due_date, 'inr', round(o.inr), 'late', o.days_late, 'ff', o.ff_shipment_id, 'nv', o.booking_id) order by o.days_late desc, o.doc_no) from owed o), '[]'::jsonb),
    'terms', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.display_name, 'limit', a.value, 'days', public.party_credit_days(y.id), 'by', a.set_by_name, 'at', a.set_at) order by y.display_name)
        from who join public.parties y on y.id::text = who.id and y.tenant_id = v_t left join public.admin_figures a on a.tenant_id = v_t and a.key = 'credit_limit' and a.scope = y.id::text where not public._rks_sister(y.display_name)), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;

-- p_rows [{party, limit, days}]: all or none. An empty limit or empty days takes it away. The days are the customer's own credit days, which also set the due date of new invoices.
create function public.customer_terms_save(p_rows jsonb) returns integer language plpgsql security definer set search_path = public as $$
declare v_t uuid := public._rates_admin(); x jsonb; v_p public.parties; v_limit numeric; v_days numeric; n int := 0;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'Nothing was changed.' using errcode = 'invalid_parameter_value'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    select * into v_p from public.parties y where y.id::text = x ->> 'party' and y.tenant_id = v_t;
    if not found then raise exception 'This customer does not exist in the master.' using errcode = 'no_data_found'; end if;
    v_limit := nullif(x ->> 'limit', '')::numeric; v_days := nullif(x ->> 'days', '')::numeric;
    if v_limit < 0 then raise exception 'The credit limit of % cannot be less than zero.', v_p.display_name using errcode = 'check_violation'; end if;
    if v_days < 0 or v_days > 365 or v_days <> trunc(v_days) then raise exception 'The credit days of % must be a whole number from 0 to 365.', v_p.display_name using errcode = 'check_violation'; end if;
    perform public.admin_figure_save('credit_limit', v_p.id::text, v_limit);
    if v_p.credit_limit_days is distinct from v_days::int then update public.parties set credit_limit_days = v_days::int where id = v_p.id; end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public._party_by_name(uuid, text), public.customer_figures(date), public.customer_terms_save(jsonb) from public, anon, authenticated;
grant execute on function public.customer_figures(date), public.customer_terms_save(jsonb) to authenticated;
insert into public._functions_before (migration, signature, body) values (4086, '(done)', 'select 1');
notify pgrst, 'reload schema';
