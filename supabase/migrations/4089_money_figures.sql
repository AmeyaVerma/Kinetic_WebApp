-- 4089 (kr/164, January change 39 and the Money page): purchase invoices, Outstanding and the agent SOA net, for Admins of RKS and Kinetic. Nothing stored changes. Undo: 4089_undo.sql
set local lock_timeout = '5s';
do $$ begin
  if exists (select 1 from public._functions_before where migration = 4089) then raise exception '4089 has already been run'; end if;
  if to_regprocedure('public.agent_figures()') is null then raise exception 'Run 4088 first.'; end if;
end $$;

-- p_from: purchase invoices from that month. A purchase invoice is the bill in Zoho; a file uploaded on a booking counts by itself only while Zoho does not have it.
create function public.money_figures(p_from date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._rates_admin(); m0 date := date_trunc('month', p_from)::date; v_today date := (now() at time zone 'Asia/Kolkata')::date; v_out jsonb;
begin
  if m0 is null or m0 < v_today - 1500 then raise exception 'Choose a period in the last four years.' using errcode = 'invalid_parameter_value'; end if;
  with up as materialized (select d.id, d.created_at, d.kind, d.vendor, d.ff_shipment_id ff, d.booking_id nv, d.vendor_invoice_no no, d.file_name, public._purchase_zoho_bill(d) z, public._purchase_read_bill(d) r
                             from public.sales_purchase_docs d where d.tenant_id = v_t and d.removed_at is null),
  zb as (
    select z.zoho_id id, z.number no, z.party_name party, z.doc_date d, z.due_date due, round(z.total * coalesce(nullif(z.exchange_rate, 0), 1), 2) inr, round(z.balance * coalesce(nullif(z.exchange_rate, 0), 1), 2) bal, coalesce(z.ff_shipment_id, u.ff) ff, u.nv,
           coalesce(nullif(u.kind, 'other'), case when z.match_text ~* '(sea|ocean) ?freight' then case when z.match_text ~* 'terminal handling|local charges|liner charges|delivery order' then 'both' else 'freight' end when coalesce(z.ff_shipment_id, u.ff) is not null then 'local' else 'other' end) kind, true z
      from public.zoho_books_docs z left join lateral (select up.* from up where up.z ->> 'id' = z.zoho_id order by up.kind = 'other', up.id limit 1) u on true
     where z.tenant_id = v_t and z.kind = 'bill' and z.removed_at is null and z.status not in ('void', 'draft') and z.doc_date >= m0),
  -- the same invoice uploaded twice counts once
  ub as (select distinct on (coalesce(nullif(public._purchase_tight(up.no), ''), up.id::text)) up.id::text id, coalesce(nullif(btrim(up.no), ''), up.file_name) no, up.vendor party, (up.r ->> 'date')::date d, (up.r ->> 'due')::date due, (up.r ->> 'inr')::numeric inr, (up.r ->> 'bal')::numeric bal, up.ff, up.nv, up.kind, false z
           from up where up.z is null and up.r is not null order by coalesce(nullif(public._purchase_tight(up.no), ''), up.id::text), up.created_at, up.no desc, up.id),
  b as (select * from zb union all select * from ub where ub.d is null or ub.d >= m0)
  select jsonb_build_object('today', v_today,
    'bills', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'no', b.no, 'party', coalesce(nullif(btrim(b.party), ''), 'No vendor name'), 'd', b.d, 'due', b.due, 'inr', b.inr, 'bal', b.bal, 'kind', b.kind, 'z', b.z, 'ff', b.ff, 'nv', b.nv, 'ref', coalesce(s.ref, k.booking_ref)) order by b.d desc nulls last, b.no desc)
         from b left join public.ff_shipments s on s.id = b.ff left join public.bookings k on k.id = b.nv where not public._rks_sister(b.party)), '[]'::jsonb),
    'unread', (select count(*) from up where up.z is null and up.r is null),
    'owed', coalesce((select jsonb_agg(jsonb_build_object('id', o.doc_id, 'no', o.doc_no, 'kind', o.doc_kind, 'z', o.src = 'zoho', 'cid', coalesce(o.party_id, public._party_by_name(v_t, o.party)), 'party', o.party, 'd', o.doc_date, 'due', o.due_date, 'inr', round(o.inr), 'late', o.days_late, 'ff', o.ff_shipment_id, 'nv', o.booking_id) order by o.doc_date, o.doc_no)
         from public._rks_owed(v_t) o where o.part <> 'group'), '[]'::jsonb),
    'kinds', coalesce((select jsonb_object_agg(i.id, case when q.f and q.l then 'Freight and local' when q.f then 'Freight' else 'Local' end)
         from public.invoices i cross join lateral (select coalesce(bool_or(public._is_ocean_line(l.particulars)), false) f, coalesce(bool_or(not public._is_ocean_line(l.particulars)), false) l from public.invoice_lines l where l.invoice_id = i.id) q
        where i.tenant_id = v_t and i.type = 'AR' and i.deleted_at is null and i.invoice_date >= m0 and (q.f or q.l)), '{}'::jsonb))
  into v_out;
  return v_out;
