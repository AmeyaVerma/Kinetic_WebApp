set local session_replication_role = replica;
insert into public.ff_containers (tenant_id, ff_shipment_id, container_no, size_type)
select s.tenant_id, s.id, 'TST'||g, t from public.ff_shipments s, (values
 ('72cf93bf-cd71-4942-b71c-57449cf8837f'::uuid, 1, $q$20'$q$),('72cf93bf-cd71-4942-b71c-57449cf8837f'::uuid, 2, $q$20'$q$),
 ('e692dc51-c695-40ca-831a-b6f2f1baecd6'::uuid, 3, $q$40'$q$),
 ('da267a5e-88f2-48e6-a7de-ed1c517207a5'::uuid, 4, $q$20'$q$)) v(sid, g, t) where s.id = v.sid;
insert into public.ff_agent_rates (tenant_id, ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate, saved_qty)
select tenant_id, id, v.t, v.c, v.s, v.b, v.r, 0 from public.ff_shipments s join (values
 ('72cf93bf-cd71-4942-b71c-57449cf8837f'::uuid, $q$20'$q$, 'USD', 300, 200, 20),
 ('e692dc51-c695-40ca-831a-b6f2f1baecd6'::uuid, $q$40'$q$, 'USD', 500, 350, 30),
 ('da267a5e-88f2-48e6-a7de-ed1c517207a5'::uuid, $q$20'$q$, 'INR', 27600, 18400, 0)) v(sid, t, c, s, b, r) on v.sid = s.id;
update public.profiles set active_tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' where id in ('594349ec-eea9-40e1-82c9-3cf75ec36ac2','0137b53c-1264-43df-82ca-938a564fc977','03fa248f-d9df-4be8-b43b-8e43d22c40e2');
set local session_replication_role = origin;

create or replace function public.stmt_admin() returns void language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' or not public.has_sensitive('agents_soa') then raise exception 'The Statement of Account is for Admins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.is_rks_tenant(public.auth_tenant_id()) then raise exception 'Agent statements are for RKS only.' using errcode = 'insufficient_privilege'; end if;
end $$;

create table if not exists public.agent_statements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  agent_id uuid not null references public.agents(id),
  period_from date not null,
  period_to date not null,
  status text not null default 'Draft' check (status in ('Draft', 'Finalised')),
  number text,
  opening_balance numeric not null default 0,
  snapshot_closing numeric,
  reopened_count integer not null default 0,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  finalised_at timestamptz,
  finalised_by_name text,
  check (period_to >= period_from)
);
create unique index if not exists agent_statements_number on public.agent_statements (tenant_id, number) where number is not null;
create index if not exists agent_statements_agent on public.agent_statements (agent_id, period_from);

create table if not exists public.agent_statement_bookings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  statement_id uuid not null references public.agent_statements(id) on delete cascade,
  ff_shipment_id uuid not null references public.ff_shipments(id),
  included boolean not null default true,
  exclude_reason text,
  snap_sell numeric, snap_buy numeric, snap_rebate numeric, snap_profit numeric, snap_containers integer, snap_fx numeric,
  snap_hold boolean, snap_cancelled boolean,
  unique (statement_id, ff_shipment_id)
);
create index if not exists agent_statement_bookings_ship on public.agent_statement_bookings (ff_shipment_id);

create table if not exists public.agent_statement_adjustments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  statement_id uuid not null references public.agent_statements(id) on delete cascade,
  kind text not null check (kind in ('Debit note', 'Credit note', 'Bank charges', 'Other')),
  sign integer not null check (sign in (1, -1)),
  amount numeric not null check (amount > 0),
  note text not null check (length(trim(note)) > 0),
  by_name text,
  created_at timestamptz not null default now()
);
create table if not exists public.agent_statement_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  statement_id uuid not null references public.agent_statements(id) on delete cascade,
  paid_on date not null,
  amount numeric not null check (amount > 0),
  reference text,
  note text,
  by_name text,
  created_at timestamptz not null default now()
);
create table if not exists public.agent_statement_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id(),
  statement_id uuid not null references public.agent_statements(id) on delete cascade,
  at timestamptz not null default now(),
  by_name text,
  action text not null,
  detail text
);

do $$
declare t text;
begin
  foreach t in array array['agent_statements', 'agent_statement_bookings', 'agent_statement_adjustments', 'agent_statement_payments', 'agent_statement_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('drop policy if exists "admin reads statements" on public.%I', t);
    execute format('create policy "admin reads statements" on public.%I for select using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) = ''admin'' and (select public.has_sensitive(''agents_soa'')))', t);
  end loop;
end $$;
drop trigger if exists agent_statements_audit on public.agent_statements;
create trigger agent_statements_audit after insert or update or delete on public.agent_statements for each row execute function public.audit_row_change();

create or replace function public._stmt_fig(p_ship uuid) returns table (sell_usd numeric, buy_usd numeric, rebate_usd numeric, containers integer, fx numeric, fx_date date, unconverted boolean, missing boolean, req date)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_d date; v_fx numeric; v_fd date;
begin
  v_d := public.booking_request_date(p_ship);
  select u.rate, u.rate_date into v_fx, v_fd from public.usd_rate_on(v_d) u;
  return query
  select
    coalesce(sum(case when r.currency = 'USD' then q.n * r.sell_rate when v_fx is not null then q.n * r.sell_rate / v_fx else 0 end), 0),
    coalesce(sum(case when r.currency = 'USD' then q.n * r.buy_rate when v_fx is not null then q.n * r.buy_rate / v_fx else 0 end), 0),
    coalesce(sum(case when r.currency = 'USD' then q.n * r.rebate_rate when v_fx is not null then q.n * r.rebate_rate / v_fx else 0 end), 0),
    (select count(*)::int from public.ff_containers c where c.ff_shipment_id = p_ship),
    v_fx, v_fd,
    coalesce(bool_or(r.currency = 'INR' and v_fx is null and (r.sell_rate + r.buy_rate + r.rebate_rate) > 0), false),
    exists (select 1 from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type is not null and c.size_type <> ''
              and not exists (select 1 from public.ff_agent_rates x where x.ff_shipment_id = p_ship and x.container_type = c.size_type and (x.sell_rate + x.buy_rate + x.rebate_rate) > 0)),
    v_d
  from public.ff_agent_rates r
  join (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = p_ship group by c.size_type) q on q.t = r.container_type
  where r.ff_shipment_id = p_ship;
end $$;

create or replace function public._stmt_rows(p_stmt uuid) returns table (
  ship uuid, ref text, btype text, customer text, shipper text, pol text, pod text, req date, included boolean, reason text, containers_txt text, n_cont integer,
  sell numeric, buy numeric, rebate numeric, profit numeric, fx numeric, on_hold boolean, cancelled boolean, missing boolean, unconverted boolean, other_soa text, changed boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype;
begin
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then return; end if;
  return query
  select s.id, s.ref, s.booking_type, s.customer_name, s.shipper, coalesce(s.port_of_loading, s.origin), s.destination, f.req, b.included, b.exclude_reason,
    (select string_agg(q.n || '×' || q.t, ', ' order by q.t) from (select c.size_type t, count(*) n from public.ff_containers c where c.ff_shipment_id = s.id and c.size_type is not null group by c.size_type) q),
    case when st.status = 'Finalised' then coalesce(b.snap_containers, f.containers) else f.containers end,
    case when st.status = 'Finalised' and b.snap_sell is not null then b.snap_sell else f.sell_usd end,
    case when st.status = 'Finalised' and b.snap_buy is not null then b.snap_buy else f.buy_usd end,
    case when st.status = 'Finalised' and b.snap_rebate is not null then b.snap_rebate else f.rebate_usd end,
    case when st.status = 'Finalised' and b.snap_profit is not null then b.snap_profit else f.sell_usd + f.rebate_usd - f.buy_usd end,
    case when st.status = 'Finalised' and b.snap_fx is not null then b.snap_fx else f.fx end,
    coalesce(s.on_hold, false), s.cancelled_at is not null, f.missing, f.unconverted,
    (select st2.number from public.agent_statement_bookings b2 join public.agent_statements st2 on st2.id = b2.statement_id
      where b2.ff_shipment_id = s.id and b2.included and st2.status = 'Finalised' and st2.id <> p_stmt and st2.tenant_id = st.tenant_id limit 1),
    (st.status = 'Finalised' and b.snap_profit is not null and (
        abs((f.sell_usd + f.rebate_usd - f.buy_usd) - b.snap_profit) > 0.005 or abs(f.sell_usd - b.snap_sell) > 0.005 or abs(f.buy_usd - b.snap_buy) > 0.005 or abs(f.rebate_usd - b.snap_rebate) > 0.005
        or f.containers is distinct from b.snap_containers
        or (coalesce(s.on_hold, false) and not coalesce(b.snap_hold, false)) or (s.cancelled_at is not null and not coalesce(b.snap_cancelled, false))))
  from public.agent_statement_bookings b
  join public.ff_shipments s on s.id = b.ff_shipment_id
  cross join lateral public._stmt_fig(s.id) f
  where b.statement_id = p_stmt
  order by s.booking_type, s.ref;
end $$;

create or replace function public._stmt_totals(p_stmt uuid) returns table (import_sub numeric, export_sub numeric, charges numeric, adjustments numeric, payments numeric, opening numeric, closing numeric)
language sql stable security definer set search_path to 'public' as $$
  with r as (select * from public._stmt_rows(p_stmt) where included),
  a as (select coalesce(sum(sign * amount), 0) v from public.agent_statement_adjustments where statement_id = p_stmt),
  p as (select coalesce(sum(amount), 0) v from public.agent_statement_payments where statement_id = p_stmt),
  o as (select opening_balance v from public.agent_statements where id = p_stmt)
  select coalesce((select sum(profit) from r where btype = 'Import'), 0), coalesce((select sum(profit) from r where btype = 'Export'), 0),
         coalesce((select sum(profit) from r), 0), a.v, p.v, o.v, o.v + coalesce((select sum(profit) from r), 0) - p.v + a.v
    from a, p, o
$$;

create or replace function public._stmt_log(p_stmt uuid, p_action text, p_detail text) returns void language sql security definer set search_path to 'public' as $$
  insert into public.agent_statement_log (tenant_id, statement_id, by_name, action, detail)
  values (public.auth_tenant_id(), p_stmt, (select name from public.profiles where id = auth.uid()), p_action, p_detail)
$$;

create or replace function public._stmt_draft(p_stmt uuid) returns public.agent_statements language plpgsql stable security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype;
begin
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That statement does not exist.' using errcode = 'no_data_found'; end if;
  if st.status <> 'Draft' then raise exception 'This statement is finalised. Ask for it to be reopened first.' using errcode = 'restrict_violation'; end if;
  return st;
end $$;

create or replace function public.statement_create(p_agent uuid, p_from date, p_to date) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_id uuid; v_open numeric := 0; v_prev uuid; v_me text;
begin
  perform public.stmt_admin();
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a period: the end cannot be before the start.' using errcode = 'check_violation'; end if;
  if not exists (select 1 from public.agents a where a.id = p_agent and a.tenant_id = v_t) then raise exception 'Choose an agent.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  select s.id into v_prev from public.agent_statements s where s.tenant_id = v_t and s.agent_id = p_agent and s.status = 'Finalised' and s.period_to < p_from order by s.period_to desc limit 1;
  if v_prev is not null then select t.closing into v_open from public._stmt_totals(v_prev) t; end if;
  insert into public.agent_statements (tenant_id, agent_id, period_from, period_to, opening_balance, created_by_name) values (v_t, p_agent, p_from, p_to, coalesce(v_open, 0), v_me) returning id into v_id;
  insert into public.agent_statement_bookings (tenant_id, statement_id, ff_shipment_id, included, exclude_reason)
  select v_t, v_id, s.id,
         not exists (select 1 from public.agent_statement_bookings b join public.agent_statements st on st.id = b.statement_id where b.ff_shipment_id = s.id and b.included and st.status = 'Finalised'),
         (select 'Already in ' || st.number from public.agent_statement_bookings b join public.agent_statements st on st.id = b.statement_id where b.ff_shipment_id = s.id and b.included and st.status = 'Finalised' limit 1)
    from public.ff_shipments s
   where s.tenant_id = v_t and s.agent_ref = p_agent and s.deleted_at is null and coalesce(s.is_test, false) = false and s.cancelled_at is null
     and coalesce(s.dsr_booking_request_sent, (s.created_at at time zone 'Asia/Kolkata')::date) between p_from and p_to;
  perform public._stmt_log(v_id, 'Created', 'Period ' || p_from || ' to ' || p_to || ', opening ' || coalesce(v_open, 0));
  return v_id;
end $$;

create or replace function public.statement_refresh(p_stmt uuid) returns integer language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype; n integer;
begin
  perform public.stmt_admin();
  st := public._stmt_draft(p_stmt);
  insert into public.agent_statement_bookings (tenant_id, statement_id, ff_shipment_id, included, exclude_reason)
  select st.tenant_id, st.id, s.id,
         not exists (select 1 from public.agent_statement_bookings b join public.agent_statements x on x.id = b.statement_id where b.ff_shipment_id = s.id and b.included and x.status = 'Finalised'),
         (select 'Already in ' || x.number from public.agent_statement_bookings b join public.agent_statements x on x.id = b.statement_id where b.ff_shipment_id = s.id and b.included and x.status = 'Finalised' limit 1)
    from public.ff_shipments s
   where s.tenant_id = st.tenant_id and s.agent_ref = st.agent_id and s.deleted_at is null and coalesce(s.is_test, false) = false and s.cancelled_at is null
     and coalesce(s.dsr_booking_request_sent, (s.created_at at time zone 'Asia/Kolkata')::date) between st.period_from and st.period_to
  on conflict (statement_id, ff_shipment_id) do nothing;
  get diagnostics n = row_count;
  if n > 0 then perform public._stmt_log(p_stmt, 'Refreshed', n || ' new booking(s) added'); end if;
  return n;
end $$;

create or replace function public.statement_set_included(p_stmt uuid, p_ship uuid, p_included boolean, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype; v_other text; v_ref text;
begin
  perform public.stmt_admin();
  st := public._stmt_draft(p_stmt);
  if not p_included and coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for taking this booking off the statement.' using errcode = 'restrict_violation'; end if;
  if p_included then
    select x.number into v_other from public.agent_statement_bookings b join public.agent_statements x on x.id = b.statement_id where b.ff_shipment_id = p_ship and b.included and x.status = 'Finalised' and x.id <> p_stmt limit 1;
    if v_other is not null then raise exception 'This booking is already in finalised %. A booking can be in only one finalised statement.', v_other using errcode = 'restrict_violation'; end if;
  end if;
  update public.agent_statement_bookings set included = p_included, exclude_reason = case when p_included then null else trim(p_reason) end where statement_id = p_stmt and ff_shipment_id = p_ship;
  if not found then raise exception 'That booking is not on this statement.' using errcode = 'no_data_found'; end if;
  select ref into v_ref from public.ff_shipments where id = p_ship;
  perform public._stmt_log(p_stmt, case when p_included then 'Booking ticked' else 'Booking unticked' end, v_ref || coalesce(': ' || nullif(trim(p_reason), ''), ''));
end $$;

create or replace function public.statement_add_adjustment(p_stmt uuid, p_kind text, p_sign integer, p_amount numeric, p_note text) returns void language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype;
begin
  perform public.stmt_admin();
  st := public._stmt_draft(p_stmt);
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note for the adjustment.' using errcode = 'restrict_violation'; end if;
  insert into public.agent_statement_adjustments (tenant_id, statement_id, kind, sign, amount, note, by_name) values (st.tenant_id, p_stmt, p_kind, p_sign, p_amount, trim(p_note), (select name from public.profiles where id = auth.uid()));
  perform public._stmt_log(p_stmt, 'Adjustment added', p_kind || ' ' || case when p_sign = 1 then '+' else '-' end || p_amount || ': ' || trim(p_note));
end $$;
create or replace function public.statement_delete_adjustment(p_adj uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.agent_statement_adjustments%rowtype;
begin
  perform public.stmt_admin();
  select * into a from public.agent_statement_adjustments where id = p_adj and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That adjustment does not exist.' using errcode = 'no_data_found'; end if;
  perform public._stmt_draft(a.statement_id);
  delete from public.agent_statement_adjustments where id = p_adj;
  perform public._stmt_log(a.statement_id, 'Adjustment removed', a.kind || ' ' || a.amount || ': ' || a.note);
end $$;
create or replace function public.statement_add_payment(p_stmt uuid, p_paid_on date, p_amount numeric, p_reference text, p_note text) returns void language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype;
begin
  perform public.stmt_admin();
  st := public._stmt_draft(p_stmt);
  insert into public.agent_statement_payments (tenant_id, statement_id, paid_on, amount, reference, note, by_name) values (st.tenant_id, p_stmt, coalesce(p_paid_on, current_date), p_amount, nullif(trim(p_reference), ''), nullif(trim(p_note), ''), (select name from public.profiles where id = auth.uid()));
  perform public._stmt_log(p_stmt, 'Payment recorded', p_amount || ' on ' || coalesce(p_paid_on, current_date) || coalesce(' ref ' || nullif(trim(p_reference), ''), ''));
end $$;
create or replace function public.statement_delete_payment(p_pay uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.agent_statement_payments%rowtype;
begin
  perform public.stmt_admin();
  select * into a from public.agent_statement_payments where id = p_pay and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That payment does not exist.' using errcode = 'no_data_found'; end if;
  perform public._stmt_draft(a.statement_id);
  delete from public.agent_statement_payments where id = p_pay;
  perform public._stmt_log(a.statement_id, 'Payment removed', a.amount || ' on ' || a.paid_on);
end $$;

create or replace function public.statement_finalise(p_stmt uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype; a public.agents%rowtype; v_num text; v_base text; v_i int := 1; v_dup text; v_closing numeric; v_early int;
begin
  perform public.stmt_admin();
  st := public._stmt_draft(p_stmt);
  select * into a from public.agents where id = st.agent_id;
  select count(*) into v_early from public.agent_statements x where x.tenant_id = st.tenant_id and x.agent_id = st.agent_id and x.status = 'Draft' and x.period_to < st.period_from and x.id <> st.id;
  if v_early > 0 then raise exception 'An earlier statement of this agent is still a Draft. Finalise it first so the opening balance is right.' using errcode = 'restrict_violation'; end if;
  select r.other_soa into v_dup from public._stmt_rows(p_stmt) r where r.included and r.other_soa is not null limit 1;
  if v_dup is not null then raise exception 'A ticked booking is already in finalised %. Untick it first.', v_dup using errcode = 'restrict_violation'; end if;
  update public.agent_statement_bookings b set snap_sell = r.sell, snap_buy = r.buy, snap_rebate = r.rebate, snap_profit = r.profit, snap_containers = r.n_cont, snap_fx = r.fx, snap_hold = r.on_hold, snap_cancelled = r.cancelled
    from public._stmt_rows(p_stmt) r
   where b.statement_id = p_stmt and b.ff_shipment_id = r.ship;
  select t.closing into v_closing from public._stmt_totals(p_stmt) t;
  v_num := st.number;
  if v_num is null then
    v_base := 'SOA/' || coalesce(nullif(trim(a.code), ''), nullif(left(upper(regexp_replace(a.name, '[^A-Za-z]', '', 'g')), 3), ''), 'AGT') || '/' || to_char(st.period_to, 'YYYY-MM');
    v_num := v_base;
    while exists (select 1 from public.agent_statements x where x.tenant_id = st.tenant_id and x.number = v_num) loop v_i := v_i + 1; v_num := v_base || '-' || v_i; end loop;
  end if;
  update public.agent_statements set status = 'Finalised', number = v_num, snapshot_closing = v_closing, finalised_at = now(), finalised_by_name = (select name from public.profiles where id = auth.uid()) where id = p_stmt;
  perform public._stmt_log(p_stmt, 'Finalised', v_num || ', closing ' || v_closing);
  return v_num;
end $$;

alter table public.approvals drop constraint if exists approvals_entity_type_check;
alter table public.approvals add constraint approvals_entity_type_check check (entity_type = any (array['bl_edit','invoice','repair_estimate','booking_request','credit_note','credit_hold','blacklist','agent_gate','leave_request','booking_field_edit','ff_field_edit','party_document','booking_costing','portal_account','bl_draft_inputs','bl_draft_to_real','hs_code_addition','document_request','amendment_request','master_change','mark_as_paid','document_fee_change','quotation_margin','vendor_bill_variance','discount','invoice_release','identity_change','hazardous_cargo','booking_delete','booking_resume','booking_reuse','agent_charges','soa_reopen','soa_no_carry','invoice_note','detention_waiver_early','do_release','booking_change','master_addition','invoice_identity','booking_close','booking_reopen','sanctions_check','oog_cargo','statement_reopen']));

create or replace function public.statement_reopen_request(p_stmt uuid, p_reason text) returns text language plpgsql security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype; v_me text; v_ag text;
begin
  perform public.stmt_admin();
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for reopening this statement.' using errcode = 'restrict_violation'; end if;
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That statement does not exist.' using errcode = 'no_data_found'; end if;
  if st.status <> 'Finalised' then raise exception 'Only a finalised statement can be reopened.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  select name into v_ag from public.agents where id = st.agent_id;
  if public.soa_other_admins() > 0 then
    if exists (select 1 from public.approvals where entity_type = 'statement_reopen' and entity_id = st.id::text and status = 'Pending') then raise exception 'A reopen of this statement is already waiting for a second Admin.' using errcode = 'restrict_violation'; end if;
    insert into public.approvals (tenant_id, entity_type, entity_id, entity_ref, summary, requested_by, requested_by_user, status, payload)
    values (st.tenant_id, 'statement_reopen', st.id::text, st.number, 'Reopen statement ' || st.number || ' of ' || v_ag, coalesce(v_me, 'Admin'), auth.uid(), 'Pending', jsonb_build_object('statementId', st.id, 'reason', trim(p_reason)));
    perform public._stmt_log(p_stmt, 'Reopen requested', trim(p_reason));
    return 'approval';
  end if;
  update public.agent_statements set status = 'Draft', reopened_count = reopened_count + 1 where id = st.id;
  perform public._stmt_log(p_stmt, 'Reopened', trim(p_reason) || ' (single approval: no other Admin is active)');
  return 'reopened';
end $$;

create or replace function public.decide_statement_reopen(p_approval uuid, p_approve boolean, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.approvals%rowtype; v_me text; st public.agent_statements%rowtype;
begin
  select * into a from public.approvals where id = p_approval and entity_type = 'statement_reopen' and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That request does not exist.' using errcode = 'no_data_found'; end if;
  if a.status <> 'Pending' then raise exception 'That request has already been decided.' using errcode = 'restrict_violation'; end if;
  perform public.stmt_admin();
  select name into v_me from public.profiles where id = auth.uid();
  if a.requested_by_user = auth.uid() or lower(coalesce(v_me, '')) = lower(coalesce(a.requested_by, '')) then raise exception 'You raised this request; a second Admin has to decide it.' using errcode = 'restrict_violation'; end if;
  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Write the reason for rejecting.' using errcode = 'restrict_violation'; end if;
    update public.approvals set status = 'Rejected', decided_by = coalesce(v_me, 'Admin'), decided_at = now(), reject_reason = trim(p_reason) where id = a.id;
    perform public._stmt_log((a.payload ->> 'statementId')::uuid, 'Reopen rejected', trim(p_reason));
    return;
  end if;
  select * into st from public.agent_statements where id = (a.payload ->> 'statementId')::uuid;
  if not found or st.status <> 'Finalised' then raise exception 'That statement is no longer finalised.' using errcode = 'restrict_violation'; end if;
  update public.agent_statements set status = 'Draft', reopened_count = reopened_count + 1 where id = st.id;
  update public.approvals set status = 'Approved', decided_by = coalesce(v_me, 'Admin'), decided_at = now() where id = a.id;
  perform public._stmt_log(st.id, 'Reopened', (a.payload ->> 'reason') || ' (requested by ' || a.requested_by || ', approved by ' || coalesce(v_me, 'Admin') || ')');
end $$;

create or replace function public.statement_get(p_stmt uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare st public.agent_statements%rowtype; ag public.agents%rowtype; t record; v_rows jsonb; v_check numeric; v_pending uuid;
begin
  perform public.stmt_admin();
  select * into st from public.agent_statements where id = p_stmt and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select * into ag from public.agents where id = st.agent_id;
  select * into t from public._stmt_totals(p_stmt);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.btype, r.ref), '[]'::jsonb) into v_rows from public._stmt_rows(p_stmt) r;
  -- independent re-add of the ticked bookings straight from the agent rates: the check line
  if st.status = 'Draft' then
    select coalesce(sum(q.n * (x.sell_rate + x.rebate_rate - x.buy_rate) / case when x.currency = 'USD' then 1 else coalesce(u.rate, 1e12) end), 0) into v_check
      from public.agent_statement_bookings b
      join public.ff_agent_rates x on x.ff_shipment_id = b.ff_shipment_id
      join (select c.ff_shipment_id sid, c.size_type ty, count(*) n from public.ff_containers c group by 1, 2) q on q.sid = x.ff_shipment_id and q.ty = x.container_type
      left join lateral public.usd_rate_on(public.booking_request_date(b.ff_shipment_id)) u on true
     where b.statement_id = p_stmt and b.included;
  else
    select coalesce(sum(snap_profit), 0) into v_check from public.agent_statement_bookings where statement_id = p_stmt and included;
  end if;
  select id into v_pending from public.approvals where entity_type = 'statement_reopen' and entity_id = p_stmt::text and status = 'Pending' limit 1;
  return jsonb_build_object(
    'id', st.id, 'agent_id', st.agent_id, 'agent', ag.name, 'agent_code', ag.code, 'from', st.period_from, 'to', st.period_to, 'status', st.status, 'number', st.number,
    'opening', t.opening, 'charges', t.charges, 'import_sub', t.import_sub, 'export_sub', t.export_sub, 'adjustments', t.adjustments, 'payments', t.payments, 'closing', t.closing,
    'check_total', v_check, 'check_diff', t.charges - v_check, 'created_by', st.created_by_name, 'created_at', st.created_at, 'finalised_by', st.finalised_by_name, 'finalised_at', st.finalised_at,
    'reopened_count', st.reopened_count, 'reopen_pending', v_pending is not null,
    'rows', v_rows,
    'adjustments_list', coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at) from public.agent_statement_adjustments a where a.statement_id = p_stmt), '[]'::jsonb),
    'payments_list', coalesce((select jsonb_agg(to_jsonb(p) order by p.paid_on, p.created_at) from public.agent_statement_payments p where p.statement_id = p_stmt), '[]'::jsonb),
    'log', coalesce((select jsonb_agg(to_jsonb(l) order by l.at desc) from public.agent_statement_log l where l.statement_id = p_stmt), '[]'::jsonb));
end $$;

create or replace function public.statement_list(p_agent uuid default null) returns table (id uuid, agent_id uuid, agent text, period_from date, period_to date, status text, number text, bookings integer, charges numeric, closing numeric, changed integer)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.stmt_admin();
  return query
  select s.id, s.agent_id, a.name, s.period_from, s.period_to, s.status, s.number,
         (select count(*)::int from public.agent_statement_bookings b where b.statement_id = s.id and b.included),
         t.charges, t.closing,
         (select count(*)::int from public._stmt_rows(s.id) r where r.included and r.changed)
    from public.agent_statements s join public.agents a on a.id = s.agent_id
    cross join lateral public._stmt_totals(s.id) t
   where s.tenant_id = public.auth_tenant_id() and (p_agent is null or s.agent_id = p_agent)
   order by s.period_from desc, s.created_at desc;
end $$;

create or replace function public.statement_incomplete() returns table (ship uuid, ref text, btype text, customer text, agent text, containers integer, req date, reason text)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  perform public.stmt_admin();
  return query
  select s.id, s.ref, s.booking_type, s.customer_name, a.name, f.containers, f.req,
         case when s.agent_ref is null then 'No agent on the booking' when f.containers = 0 then 'No containers yet' else 'Agent rates missing for a container type' end
    from public.ff_shipments s
    left join public.agents a on a.id = s.agent_ref
    cross join lateral public._stmt_fig(s.id) f
   where s.tenant_id = public.auth_tenant_id() and s.deleted_at is null and coalesce(s.is_test, false) = false and s.cancelled_at is null
     and (s.agent_ref is null or f.missing or f.containers = 0 or f.unconverted)
   order by s.ref;
end $$;

create or replace function public.statement_booking_view(p_ship uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; f record;
begin
  perform public.stmt_admin();
  select * into s from public.ff_shipments where id = p_ship and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select * into f from public._stmt_fig(p_ship);
  return jsonb_build_object(
    'ref', s.ref, 'type', s.booking_type, 'customer', s.customer_name, 'shipper', s.shipper, 'consignee', s.consignee, 'notify', s.notify_party, 'agent', (select name from public.agents where id = s.agent_ref),
    'pol', coalesce(s.port_of_loading, s.origin), 'pod', s.destination, 'fpod', s.fpod, 'line', s.line_name, 'line_booking_no', s.line_booking_no, 'vessel', s.vessel_name, 'voyage', s.voyage_no,
    'etd', s.etd, 'eta', s.eta, 'mbl', s.mbl_no, 'hbl', s.hbl_no, 'on_hold', coalesce(s.on_hold, false), 'request_date', f.req,
    'fx_rate', f.fx, 'fx_date', f.fx_date,
    'containers', coalesce((select jsonb_agg(jsonb_build_object('no', c.container_no, 'type', c.size_type) order by c.container_no) from public.ff_containers c where c.ff_shipment_id = p_ship), '[]'::jsonb),
    'rates', coalesce((select jsonb_agg(jsonb_build_object('type', r.container_type, 'currency', r.currency, 'sell', r.sell_rate, 'buy', r.buy_rate, 'rebate', r.rebate_rate,
              'qty', (select count(*) from public.ff_containers c where c.ff_shipment_id = p_ship and c.size_type = r.container_type)) order by r.container_type) from public.ff_agent_rates r where r.ff_shipment_id = p_ship), '[]'::jsonb),
    'sell_usd', f.sell_usd, 'buy_usd', f.buy_usd, 'rebate_usd', f.rebate_usd, 'profit_usd', f.sell_usd + f.rebate_usd - f.buy_usd);
end $$;

create or replace function public.statement_booking_flags(p_ship uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if public.auth_role() <> 'admin' or not public.has_sensitive('agents_soa') then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', st.id, 'number', st.number, 'status', st.status, 'period_from', st.period_from, 'period_to', st.period_to,
           'changed', (select coalesce(bool_or(r.changed), false) from public._stmt_rows(st.id) r where r.ship = p_ship)))
     from public.agent_statement_bookings b join public.agent_statements st on st.id = b.statement_id
    where b.ff_shipment_id = p_ship and b.included and st.tenant_id = public.auth_tenant_id()), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array['statement_create(uuid,date,date)', 'statement_refresh(uuid)', 'statement_set_included(uuid,uuid,boolean,text)', 'statement_add_adjustment(uuid,text,integer,numeric,text)', 'statement_delete_adjustment(uuid)',
    'statement_add_payment(uuid,date,numeric,text,text)', 'statement_delete_payment(uuid)', 'statement_finalise(uuid)', 'statement_reopen_request(uuid,text)', 'decide_statement_reopen(uuid,boolean,text)',
    'statement_get(uuid)', 'statement_list(uuid)', 'statement_incomplete()', 'statement_booking_view(uuid)', 'statement_booking_flags(uuid)', 'stmt_admin()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  foreach f in array array['_stmt_fig(uuid)', '_stmt_rows(uuid)', '_stmt_totals(uuid)', '_stmt_log(uuid,text,text)', '_stmt_draft(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
  end loop;
end $$;


do $proof$
declare out text := ''; v jsonb; n int; e text; id1 uuid; id2 uuid; id3 uuid; num text; r record;
  ag uuid := '7d4d6229-88ea-4b46-8a3a-2d3b0cb999c6'; b6 uuid := '72cf93bf-cd71-4942-b71c-57449cf8837f'; b7 uuid := 'e692dc51-c695-40ca-831a-b6f2f1baecd6'; b8 uuid := 'da267a5e-88f2-48e6-a7de-ed1c517207a5';
  kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}'; chitra text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}'; ameya text := '{"sub":"03fa248f-d9df-4be8-b43b-8e43d22c40e2","role":"authenticated"}';
begin
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  id1 := public.statement_create(ag, '2026-09-01', '2026-09-30');
  v := public.statement_get(id1);
  out := out || E'\nSEPT created: rows ' || jsonb_array_length(v->'rows') || ', opening ' || (v->>'opening') || ', import_sub ' || (v->>'import_sub') || ', export_sub ' || (v->>'export_sub') || ', charges ' || (v->>'charges') || ' (expect 520), check diff ' || (v->>'check_diff');
  begin perform public.statement_set_included(id1, b7, false, ' '); out := out || E'\nUNTICK WITHOUT REASON WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nuntick without reason refused: ' || e; end;
  perform public.statement_set_included(id1, b7, false, 'Disputed by agent');
  perform public.statement_add_adjustment(id1, 'Credit note', -1, 50, 'Agent credit for demurrage');
  perform public.statement_add_adjustment(id1, 'Bank charges', 1, 10, 'Wire fee');
  perform public.statement_add_payment(id1, '2026-10-05', 100, 'UTR123', null);
  v := public.statement_get(id1);
  out := out || E'\nAFTER untick+adj+payment: charges ' || (v->>'charges') || ' (expect 340), adj ' || (v->>'adjustments') || ' (expect -40), payments ' || (v->>'payments') || ', closing ' || (v->>'closing') || ' (expect 200), reconciled diff ' || (v->>'check_diff');
  perform public.statement_set_included(id1, b7, true, null);
  num := public.statement_finalise(id1);
  out := out || E'\nFINALISED as ' || num;
  v := public.statement_get(id1);
  out := out || E'\nfinal closing ' || (v->>'closing') || ', status ' || (v->>'status');
  begin perform public.statement_add_payment(id1, '2026-10-06', 5, null, null); out := out || E'\nPAYMENT ON FINAL WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nadd payment on finalised refused: ' || e; end;
  -- a booking edit after finalise (as postgres)
  reset role; update public.ff_agent_rates set sell_rate = 400 where ff_shipment_id = b6;
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  v := public.statement_get(id1);
  select string_agg((x->>'ref') || ': profit ' || (x->>'profit') || ' changed ' || (x->>'changed'), '; ') into e from jsonb_array_elements(v->'rows') x;
  out := out || E'\nAFTER EDIT OF b6 SELL (snapshot must not move): ' || e || '; closing ' || (v->>'closing');
  out := out || E'\nflags for b6: ' || public.statement_booking_flags(b6)::text;
  -- next statement opens at previous closing; duplicates excluded
  id2 := public.statement_create(ag, '2026-10-01', '2026-10-31');
  v := public.statement_get(id2); out := out || E'\nOCT opening (expect 200): ' || (v->>'opening');
  id3 := public.statement_create(ag, '2026-09-01', '2026-09-30');
  select string_agg((x->>'ref') || ' included ' || (x->>'included') || ' (' || coalesce(x->>'reason', '') || ')', '; ') into e from jsonb_array_elements(public.statement_get(id3)->'rows') x;
  out := out || E'\nDUPLICATE SEPT statement: ' || e;
  begin perform public.statement_set_included(id3, b6, true, null); out := out || E'\nDUP TICK WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nre-tick of a finalised booking refused: ' || e; end;
  -- reopen: approval by a second Admin
  out := out || E'\nreopen request: ' || public.statement_reopen_request(id1, 'Agent sent a corrected invoice');
  select a.id into r from public.approvals a where entity_type = 'statement_reopen' and entity_id = id1::text and status = 'Pending';
  begin perform public.decide_statement_reopen(r.id, true, null); out := out || E'\nSELF-APPROVAL WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nself approval refused: ' || e; end;
  perform set_config('request.jwt.claims', ameya, true);
  perform public.decide_statement_reopen(r.id, true, null);
  out := out || E'\nafter second Admin approves: status ' || (public.statement_get(id1)->>'status') || ', number kept ' || (public.statement_get(id1)->>'number');
  -- incomplete
  select count(*) into n from public.statement_incomplete(); out := out || E'\nINCOMPLETE list size: ' || n;
  v := public.statement_booking_view(b6); out := out || E'\nlimited view keys: ' || (select string_agg(k, ',') from jsonb_object_keys(v) k);
  select count(*) into n from public.statement_list(null); out := out || E'\nADMIN ameya sees statements: ' || n;
  -- Chitra
  perform set_config('request.jwt.claims', chitra, true);
  select count(*) into n from public.agent_statements; out := out || E'\nCHITRA statement rows (expect 0): ' || n;
  select count(*) into n from public.agent_statement_bookings; out := out || E'\nCHITRA statement booking rows (expect 0): ' || n;
  begin perform public.statement_get(id1); out := out || E'\nCHITRA statement_get WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nCHITRA statement_get refused: ' || e; end;
  begin perform public.statement_list(null); out := out || E'\nCHITRA list WRONGLY ALLOWED'; exception when others then get stacked diagnostics e = message_text; out := out || E'\nCHITRA statement_list refused: ' || e; end;
  begin perform public.statement_incomplete(); out := out || E'\nCHITRA incomplete WRONGLY ALLOWED'; exception when others then out := out || E'\nCHITRA statement_incomplete refused'; end;
  begin perform public.statement_booking_view(b6); out := out || E'\nCHITRA booking view WRONGLY ALLOWED'; exception when others then out := out || E'\nCHITRA statement_booking_view refused'; end;
  begin perform public.statement_create(ag, '2026-09-01', '2026-09-30'); out := out || E'\nCHITRA create WRONGLY ALLOWED'; exception when others then out := out || E'\nCHITRA statement_create refused'; end;
  begin perform public.statement_finalise(id1); out := out || E'\nCHITRA finalise WRONGLY ALLOWED'; exception when others then out := out || E'\nCHITRA statement_finalise refused'; end;
  out := out || E'\nCHITRA booking flags (expect []): ' || public.statement_booking_flags(b6)::text;
  begin insert into public.agent_statements (agent_id, period_from, period_to) values (ag, '2026-01-01', '2026-01-31'); out := out || E'\nCHITRA direct insert WRONGLY ALLOWED'; exception when others then out := out || E'\nCHITRA direct insert refused'; end;
  raise exception 'PROOF_RESULT:%', out;
end $proof$;
