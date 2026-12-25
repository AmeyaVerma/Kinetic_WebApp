-- 2280 (20 Dec 2026, Ameya): "the line's payment usd charges are all ocean freight, the inr are locals here, use that info, scan the
-- purchase invoices yourself". Line bills come from Zoho (charges in INR, freight converted from USD). The sync now reads each bill's
-- lines and its attached PDF, and marks every line USD (ocean freight) or INR (locals). Finance > Line freight shows, per booking,
-- the line's freight beside the freight buy entered, so the real freight profit shows. Admin only.
--
-- What changes (nothing is written to Zoho; nothing old is changed)
--  * zoho_bill_reads: one row per Zoho bill read for its lines (when, the USD rate found, whether its PDF could be read).
--  * zoho_bill_lines: the bill's lines as Zoho has them, with the currency found for each:
--      note: the line's own text says USD ("1Cont. X 130 X 93.55", "USD 650");  pdf: the attached line invoice shows USD or INR on
--      that charge's row;  bill: the whole bill is in USD;  name: nothing said, but the charge is plainly freight ("Ocean freight",
--      "Sea freight"), so USD is a guess;  none: nothing found, counted as locals.
--    An Admin can turn any line to Freight or Locals by hand (manual_kind); that is kept when the bill is read again.
--  * zoho_bill_lines_need / _pending / _ingest: what the sync reads next (bills linked to a booking first) and how it saves.
--    zoho_books_run_start also starts a run while bills wait for their lines, and gives the sync lines_per_run (config, default 10).
--  * fin_line_freight (per booking), fin_line_freight_lines (one booking's bill lines), fin_line_freight_set (Freight/Locals by hand):
--    Admin only. Only bills linked to a booking count (Order Number or a person's link), as everywhere else.
--      expected line freight = Payable to line (collect; Buy when it is blank), Buy (prepaid)
--      actual buy            = line freight − rebate received + rebate paid (collect), line freight (prepaid)
--      actual freight profit = Sell − actual buy − Incentive (2270; 0 before it), shown only once a line bill has freight on it.
--    All in USD at the booking request date's rate (same as the rates card); a freight line's own USD figure is used when found.
begin;

create table if not exists public.zoho_bill_reads (
  tenant_id uuid not null,
  zoho_id text not null,
  modified text,
  fx numeric,
  pdf text not null default 'none' check (pdf in ('read', 'no_text', 'not_pdf', 'none', 'error')),
  read_at timestamptz not null default now(),
  primary key (tenant_id, zoho_id)
);
create table if not exists public.zoho_bill_lines (
  tenant_id uuid not null,
  zoho_id text not null,
  line_no int not null,
  name text not null default '',
  description text,
  amount numeric not null default 0,
  currency text check (currency in ('USD', 'INR')),
  usd numeric,
  how text not null default 'none' check (how in ('note', 'pdf', 'bill', 'name', 'none')),
  manual_kind text check (manual_kind in ('freight', 'local')),
  set_by uuid,
  set_at timestamptz,
  primary key (tenant_id, zoho_id, line_no)
);
alter table public.zoho_bill_reads enable row level security;
alter table public.zoho_bill_lines enable row level security;
revoke all on public.zoho_bill_reads, public.zoho_bill_lines from anon, authenticated;
comment on table public.zoho_bill_lines is '2280: Zoho bill lines with the currency found (USD = ocean freight, INR = locals, Ameya 20 Dec). Read through fin_line_freight* only.';

-- freight or locals for one line
create or replace function public.zoho_bill_line_kind(p_currency text, p_manual text) returns text
language sql immutable set search_path to 'public' as $$
  select coalesce(p_manual, case when p_currency = 'USD' then 'freight' else 'local' end)
$$;

-- bills waiting for their lines: never read, or changed in Zoho since
create or replace function public.zoho_bill_lines_pending(p_tenant uuid) returns integer
language sql stable security definer set search_path to 'public' as $$
  select count(*)::int from public.zoho_books_docs d
   left join public.zoho_bill_reads r on r.tenant_id = d.tenant_id and r.zoho_id = d.zoho_id
   where d.tenant_id = p_tenant and d.kind = 'bill' and d.removed_at is null and coalesce(d.status, '') not in ('void', 'draft')
     and (r.zoho_id is null or r.modified is distinct from d.last_modified)
$$;

create or replace function public.zoho_bill_lines_need(p_tenant uuid, p_limit integer) returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(n.zoho_id), '[]'::jsonb) from (
    select d.zoho_id from public.zoho_books_docs d
      left join public.zoho_bill_reads r on r.tenant_id = d.tenant_id and r.zoho_id = d.zoho_id
     where d.tenant_id = p_tenant and d.kind = 'bill' and d.removed_at is null and coalesce(d.status, '') not in ('void', 'draft')
       and (r.zoho_id is null or r.modified is distinct from d.last_modified)
     order by (d.ff_shipment_id is not null) desc, d.doc_date desc nulls last, d.zoho_id
     limit greatest(coalesce(p_limit, 0), 0)) n
$$;

-- p_bills: [{zoho_id, modified, fx, pdf, lines: [{line_no, name, description, amount, currency, usd, how}]}]
create or replace function public.zoho_bill_lines_ingest(p_tenant uuid, p_bills jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare b jsonb; n int := 0; v_id text;
begin
  for b in select * from jsonb_array_elements(coalesce(p_bills, '[]'::jsonb)) loop
    v_id := nullif(b->>'zoho_id', '');
    if v_id is null or not exists (select 1 from public.zoho_books_docs d where d.tenant_id = p_tenant and d.kind = 'bill' and d.zoho_id = v_id) then continue; end if;
    -- a line set by hand keeps its choice while it is the same charge
    create temp table if not exists _keep (line_no int, name text, manual_kind text, set_by uuid, set_at timestamptz) on commit drop;
    delete from _keep where true;
    insert into _keep select l.line_no, l.name, l.manual_kind, l.set_by, l.set_at from public.zoho_bill_lines l
     where l.tenant_id = p_tenant and l.zoho_id = v_id and l.manual_kind is not null;
    delete from public.zoho_bill_lines where tenant_id = p_tenant and zoho_id = v_id;
    insert into public.zoho_bill_lines (tenant_id, zoho_id, line_no, name, description, amount, currency, usd, how, manual_kind, set_by, set_at)
    select p_tenant, v_id, (e->>'line_no')::int, coalesce(e->>'name', ''), nullif(e->>'description', ''), coalesce(nullif(e->>'amount', '')::numeric, 0),
           case when e->>'currency' in ('USD', 'INR') then e->>'currency' end, nullif(e->>'usd', '')::numeric,
           case when e->>'how' in ('note', 'pdf', 'bill', 'name', 'none') then e->>'how' else 'none' end,
           k.manual_kind, k.set_by, k.set_at
      from jsonb_array_elements(coalesce(b->'lines', '[]'::jsonb)) e
      left join _keep k on k.line_no = (e->>'line_no')::int and k.name = coalesce(e->>'name', '')
     where (e->>'line_no') ~ '^[0-9]+$'
    on conflict (tenant_id, zoho_id, line_no) do nothing;
    insert into public.zoho_bill_reads (tenant_id, zoho_id, modified, fx, pdf, read_at)
    values (p_tenant, v_id, nullif(b->>'modified', ''), nullif(b->>'fx', '')::numeric,
            case when b->>'pdf' in ('read', 'no_text', 'not_pdf', 'none', 'error') then b->>'pdf' else 'none' end, now())
    on conflict (tenant_id, zoho_id) do update set modified = excluded.modified, fx = excluded.fx, pdf = excluded.pdf, read_at = now();
    n := n + 1;
  end loop;
  return jsonb_build_object('bills_split', n);
end $$;
revoke all on function public.zoho_bill_lines_pending(uuid), public.zoho_bill_lines_need(uuid, integer), public.zoho_bill_lines_ingest(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_bill_lines_pending(uuid), public.zoho_bill_lines_need(uuid, integer), public.zoho_bill_lines_ingest(uuid, jsonb) to service_role;

-- the run starts while bills wait for their lines too, and says how many to read
create or replace function pg_temp.patch_fn(p_fn regprocedure, p_old text, p_new text, p_times int) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn); n int;
begin
  n := (length(d) - length(replace(d, p_old, ''))) / greatest(length(p_old), 1);
  if n <> p_times then raise exception '2280: % has % match(es) of the text to change, expected %', p_fn, n, p_times; end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.patch_fn('public.zoho_books_run_start(uuid, boolean)'::regprocedure,
  $o$if v_kind = 'detail' and public.zoho_books_detail_pending(p_tenant) = 0 then return null; end if;$o$,
  $n$if v_kind = 'detail' and public.zoho_books_detail_pending(p_tenant) = 0 and public.zoho_bill_lines_pending(p_tenant) = 0 /*2280*/ then return null; end if;$n$, 1);
select pg_temp.patch_fn('public.zoho_books_run_start(uuid, boolean)'::regprocedure,
  $o$'detail_per_run', public.zoho_books_cfg('detail_per_run', '50')::int,$o$,
  $n$'detail_per_run', public.zoho_books_cfg('detail_per_run', '50')::int, 'lines_per_run', public.zoho_books_cfg('lines_per_run', '10')::int /*2280*/,$n$, 1);

-- Admin only (not the Zoho viewers: this is margin)
create or replace function public._line_freight_admin() returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or auth.uid() is null or not public.is_company_admin(v_t) or not public.zoho_books_tenant_on(v_t) then
    raise exception 'Line freight is for Admins only.' using errcode = 'insufficient_privilege';
  end if;
  return v_t;
end $$;

-- the lines of every bill linked to a booking, with freight/locals, in INR and USD
create or replace function public._line_freight_rows(p_tenant uuid) returns table (
  booking_id uuid, zoho_id text, bill_no text, party text, bill_date date, pdf text, line_no int, name text, description text,
  amount_inr numeric, usd numeric, currency text, how text, kind text, manual boolean)
language sql stable security definer set search_path to 'public' as $$
  select z.ff_shipment_id, z.zoho_id, coalesce(nullif(z.number, ''), z.zoho_id), coalesce(nullif(trim(z.party_name), ''), 'Unknown'), z.doc_date,
         coalesce(r.pdf, 'unread'), l.line_no, l.name, l.description,
         case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then l.amount else l.amount * coalesce(nullif(z.exchange_rate, 0), 1) end,
         coalesce(l.usd, case when coalesce(nullif(z.currency, ''), 'INR') = 'USD' then l.amount end,
                  case when coalesce(r.fx, u.rate) > 0 then
                    (case when coalesce(nullif(z.currency, ''), 'INR') = 'INR' then l.amount else l.amount * coalesce(nullif(z.exchange_rate, 0), 1) end) / coalesce(r.fx, u.rate) end),
         l.currency, l.how, public.zoho_bill_line_kind(l.currency, l.manual_kind), l.manual_kind is not null
    from public.zoho_books_docs z
    left join public.zoho_bill_reads r on r.tenant_id = z.tenant_id and r.zoho_id = z.zoho_id
    left join public.zoho_bill_lines l on l.tenant_id = z.tenant_id and l.zoho_id = z.zoho_id
    left join lateral (select x.rate from public.usd_rate_on(public.booking_request_date(z.ff_shipment_id)) x) u on true
   where z.tenant_id = p_tenant and z.kind = 'bill' and z.ff_shipment_id is not null and z.removed_at is null
     and z.match_state in ('auto', 'picked') and coalesce(z.match_on, '') <> 'ERP' and coalesce(z.status, '') not in ('void', 'draft')
$$;
revoke all on function public._line_freight_rows(uuid), public._line_freight_admin() from public, anon, authenticated;

create or replace function public.fin_line_freight(p_from date, p_to date, p_booking uuid default null) returns table (
  booking_id uuid, ref text, profit_month date, agent text, prepaid boolean, containers integer, fx numeric,
  sell_usd numeric, buy_usd numeric, paid_usd numeric, rebate_in_usd numeric, rebate_out_usd numeric, incentive_usd numeric,
  est_profit_usd numeric, expected_freight_usd numeric, line_freight_usd numeric, line_freight_inr numeric, locals_inr numeric,
  freight_diff_usd numeric, actual_buy_usd numeric, actual_profit_usd numeric, bills integer, bills_unread integer, lines_guessed integer, unconverted boolean)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public._line_freight_admin(); v_inc boolean;
begin
  v_inc := exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ff_agent_rates' and column_name = 'incentive_rate');
  return query
  with b as (
    select x.* from public._fin_bookings(array[v_t]) x
     where (p_booking is not null and x.booking_id = p_booking)
        or (p_booking is null and (p_from is null or coalesce(x.profit_month, date_trunc('month', x.made)::date) >= date_trunc('month', p_from)::date)
                              and (p_to is null or coalesce(x.profit_month, date_trunc('month', x.made)::date) <= date_trunc('month', p_to)::date))),
  fxr as (select b.booking_id, (select u.rate from public.usd_rate_on(public.booking_request_date(b.booking_id)) u) as rate from b),
  rt as (
    select r.ff_shipment_id as bid,
           sum(q.n * r.sell_rate * c.k) as sell, sum(q.n * r.buy_rate * c.k) as buy,
           sum(q.n * coalesce(r.line_paid_rate, case when r.rebate_rate > 0 then r.buy_rate + r.rebate_rate end) * c.k) as paid,
           sum(case when r.rebate_direction = 'to' then 0 else q.n * greatest(r.rebate_rate, 0) * c.k end) as reb_in,
           sum(case when r.rebate_direction = 'to' then q.n * greatest(r.rebate_rate, 0) * c.k else 0 end) as reb_out,
           sum(q.n * (case when v_inc then coalesce((to_jsonb(r)->>'incentive_rate')::numeric, 0) else 0 end) * c.k) as inc,
           bool_or(r.currency = 'INR' and c.k is null) as unconv
      from public.ff_agent_rates r
      join b on b.booking_id = r.ff_shipment_id
      join fxr on fxr.booking_id = r.ff_shipment_id
      cross join lateral (select coalesce(nullif((select count(*) from public.ff_containers c where c.ff_shipment_id = r.ff_shipment_id and c.size_type = r.container_type), 0),
                                          r.saved_qty, 0)::numeric as n) q
      cross join lateral (select case when r.currency = 'USD' then 1::numeric when fxr.rate > 0 then 1 / fxr.rate end as k) c
     group by r.ff_shipment_id),
  lr as (select x.* from public._line_freight_rows(v_t) x where x.booking_id in (select b.booking_id from b)),
  -- a bill counts as not read when no line got its currency from the bill itself or its line text, and its PDF was not read
  lb as (select lr.booking_id as bid, lr.zoho_id, bool_and(lr.pdf <> 'read' and coalesce(lr.how, 'none') not in ('note', 'bill')) as unread
           from lr group by lr.booking_id, lr.zoho_id),
  ln as (
    select lr.booking_id as bid,
           sum(lr.usd) filter (where lr.kind = 'freight') as fr_usd, sum(lr.amount_inr) filter (where lr.kind = 'freight') as fr_inr,
           sum(lr.amount_inr) filter (where lr.kind = 'local') as loc_inr,
           count(distinct lr.zoho_id)::int as bills,
           (select count(*)::int from lb where lb.bid = lr.booking_id and lb.unread) as unread,
           count(*) filter (where lr.how = 'name' and not lr.manual)::int as guessed
      from lr group by lr.booking_id)
  select b.booking_id, b.ref, coalesce(b.profit_month, date_trunc('month', b.made)::date), b.agent, b.prepaid, b.containers, fxr.rate,
         round(rt.sell, 2), round(rt.buy, 2), case when b.prepaid then null else round(rt.paid, 2) end,
         case when b.prepaid then 0 else round(coalesce(rt.reb_in, 0), 2) end, case when b.prepaid then 0 else round(coalesce(rt.reb_out, 0), 2) end,
         round(coalesce(rt.inc, 0), 2),
         round(coalesce(rt.sell, 0) - coalesce(rt.buy, 0) - coalesce(rt.inc, 0), 2),
         round(case when b.prepaid then rt.buy else coalesce(rt.paid, rt.buy) end, 2),
         round(ln.fr_usd, 2), round(ln.fr_inr, 2), round(ln.loc_inr, 2),
         case when coalesce(ln.fr_usd, 0) > 0 then round(ln.fr_usd - case when b.prepaid then coalesce(rt.buy, 0) else coalesce(rt.paid, rt.buy, 0) end, 2) end,
         case when coalesce(ln.fr_usd, 0) > 0 then round(ln.fr_usd - case when b.prepaid then 0 else coalesce(rt.reb_in, 0) - coalesce(rt.reb_out, 0) end, 2) end,
         case when coalesce(ln.fr_usd, 0) > 0 then round(coalesce(rt.sell, 0) - (ln.fr_usd - case when b.prepaid then 0 else coalesce(rt.reb_in, 0) - coalesce(rt.reb_out, 0) end) - coalesce(rt.inc, 0), 2) end,
         coalesce(ln.bills, 0), coalesce(ln.unread, 0), coalesce(ln.guessed, 0), coalesce(rt.unconv, false)
    from b
    join fxr on fxr.booking_id = b.booking_id
    left join rt on rt.bid = b.booking_id
    left join ln on ln.bid = b.booking_id
   where p_booking is not null or rt.bid is not null or ln.bid is not null
   order by coalesce(b.profit_month, date_trunc('month', b.made)::date) desc, b.ref;
end $$;

create or replace function public.fin_line_freight_lines(p_booking uuid) returns table (
  zoho_id text, bill_no text, party text, bill_date date, pdf text, line_no int, name text, description text,
  amount_inr numeric, usd numeric, currency text, how text, kind text, manual boolean)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
declare v_t uuid := public._line_freight_admin();
begin
  return query select x.zoho_id, x.bill_no, x.party, x.bill_date, x.pdf, x.line_no, x.name, x.description, round(x.amount_inr, 2), round(x.usd, 2),
                      x.currency, x.how, x.kind, x.manual
                 from public._line_freight_rows(v_t) x where x.booking_id = p_booking
                order by x.bill_date nulls last, x.bill_no, x.line_no nulls first;
end $$;

-- an Admin turns one line to Freight or Locals (null = back to what the bill shows)
create or replace function public.fin_line_freight_set(p_zoho_id text, p_line_no integer, p_kind text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._line_freight_admin();
begin
  if p_kind is not null and p_kind not in ('freight', 'local') then raise exception 'Pick Freight or Locals.' using errcode = 'check_violation'; end if;
  update public.zoho_bill_lines set manual_kind = p_kind, set_by = case when p_kind is null then null else auth.uid() end, set_at = case when p_kind is null then null else now() end
   where tenant_id = v_t and zoho_id = p_zoho_id and line_no = p_line_no;
  if not found then raise exception 'That bill line was not found.' using errcode = 'no_data_found'; end if;
end $$;

revoke all on function public.fin_line_freight(date, date, uuid), public.fin_line_freight_lines(uuid), public.fin_line_freight_set(text, integer, text) from public, anon;
grant execute on function public.fin_line_freight(date, date, uuid), public.fin_line_freight_lines(uuid), public.fin_line_freight_set(text, integer, text) to authenticated;

commit;
