-- A second run stops here and changes nothing; 3643_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3643 and signature = '(done)') then raise exception '3643 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3643 Every Finance page at Kinetic reads NVOCC bookings too (B3), by the switch finance_nvocc. RKS and Fedrex get what they got.
--   _fin_bookings, _fin_lines and the profit row are the source of some 20 Finance functions, so the NVOCC rows are added there and the reports follow by themselves.
--   The money of an NVOCC booking is 3640's, line by line, so Finance, Home and the Company report cannot differ. The month is the month of sailing.
--   Lines of a month without a booking (empty moves) are one row with a made-up id that starts with zeros; _fin_real(id) tells it from a booking, so it is in the profit but in no count of bookings.
--   Company 'kinetic:nvocc' or 'kinetic:freight' gives one part; 'kinetic' gives both.
--   What we owe (cash forecast, payables this week) takes the uploaded line and vendor invoices at Kinetic too, as at RKS.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

create function public._fin_part() returns text language sql stable set search_path to 'public' as $f$ select coalesce(current_setting('app.fin_part', true), '') $f$;
create function public._fin_real(p uuid) returns boolean language sql immutable set search_path to 'public' as $f$ select p is not null and left(p::text, 23) <> '00000000-0000-0000-0000' $f$;
create function public._fin_nv(p_tenant uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$ select public.kl_tenant(p_tenant) and public.feature_on(p_tenant, 'finance_nvocc') $f$;
revoke all on function public._fin_part(), public._fin_real(uuid), public._fin_nv(uuid) from public, anon, authenticated;

select pg_temp.swap(3643, 'public.fin_tenants(text)', $a$  if v_kind not in ('rks',$a$, $b$  perform set_config('app.fin_part', case when split_part(v_kind, ':', 2) in ('freight', 'nvocc') then split_part(v_kind, ':', 2) else '' end, true); -- 3643: one part of Kinetic
  v_kind := case when split_part(v_kind, ':', 2) in ('freight', 'nvocc') then split_part(v_kind, ':', 1) else v_kind end;
  if v_kind not in ('rks',$b$);

select pg_temp.swap(3643, 'public._fin_bookings(uuid[])', $a$   where s.tenant_id = any(p_tenants) and s.deleted_at is null and not coalesce(s.is_test, false)$a$,
$b$   where s.tenant_id = any(p_tenants) and s.deleted_at is null and not coalesce(s.is_test, false) and public._fin_part() <> 'nvocc'
  union all -- 3643: NVOCC bookings, by the month of sailing
  select x.id, x.tenant_id, public.fin_kind(x.tenant_id), x.booking_ref, coalesce(nullif(trim(x.booking_party_name), ''), '—'), 'NVOCC ' || coalesce(x.direction, 'Export'),
         concat(coalesce(nullif(trim(x.pol), ''), '—'), ' → ', coalesce(nullif(trim(x.pod), ''), '—')), g.id, coalesce(ag.name, 'No agent'), z.n, z.teu, public._freight_terms(x.freight_terms) = 'Prepaid',
         ti.d, (x.eta at time zone 'Asia/Kolkata')::date, public._kl_nv_day(x), date_trunc('month', public._kl_nv_day(x))::date, (x.etd at time zone 'Asia/Kolkata')::date, (x.created_at at time zone 'Asia/Kolkata')::date, coalesce(nullif(trim(x.workflow_status), ''), 'Open')
    from public.bookings x
    cross join lateral (select nullif(trim(case when x.direction = 'Import' then x.origin_agent_id else coalesce(x.pod_agent_id::text, x.destination_agent_id) end), '') id) g
    left join public.agents ag on ag.id::text = g.id and ag.tenant_id = x.tenant_id
    left join lateral (select min(i.invoice_date) d from public.invoices i where i.booking_id = x.id and i.type = 'AR' and i.doc_kind = 'Tax Invoice' and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false)
                         and coalesce(i.status, '') not in ('Cancelled', 'Void') and (coalesce(i.status, '') <> 'Draft' or not coalesce(i.made_in_erp, false))) ti on true
    left join lateral (select count(*)::int n, sum(public.ops_teu_factor(coalesce(c.size_group, x.container_type))) t from public.booking_containers c where c.booking_id = x.id and coalesce(c.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking', 'handed_to_import')) c on true
    cross join lateral (select greatest(coalesce(x.container_qty, 0), c.n) n, (coalesce(c.t, 0) + greatest(coalesce(x.container_qty, 0) - c.n, 0) * public.ops_teu_factor(coalesce(nullif(x.container_type, ''), x.size_of_container)))::numeric teu) z
   where x.tenant_id = any(p_tenants) and x.module = 'nvocc' and not coalesce(x.is_test, false) and not coalesce(x.cancelled, false) and not coalesce(x.voided, false) and public._fin_part() <> 'freight' and public._fin_nv(x.tenant_id)$b$);

select pg_temp.swap(3643, 'public._fin_lines(uuid[])', $a$  allx as (select * from docs$a$, $b$  nv as ( -- 3643: the lines of 3640; what the agent collected counts for the booking's customer
    select m.booking_id as bid, t.id as tenant_id, k.kind, m.doc_id, m.doc_no, m.party_id, case when m.doc_kind = 'Agent SOA' and m.side = 'income' then b.booking_customer else m.party end as party, m.day, 'INR'::text as currency, m.inr as amount, null::numeric as qty, m.label as detail
      from (select t.id from public.tenants t where t.id = any(p_tenants) and public._fin_nv(t.id)) t cross join lateral public._kl_nv_money(t.id) m join b on b.booking_id = m.booking_id
      cross join lateral (values (case m.side when 'income' then 'revenue' else 'cost' end), ('proforma')) k(kind) where k.kind <> 'proforma' or m.doc_kind = 'Proforma'
    union all
    select c.booking_id, b.tenant_id, case c.type when 'sell' then 'est_sell' else 'est_buy' end, c.id, c.charge_name, null::uuid, b.agent, coalesce(b.profit_day, b.made), coalesce(c.currency, 'INR'), c.amount, null::numeric, c.charge_name
      from public.booking_charges c join b on b.booking_id = c.booking_id where c.charge_name not ilike '%rebate%'),
  allx as (select * from nv union all select * from docs$b$);

select pg_temp.swap(3643, 'public._fin_core_fin_booking_profit(text,date,date,uuid)',
  $a$select s.tenant_id into v_one from public.ff_shipments s where s.id = p_booking;$a$, $b$select s.tenant_id into v_one from public.ff_shipments s where s.id = p_booking;
    if v_one is null then select x.tenant_id into v_one from public.bookings x where x.id = p_booking and x.module = 'nvocc' and public._fin_nv(x.tenant_id); end if;
    perform set_config('app.fin_part', '', true);$b$,
  $a$  party as ($a$, $b$  np as materialized (select n.*, t.id tn from public.tenants t cross join lateral public._kl_nv_profit_all(t.id, p_booking) n where t.id = any(v_t) and public._fin_nv(t.id) and public._fin_part() <> 'freight'), -- 3643
  party as ($b$,
  $a$         case when not public.feature_on(b.tenant_id, 'freight_profit') then$a$, $b$         case when np.booking_id is not null then case when cardinality(np.missing) = 0
                then public.fin_m(np.profit, np.profit / nullif(public.fin_rate(b.tenant_id, 'USD', b.profit_day), 0), 0, 0) || jsonb_build_object('on', np.income, 'open', 0)
                else public.fin_m(0, 0, 0, 0) || jsonb_build_object('on', 0, 'open', 1, 'missing', array_to_string(np.missing, ', ')) end
              when not public.feature_on(b.tenant_id, 'freight_profit') then$b$,
  $a$    left join rp on rp.booking_id = b.booking_id$a$, $b$    left join rp on rp.booking_id = b.booking_id
    left join np on np.booking_id = b.booking_id$b$,
  $a$   where p_booking is not null or a.booking_id is not null
   order by b.profit_month, b.ref;$a$, $b$   where p_booking is not null or a.booking_id is not null
  union all -- 3643: lines of the month without a booking
  select ('00000000-0000-0000-0000-' || left(md5(n.tn::text || n.booking_ref || n.month::text), 12))::uuid, n.booking_ref, n.tn, public.fin_kind(n.tn), n.month, n.booking_ref, null, n.booking_ref, 'No booking', '—', null, 'No booking', 0, 0, null,
         z.m, z.m, z.m, z.m, public.fin_m(n.income, n.income / x.r, 0, 0), public.fin_m(n.cost, n.cost / x.r, 0, 0),
         case when cardinality(n.missing) = 0 then public.fin_m(n.profit, n.profit / x.r, 0, 0) || jsonb_build_object('on', n.income, 'open', 0) else public.fin_m(0, 0, 0, 0) || jsonb_build_object('on', 0, 'open', 0, 'missing', array_to_string(n.missing, ', ')) end,
         true, z.m, 0, z.m, z.m, z.m, z.m, z.m
    from np n cross join lateral (select public.fin_m(0, 0, 0, 0) m) z cross join lateral (select nullif(public.fin_rate(n.tn, 'USD', n.month), 0) r) x
   where n.booking_id is null and p_booking is null and (p_from is null or n.month >= date_trunc('month', p_from)::date) and (p_to is null or n.month <= date_trunc('month', p_to)::date)
   order by 5, 2;$b$);

-- the counts of bookings leave those lines out; faults are looked for on bookings only
select pg_temp.swap(3643, 'public._fin_core_fin_profit_by_month(text,date,date)', $a$select r.profit_month, count(*)::int$a$, $b$select r.profit_month, (count(*) filter (where public._fin_real(r.booking_id)))::int$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_company_pnl(text,date,date)', $a$r.profit_month, count(*)::int$a$, $b$r.profit_month, (count(*) filter (where public._fin_real(r.booking_id)))::int$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_agent_profit(text,date,date)', $a$min(r.agent), count(*)::int$a$, $b$min(r.agent), (count(*) filter (where public._fin_real(r.booking_id)))::int$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_sales(text,date,date,text)', $a$else r.agent end, count(*)::int$a$, $b$else r.agent end, (count(*) filter (where public._fin_real(r.booking_id)))::int$b$,
  $a$select x.party, count(distinct x.booking_id)::int$a$, $b$select x.party, (count(distinct x.booking_id) filter (where public._fin_real(x.booking_id)))::int$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_customer_profit(text,date,date)', $a$count(distinct x.booking_id)::int as n$a$, $b$(count(distinct x.booking_id) filter (where public._fin_real(x.booking_id)))::int as n$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_leakage(text,date,date)', $a$with bp as (select * from public._fin_core_fin_booking_profit(p_company, p_from, p_to))$a$, $b$with bp as (select * from public._fin_core_fin_booking_profit(p_company, p_from, p_to) q where public._fin_real(q.booking_id))$b$);

-- exchange gain or loss: the NVOCC booking of a dollar invoice
select pg_temp.swap(3643, 'public._fin_fx(uuid[])', $a$  select i.ff_shipment_id, i.tenant_id, coalesce(nullif(trim(i.party_name)$a$, $b$  select case when public._fin_nv(i.tenant_id) then coalesce(i.ff_shipment_id, i.booking_id) else i.ff_shipment_id end, i.tenant_id, coalesce(nullif(trim(i.party_name)$b$);
select pg_temp.swap(3643, 'public._fin_core_fin_fx_gain_loss(text,date,date)', $a$select f.booking_id, s.ref,$a$, $b$select f.booking_id, coalesce(s.ref, n.booking_ref),$b$,
  $a$    left join public.ff_shipments s on s.id = f.booking_id$a$, $b$    left join public.ff_shipments s on s.id = f.booking_id left join public.bookings n on n.id = f.booking_id$b$,
  $a$and not coalesce(s.is_test, false)))$a$, $b$and not coalesce(s.is_test, false))) and (public._fin_part() = '' or (n.id is not null) = (public._fin_part() = 'nvocc'))$b$,
  $a$group by f.booking_id, s.ref,$a$, $b$group by f.booking_id, coalesce(s.ref, n.booking_ref),$b$);

-- what we owe
select pg_temp.swap(3643, 'public._fin_core_fin_open_payables(text,date)',
  $a$   where v.tenant_id = any(v_t) and not public.is_rks_tenant(v.tenant_id)$a$, $b$   where v.tenant_id = any(v_t) and not public.is_rks_tenant(v.tenant_id) and public._fin_part() <> 'nvocc'$b$,
  $a$select md5(t.id::text || ':payable:' || o.doc_id)::uuid, o.ff_shipment_id, s.ref,$a$, $b$select md5(t.id::text || ':payable:' || o.doc_id)::uuid, coalesce(o.ff_shipment_id, n.id), coalesce(s.ref, n.booking_ref),$b$,
  $a$public._rks_payable(t.id) o left join public.ff_shipments s on s.id = o.ff_shipment_id
   where t.id = any(v_t) and public.is_rks_tenant(t.id)$a$, $b$public._rks_payable(t.id) o left join public.ff_shipments s on s.id = o.ff_shipment_id
    left join public.sales_purchase_docs pd on o.src = 'erp' and public._fin_nv(t.id) and pd.id::text = o.doc_id left join public.bookings n on n.id = pd.booking_id
   where t.id = any(v_t) and (public.is_rks_tenant(t.id) or public._fin_nv(t.id)) and (public._fin_part() = '' or (o.ff_shipment_id is null) = (public._fin_part() = 'nvocc'))$b$);
-- what agents still owe on their statements, on the agent's scorecard
select pg_temp.swap(3643, 'public._fin_core_fin_agent_scorecard(text,date,date)', $a$     group by m.agent_id)$a$, $b$     group by m.agent_id),
  ks as ( -- 3643: the NVOCC statements
    select e.agent_id::text as agent_id, public.fin_m_sum(public.fin_m(q.o * q.r, q.o * q.r / nullif(q.u, 0), case when e.currency = 'USD' then q.o else 0 end, case when q.r is null then 1 else 0 end)) as open_m
      from public.kl_settlements e cross join lateral (select public._kl_settlement_open(e.id) o, public._kl_fx_near(e.tenant_id, e.currency, e.month) r, public._kl_fx_near(e.tenant_id, 'USD', e.month) u) q
     where e.tenant_id = any(public.fin_tenants(p_company)) and public._fin_nv(e.tenant_id) and public._fin_part() <> 'freight' and e.status in ('sent', 'finalised') and q.o <> 0 group by 1)$b$,
  $a$coalesce(soa.open_m, public.fin_m(0, 0, 0, 0)), soa.days$a$, $b$case when ks.open_m is null then coalesce(soa.open_m, public.fin_m(0, 0, 0, 0)) else public.fin_m_add(ks.open_m, coalesce(soa.open_m, public.fin_m(0, 0, 0, 0))) end, soa.days$b$,
  $a$    from a left join soa on soa.agent_id = a.agent_id$a$, $b$    from a left join soa on soa.agent_id = a.agent_id left join ks on ks.agent_id = a.agent_id$b$);

insert into public._functions_before (migration, signature, body) values (3643, '(done)', 'select 1');
notify pgrst, 'reload schema';