end $$;

-- Agent SOA net = rebate credit less what the agent paid for our prepaid shipments (change 2). A prepaid shipment is one whose MBL is Prepaid: the agent's amounts typed on the SOA for it, else its buy.
-- Months settled with the agent are left out of both sides. NVOCC freight collected by the agent is settled in the NVOCC SOA and is not in here.
create function public.agent_soa_net() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public._rates_admin(); f jsonb := public.agent_figures(); v_usd numeric := (f ->> 'usd')::numeric;
begin
  return (with bk as (select x.*, exists (select 1 from public.soa_months m where m.tenant_id = v_t and m.agent_id = x.agent_id and m.month = date_trunc('month', x.day)::date and m.status = 'Completed') settled from public._rks_soa_bookings(v_t) x where x.left_out is null or x.left_out like 'Already%'),
  cr as (select bk.agent_id::text aid, coalesce(bk.terms is null, false) blank, (r ->> 'rebate')::numeric usd, 0::numeric paid from jsonb_array_elements(f -> 'rows') r join bk on bk.booking_id = (r ->> 'id')::uuid where (r ->> 'rebate')::numeric > 0 and coalesce(bk.terms, '') <> 'Prepaid' and not bk.settled
         union all select p.aid::text, false, (r ->> 'rebate')::numeric, 0 from jsonb_array_elements(f -> 'rows') r join (select distinct z.id, z.aid from public._rates_rows(v_t, null) z where z.nv) p on p.id = (r ->> 'id')::uuid where (r ->> 'rebate')::numeric > 0),
  xt as (select e.agent_id, e.ff_shipment_id, sum(e.amount) usd from public.soa_agent_extras e where e.tenant_id = v_t and e.kind = 'Paid to agent' and e.currency = 'USD' and not exists (select 1 from public.soa_months m where m.tenant_id = v_t and m.agent_id = e.agent_id and m.month = e.month and m.status = 'Completed') group by 1, 2),
  pp as (select bk.agent_id::text aid, false, 0::numeric, q.usd from bk cross join lateral (select sum(r.buy_rate * coalesce(n.n, r.saved_qty, 0) / case when coalesce(r.currency, 'USD') = 'USD' then 1 else v_usd end) usd from public.ff_agent_rates r left join public.rks_booking_box_types(bk.booking_id) n on n.size_type = r.container_type where r.ff_shipment_id = bk.booking_id) q
          where bk.terms = 'Prepaid' and not bk.settled and q.usd > 0 and not exists (select 1 from xt where xt.ff_shipment_id = bk.booking_id)
         union all select xt.agent_id::text, false, 0, xt.usd from xt),
  a as (select * from cr union all select * from pp)
  select jsonb_build_object('credit', coalesce(round(sum(a.usd), 2), 0), 'paid', coalesce(round(sum(a.paid), 2), 0), 'net', coalesce(round(sum(a.usd - a.paid), 2), 0), 'blank', coalesce(round(sum(a.usd) filter (where a.blank), 2), 0),
    'agents', coalesce((select jsonb_agg(to_jsonb(g) order by abs(g.net) desc, g.name) from (select w.aid id, coalesce(y.name, 'No agent') "name", round(sum(w.usd), 2) credit, round(sum(w.paid), 2) paid, round(sum(w.usd - w.paid), 2) net from a w left join public.agents y on y.id::text = w.aid group by w.aid, y.name) g), '[]'::jsonb)) from a);
end $$;

revoke all on function public.money_figures(date), public.agent_soa_net() from public, anon, authenticated;
grant execute on function public.money_figures(date), public.agent_soa_net() to authenticated;
insert into public._functions_before (migration, signature, body) values (4089, '(done)', 'select 1');
notify pgrst, 'reload schema';
