-- A second run stops here and changes nothing; 3580_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3580 and signature = '(done)') then raise exception '3580 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* 3580 Office expenses, RKS and Kinetic (package kexp, part A; the owner's approved page of 26 Dec 2026).
   Each company's own monthly bills (rent, electricity, phone ...), one-off bills, TDS cut on them and yearly renewals.
   1. Right fin.office.view / fin.office.use, on Finance. Admins always; given now to the accounts person of each company (whoever holds the no-dues box), off for everybody else.
   2. Tables office_expense_items (what comes back every month), office_expense_bills, office_expense_renewals. No table is open to the app: everything goes through the
      functions below, which check the company and the right. Every change is written to audit_log by the usual trigger.
   3. A monthly item shows in every month from its first one until it is stopped, without a row being made: nothing has to run at the start of a month, and nothing is counted until it is typed.
   4. Amount: the amount before GST, GST % and TDS % give the amount paid (80,250 + 18% - 10% of 80,250 = 86,670). The paid amount alone is enough: the amount before GST is worked back from it.
   5. TDS belongs to the month of the bill or of the payment, whichever is first, and is to be deposited by the 7th of the next month (30 April for March).
   6. Remove = hidden with a reason, can be brought back. Renewing keeps the old record. Same bill twice in a month: a warning first.
   7. Files: private bucket office-bills, <company>/<year>/<file>, own company and the right only.
   8. The bell: a renewal rings 30, 7 and 1 day before, to admins and accounts, once each. A stage that was already past when the renewal was typed never rings.
   No data is loaded. Undo: 3580_undo.sql; what was typed stays in the tables. */

insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('fin.office.view', 'rks', 'Finance', 'Office expenses: monthly bills, TDS to deposit and yearly renewals: see', 'view', null, 3024),
  ('fin.office.use',  'rks', 'Finance', 'Office expenses: add, change, upload the bill, remove, renew: do', 'use', 'fin.office.view', 3025)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, case when c.kind = 'view' then 'page' else 'button' end, false, true, c.requires, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key in ('fin.office.view', 'fin.office.use') and public._rks_pay_rules(t.id)
on conflict (company_id, key) do nothing;

-- at Kinetic every fin.* box is Admins only except the ones named here
do $$ declare d text := pg_get_functiondef('public.kl_money_key(text)'::regprocedure); o text := $q$'fin.no_dues', $q$;
begin
  if (length(d) - length(replace(d, o, ''))) / length(o) <> 1 then raise exception '3580: kl_money_key is not as expected'; end if;
  execute replace(d, o, o || $q$'fin.office', $q$);
end $$;

insert into public.access_grants (tenant_id, user_id, key, granted_by)
select g.tenant_id, g.user_id, k.key, '3580: Accounts (no-dues box)'
  from public.access_grants g join public.profiles p on p.id = g.user_id and p.status = 'Active'
  join public.memberships m on m.user_id = g.user_id and m.tenant_id = g.tenant_id and m.role = 'staff'
  cross join (values ('fin.office.view'), ('fin.office.use')) k(key)
 where g.key = 'fin.no_dues.use' and public._rks_pay_rules(g.tenant_id)
on conflict (tenant_id, user_id, key) do nothing;

create table if not exists public.office_expense_items (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (length(btrim(name)) between 2 and 120),
  gst_pct numeric(5,2) check (gst_pct between 0 and 40), gst_claimable boolean not null default true, tds_pct numeric(5,2) check (tds_pct between 0 and 30),
  first_month date not null check (first_month = date_trunc('month', first_month)::date), last_month date check (last_month = date_trunc('month', last_month)::date), stop_reason text,
  sort int not null default 0, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.office_expense_bills (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), item_id uuid references public.office_expense_items(id),
  month date not null check (month = date_trunc('month', month)::date), name text not null check (length(btrim(name)) between 2 and 120),
  bill_date date, due_date date, paid_on date,
  base numeric(14,2) check (base >= 0), gst_pct numeric(5,2) check (gst_pct between 0 and 40), gst_amt numeric(14,2), gst_claimable boolean not null default true,
  tds_pct numeric(5,2) check (tds_pct between 0 and 30), tds_amt numeric(14,2), amount numeric(14,2) check (amount >= 0),
  note text, file_path text, file_name text, tds_deposited_on date, tds_ref text,
  /* no bill this month: the item does not ask again */ skipped boolean not null default false,
  removed_at timestamptz, removed_by uuid, removed_reason text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index if not exists office_expense_bills_once on public.office_expense_bills (item_id, month) where item_id is not null and removed_at is null;
create index if not exists office_expense_bills_month on public.office_expense_bills (tenant_id, month);
create index if not exists office_expense_items_tenant on public.office_expense_items (tenant_id);
create table if not exists public.office_expense_renewals (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), name text not null check (length(btrim(name)) between 2 and 120),
  last_renewed date, renew_by date not null, amount numeric(14,2) check (amount >= 0), gst_pct numeric(5,2) check (gst_pct between 0 and 40), gst_claimable boolean not null default true,
  note text, file_path text, file_name text, /* the record this one replaced */ replaces uuid references public.office_expense_renewals(id), /* set once it is renewed: kept as the old record */ renewed_at timestamptz,
  removed_at timestamptz, removed_by uuid, removed_reason text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create index if not exists office_expense_renewals_tenant on public.office_expense_renewals (tenant_id, renew_by);
do $$ declare t text; begin
  foreach t in array array['office_expense_items', 'office_expense_bills', 'office_expense_renewals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t); -- the tables stay when 3580 is undone, with what was typed
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
  end loop;
end $$;

create function public.office_can_see() returns boolean language sql stable security definer set search_path to 'public' as $$
  select auth.uid() is not null and coalesce(public._rks_pay_rules(public.auth_tenant_id()), false) and (public.is_admin() or public.can('fin.office.view')) $$;
create function public.office_can_use() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.office_can_see() and (public.is_admin() or public.can('fin.office.use')) $$;
create function public._office_gate(p_use boolean) returns uuid language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not coalesce(case when p_use then public.office_can_use() else public.office_can_see() end, false) then
    raise exception 'You do not have access to Office expenses. Ask an Admin to tick it in Permissions.' using errcode = 'insufficient_privilege'; end if;
  return public.auth_tenant_id();
end $$;

create function public._office_today() returns date language sql stable set search_path to 'public' as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
/* the month TDS on a bill belongs to, and its last day to deposit */
create function public._office_tds_month(p_bill date, p_paid date, p_month date) returns date language sql immutable set search_path to 'public' as $$ select date_trunc('month', coalesce(least(p_bill, p_paid), p_month))::date $$;
create function public._office_tds_due(p_month date) returns date language sql immutable set search_path to 'public' as $$ select case when extract(month from p_month) = 3 then (p_month + interval '1 month' + interval '29 days')::date else (p_month + interval '1 month' + interval '6 days')::date end $$;
/* what a bill costs the company: before GST that can be claimed back, and with the TDS that was cut from it */
create function public._office_cost(b public.office_expense_bills) returns numeric language sql immutable set search_path to 'public' as $$
  select case when b.base is not null then b.base + case when b.gst_claimable then 0 else coalesce(b.gst_amt, 0) end else coalesce(b.amount, 0) + coalesce(b.tds_amt, 0) end $$;
create function public._office_same(a text) returns text language sql immutable set search_path to 'public' as $$ select upper(regexp_replace(coalesce(a, ''), '[^A-Za-z0-9]', '', 'g')) $$;

/* one month, with everything the page shows */
create function public.office_expenses(p_month date default null) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(false); v_today date := public._office_today(); v_m date := date_trunc('month', coalesce(p_month, public._office_today()))::date;
begin
  return jsonb_build_object('today', v_today, 'month', v_m, 'can_use', public.office_can_use(),
    'months', (select coalesce(jsonb_agg(x.m order by x.m), '[]') from (select distinct b.month m from public.office_expense_bills b where b.tenant_id = v_t and b.removed_at is null union select i.first_month from public.office_expense_items i where i.tenant_id = v_t) x),
    'bills', coalesce((select jsonb_agg(q.j order by q.monthly desc, q.s, q.n) from (
        select to_jsonb(b) - array['tenant_id', 'created_by', 'removed_by', 'skipped', 'removed_at', 'removed_reason', 'created_at'] || jsonb_build_object('monthly', b.item_id is not null, 'cost', public._office_cost(b), 'tds_month', case when b.tds_amt > 0 then public._office_tds_month(b.bill_date, b.paid_on, b.month) end) j, b.item_id is not null monthly, coalesce(i.sort, 0) s, b.created_at::text n
          from public.office_expense_bills b left join public.office_expense_items i on i.id = b.item_id where b.tenant_id = v_t and b.month = v_m and b.removed_at is null
        union all -- a monthly item with nothing typed for this month yet
        select jsonb_build_object('id', null, 'item_id', i.id, 'name', i.name, 'monthly', true, 'gst_pct', i.gst_pct, 'gst_claimable', i.gst_claimable, 'tds_pct', i.tds_pct, 'month', v_m), true, i.sort, i.created_at::text
          from public.office_expense_items i where i.tenant_id = v_t and i.first_month <= v_m and (i.last_month is null or i.last_month >= v_m) and v_m <= date_trunc('month', v_today)::date
           and not exists (select 1 from public.office_expense_bills b where b.item_id = i.id and b.month = v_m and (b.removed_at is null or b.skipped))) q), '[]'),
    'renewals', coalesce((select jsonb_agg(to_jsonb(r) - array['tenant_id', 'created_by', 'removed_by', 'removed_at', 'removed_reason', 'created_at', 'renewed_at'] || jsonb_build_object('days', r.renew_by - v_today,
         'before', coalesce((with recursive w as (select o.*, 1 n from public.office_expense_renewals o where o.id = r.replaces union all select o.*, w.n + 1 from w join public.office_expense_renewals o on o.id = w.replaces where w.n < 40)
                    select jsonb_agg(jsonb_build_object('id', w.id, 'last_renewed', w.last_renewed, 'renew_by', w.renew_by, 'amount', w.amount, 'file_path', w.file_path, 'file_name', w.file_name) order by w.n) from w), '[]')) order by r.renew_by, r.name)
        from public.office_expense_renewals r where r.tenant_id = v_t and r.removed_at is null and r.renewed_at is null), '[]'),
    -- every month's TDS that is not deposited yet, whichever month is open
    'tds', coalesce((select jsonb_agg(jsonb_build_object('month', x.m, 'due', public._office_tds_due(x.m), 'inr', x.inr, 'bills', x.names) order by x.m) from (select public._office_tds_month(b.bill_date, b.paid_on, b.month) m, sum(b.tds_amt) inr, jsonb_agg(b.name order by b.name) names
        from public.office_expense_bills b where b.tenant_id = v_t and b.removed_at is null and b.tds_amt > 0 and b.tds_deposited_on is null group by 1) x), '[]'),
    'tds_done', coalesce((select jsonb_agg(jsonb_build_object('month', x.m, 'on', x.d, 'ref', x.r, 'inr', x.inr) order by x.m desc) from (select public._office_tds_month(b.bill_date, b.paid_on, b.month) m, max(b.tds_deposited_on) d, max(b.tds_ref) r, sum(b.tds_amt) inr
        from public.office_expense_bills b where b.tenant_id = v_t and b.removed_at is null and b.tds_amt > 0 and b.tds_deposited_on is not null group by 1 order by 1 desc limit 6) x), '[]'),
    'removed', coalesce((select jsonb_agg(x.j order by x.at desc) from (
        select jsonb_build_object('kind', case when b.skipped then 'skip' else 'bill' end, 'id', b.id, 'name', b.name, 'amount', b.amount, 'reason', b.removed_reason, 'at', b.removed_at, 'by', p.name) j, b.removed_at at from public.office_expense_bills b left join public.profiles p on p.id = b.removed_by where b.tenant_id = v_t and b.month = v_m and b.removed_at is not null and (b.skipped or b.amount is not null)
        union all select jsonb_build_object('kind', 'renewal', 'id', r.id, 'name', r.name, 'amount', r.amount, 'reason', r.removed_reason, 'at', r.removed_at, 'by', p.name), r.removed_at from public.office_expense_renewals r left join public.profiles p on p.id = r.removed_by where r.tenant_id = v_t and r.removed_at is not null
        union all select jsonb_build_object('kind', 'item', 'id', i.id, 'name', i.name, 'reason', i.stop_reason, 'at', i.updated_at, 'last_month', i.last_month), i.updated_at from public.office_expense_items i where i.tenant_id = v_t and i.last_month is not null) x), '[]'));
end $$;

create function public._office_num(p jsonb, k text) returns numeric language plpgsql immutable set search_path to 'public' as $$
begin return nullif(btrim(coalesce(p ->> k, '')), '')::numeric; exception when others then raise exception 'Type a number: %', p ->> k using errcode = 'invalid_parameter_value'; end $$;
create function public._office_date(p jsonb, k text) returns date language plpgsql immutable set search_path to 'public' as $$
declare d date; begin d := nullif(btrim(coalesce(p ->> k, '')), '')::date; if d is not null and (d < '2000-01-01' or d > '2100-01-01') then raise exception 'x'; end if; return d;
exception when others then raise exception 'That date cannot be read: %', p ->> k using errcode = 'invalid_parameter_value'; end $$;

/* add or change a bill. p: id, item_id, month, name, repeat, bill_date, due_date, paid_on, base, gst_pct, gst_claimable, tds_pct, amount, note, was (updated_at read), sure */
create function public.office_bill_save(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true); b public.office_expense_bills; o public.office_expense_bills; i public.office_expense_items; v_name text := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g'));
  g numeric; t numeric; v_rep boolean := coalesce((p ->> 'repeat')::boolean, false); v_dup text;
begin
  if p ->> 'id' is not null then
    select * into o from public.office_expense_bills x where x.id = (p ->> 'id')::uuid and x.tenant_id = v_t for update;
    if not found or o.removed_at is not null then raise exception 'This bill is no longer in the list. Reload the page.' using errcode = 'no_data_found'; end if;
    if p ->> 'was' is not null and o.updated_at <> (p ->> 'was')::timestamptz then raise exception 'Someone else changed this bill meanwhile. Reload the page to see it.' using errcode = 'serialization_failure'; end if;
    b := o;
  else
    b.id := gen_random_uuid(); b.tenant_id := v_t; b.created_by := auth.uid(); b.created_at := now(); b.skipped := false; b.month := date_trunc('month', coalesce(public._office_date(p, 'month'), public._office_today()))::date;
    if b.month > date_trunc('month', public._office_today() + interval '1 month') then raise exception 'That month has not started.' using errcode = 'invalid_parameter_value'; end if;
    b.item_id := nullif(p ->> 'item_id', '')::uuid;
  end if;
  if b.item_id is not null then
    select * into i from public.office_expense_items x where x.id = b.item_id and x.tenant_id = v_t for update;
    if not found then raise exception 'This monthly expense was not found.' using errcode = 'no_data_found'; end if;
  end if;
  if length(v_name) not between 2 and 120 then raise exception 'Type what the expense is, for example Office rent.' using errcode = 'invalid_parameter_value'; end if;
  b.name := v_name; b.bill_date := public._office_date(p, 'bill_date'); b.due_date := public._office_date(p, 'due_date'); b.paid_on := public._office_date(p, 'paid_on');
  b.base := round(public._office_num(p, 'base'), 2); b.gst_pct := nullif(public._office_num(p, 'gst_pct'), 0); b.tds_pct := nullif(public._office_num(p, 'tds_pct'), 0); b.amount := round(public._office_num(p, 'amount'), 2);
  b.gst_claimable := coalesce((p ->> 'gst_claimable')::boolean, true); b.note := nullif(left(btrim(coalesce(p ->> 'note', '')), 500), '');
  if b.base < 0 or b.amount < 0 then raise exception 'An amount cannot be below zero.' using errcode = 'invalid_parameter_value'; end if;
  if b.gst_pct not between 0 and 40 then raise exception 'GST is between 0 and 40%%.' using errcode = 'invalid_parameter_value'; end if;
  if b.tds_pct not between 0 and 30 then raise exception 'TDS is between 0 and 30%%.' using errcode = 'invalid_parameter_value'; end if;
  if b.base is null and b.amount is null then raise exception 'Type the amount paid, or the amount before GST.' using errcode = 'invalid_parameter_value'; end if;
  g := coalesce(b.gst_pct, 0) / 100; t := coalesce(b.tds_pct, 0) / 100;
  if b.base is null and (g > 0 or t > 0) then b.base := round(b.amount / (1 + g - t), 2); end if;
  b.gst_amt := case when g > 0 then round(b.base * g, 2) end; b.tds_amt := case when t > 0 then round(b.base * t, 2) end;
  b.amount := coalesce(b.amount, b.base + coalesce(b.gst_amt, 0) - coalesce(b.tds_amt, 0));
  if b.amount = 0 then raise exception 'The amount is zero. Use "No bill this month" instead.' using errcode = 'invalid_parameter_value'; end if;
  if o.tds_deposited_on is not null and o.tds_amt is distinct from b.tds_amt then b.tds_deposited_on := null; b.tds_ref := null; end if;

  -- the same bill twice in the month: a warning, saved only when the person says so
  if not coalesce((p ->> 'sure')::boolean, false) then
    select x.name into v_dup from public.office_expense_bills x where x.tenant_id = v_t and x.month = b.month and x.removed_at is null and x.id <> b.id and public._office_same(x.name) = public._office_same(b.name) limit 1;
    if v_dup is not null then return jsonb_build_object('warn', 'same', 'text', v_dup || ' is already in ' || to_char(b.month, 'FMMonth YYYY') || '. Save this one too?'); end if;
  end if;
  if p ->> 'id' is null then
    if b.item_id is not null and exists (select 1 from public.office_expense_bills x where x.item_id = b.item_id and x.month = b.month and x.removed_at is null) then b.item_id := null; v_rep := false; end if; -- a second one of the same month stands on its own
    if b.item_id is null and v_rep then
      -- one that already comes back is not made to come back twice
      select x.id into b.item_id from public.office_expense_items x where x.tenant_id = v_t and x.last_month is null and public._office_same(x.name) = public._office_same(b.name) limit 1;
      if b.item_id is null then
        insert into public.office_expense_items (tenant_id, name, gst_pct, gst_claimable, tds_pct, first_month, sort) values (v_t, b.name, b.gst_pct, b.gst_claimable, b.tds_pct, b.month, (select coalesce(max(x.sort), 0) + 1 from public.office_expense_items x where x.tenant_id = v_t)) returning id into b.item_id;
      elsif exists (select 1 from public.office_expense_bills x where x.item_id = b.item_id and x.month = b.month and x.removed_at is null) then b.item_id := null; end if;
    end if;
    b.updated_at := clock_timestamp();
    insert into public.office_expense_bills select b.*;
  else
    if b.item_id is null and v_rep then
      insert into public.office_expense_items (tenant_id, name, gst_pct, gst_claimable, tds_pct, first_month, sort) values (v_t, b.name, b.gst_pct, b.gst_claimable, b.tds_pct, b.month, (select coalesce(max(x.sort), 0) + 1 from public.office_expense_items x where x.tenant_id = v_t)) returning id into b.item_id;
    end if;
    update public.office_expense_bills x set item_id = b.item_id, name = b.name, bill_date = b.bill_date, due_date = b.due_date, paid_on = b.paid_on, base = b.base, gst_pct = b.gst_pct, gst_amt = b.gst_amt, gst_claimable = b.gst_claimable,
      tds_pct = b.tds_pct, tds_amt = b.tds_amt, amount = b.amount, note = b.note, tds_deposited_on = b.tds_deposited_on, tds_ref = b.tds_ref, updated_at = clock_timestamp() where x.id = b.id;
  end if;
  -- next month starts from the name and rates of the latest month typed
  if i.id is not null and b.item_id = i.id and not exists (select 1 from public.office_expense_bills x where x.item_id = i.id and x.month > b.month and x.removed_at is null)
     and (i.name, i.gst_pct, i.gst_claimable, i.tds_pct) is distinct from (b.name, b.gst_pct, b.gst_claimable, b.tds_pct) then
    update public.office_expense_items x set name = b.name, gst_pct = b.gst_pct, gst_claimable = b.gst_claimable, tds_pct = b.tds_pct, updated_at = now() where x.id = i.id;
  end if;
  return jsonb_build_object('id', b.id);
end $$;

/* the bill's file. The old one stays in storage and in the history */
create function public.office_file_set(p_kind text, p_id uuid, p_path text, p_name text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true);
begin
  if coalesce(p_path, '') not like v_t::text || '/%' or p_path like '%..%' then raise exception 'That file does not belong to this company.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from storage.objects s where s.bucket_id = 'office-bills' and s.name = p_path) then raise exception 'The file did not arrive. Upload it again.' using errcode = 'no_data_found'; end if;
  if p_kind = 'bill' then update public.office_expense_bills set file_path = p_path, file_name = left(p_name, 200), updated_at = clock_timestamp() where id = p_id and tenant_id = v_t and removed_at is null;
  elsif p_kind = 'renewal' then update public.office_expense_renewals set file_path = p_path, file_name = left(p_name, 200), updated_at = clock_timestamp() where id = p_id and tenant_id = v_t and removed_at is null;
  else raise exception 'Unknown record.' using errcode = 'invalid_parameter_value'; end if;
  if not found then raise exception 'This record is no longer in the list. Reload the page.' using errcode = 'no_data_found'; end if;
end $$;

/* p_kind: bill, renewal, skip (a monthly item has no bill in p_month), stop (it does not come back after p_month) */
create function public.office_remove(p_kind text, p_id uuid, p_reason text, p_month date default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true); v_r text := nullif(btrim(coalesce(p_reason, '')), ''); v_m date := date_trunc('month', coalesce(p_month, public._office_today()))::date; i public.office_expense_items;
begin
  if length(coalesce(v_r, '')) < 3 then raise exception 'Type the reason.' using errcode = 'invalid_parameter_value'; end if;
  if p_kind = 'bill' then update public.office_expense_bills set removed_at = now(), removed_by = auth.uid(), removed_reason = left(v_r, 300), updated_at = clock_timestamp() where id = p_id and tenant_id = v_t and removed_at is null;
  elsif p_kind = 'renewal' then update public.office_expense_renewals set removed_at = now(), removed_by = auth.uid(), removed_reason = left(v_r, 300), updated_at = clock_timestamp() where id = p_id and tenant_id = v_t and removed_at is null and renewed_at is null;
  elsif p_kind in ('skip', 'stop') then
    select * into i from public.office_expense_items x where x.id = p_id and x.tenant_id = v_t for update;
    if not found then raise exception 'This monthly expense was not found.' using errcode = 'no_data_found'; end if;
    if p_kind = 'stop' then update public.office_expense_items x set last_month = greatest(case when exists (select 1 from public.office_expense_bills b where b.item_id = i.id and b.month = v_m and b.removed_at is null) then v_m else (v_m - interval '1 month')::date end, (i.first_month - interval '1 month')::date), stop_reason = left(v_r, 300), updated_at = clock_timestamp() where x.id = i.id;
    elsif exists (select 1 from public.office_expense_bills b where b.item_id = i.id and b.month = v_m and (b.removed_at is null or b.skipped)) then raise exception 'This month already has it.' using errcode = 'restrict_violation';
    else insert into public.office_expense_bills (tenant_id, item_id, month, name, skipped, removed_at, removed_by, removed_reason) values (v_t, i.id, v_m, i.name, true, now(), auth.uid(), left(v_r, 300)); end if;
    return;
  else raise exception 'Unknown record.' using errcode = 'invalid_parameter_value'; end if;
  if not found then raise exception 'This record is no longer in the list. Reload the page.' using errcode = 'no_data_found'; end if;
end $$;

create function public.office_bring_back(p_kind text, p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true); b public.office_expense_bills;
begin
  if p_kind in ('bill', 'skip') then
    select * into b from public.office_expense_bills x where x.id = p_id and x.tenant_id = v_t and x.removed_at is not null for update;
    if not found then raise exception 'This record was not found.' using errcode = 'no_data_found'; end if;
    if b.skipped then update public.office_expense_bills set skipped = false, updated_at = clock_timestamp() where id = b.id; -- the month asks for the bill again
    else update public.office_expense_bills x set removed_at = null, removed_by = null, removed_reason = null, updated_at = clock_timestamp(),
           item_id = case when exists (select 1 from public.office_expense_bills y where y.item_id = b.item_id and y.month = b.month and y.removed_at is null) then null else x.item_id end where x.id = b.id; end if;
  elsif p_kind = 'renewal' then update public.office_expense_renewals set removed_at = null, removed_by = null, removed_reason = null, updated_at = clock_timestamp() where id = p_id and tenant_id = v_t and removed_at is not null;
    if not found then raise exception 'This record was not found.' using errcode = 'no_data_found'; end if;
  elsif p_kind = 'item' then update public.office_expense_items set last_month = null, stop_reason = null, updated_at = clock_timestamp() where id = p_id and tenant_id = v_t;
    if not found then raise exception 'This record was not found.' using errcode = 'no_data_found'; end if;
  else raise exception 'Unknown record.' using errcode = 'invalid_parameter_value'; end if;
end $$;

/* add or change a renewal; renew = true: the open record is kept as it is and a new one takes its place */
create function public.office_renewal_save(p jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true); o public.office_expense_renewals; v_id uuid; v_name text := btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')); v_last date := public._office_date(p, 'last_renewed'); v_by date := public._office_date(p, 'renew_by');
  v_amt numeric := round(public._office_num(p, 'amount'), 2); v_gst numeric := nullif(public._office_num(p, 'gst_pct'), 0); v_cl boolean := coalesce((p ->> 'gst_claimable')::boolean, true); v_note text := nullif(left(btrim(coalesce(p ->> 'note', '')), 500), '');
begin
  if length(v_name) not between 2 and 120 then raise exception 'Type what is renewed, for example Zoho Books.' using errcode = 'invalid_parameter_value'; end if;
  if v_by is null then raise exception 'Type the date to renew by.' using errcode = 'invalid_parameter_value'; end if;
  if v_last > v_by then raise exception 'The renew by date is before the date it was renewed.' using errcode = 'invalid_parameter_value'; end if;
  if v_amt < 0 or v_gst not between 0 and 40 then raise exception 'Check the amount and the GST.' using errcode = 'invalid_parameter_value'; end if;
  if p ->> 'id' is not null then
    select * into o from public.office_expense_renewals x where x.id = (p ->> 'id')::uuid and x.tenant_id = v_t and x.removed_at is null and x.renewed_at is null for update;
    if not found then raise exception 'This renewal is no longer in the list. Reload the page.' using errcode = 'no_data_found'; end if;
    if p ->> 'was' is not null and o.updated_at <> (p ->> 'was')::timestamptz then raise exception 'Someone else changed this renewal meanwhile. Reload the page to see it.' using errcode = 'serialization_failure'; end if;
  elsif not coalesce((p ->> 'sure')::boolean, false) and exists (select 1 from public.office_expense_renewals x where x.tenant_id = v_t and x.removed_at is null and x.renewed_at is null and public._office_same(x.name) = public._office_same(v_name)) then
    return jsonb_build_object('warn', 'same', 'text', v_name || ' is already in the renewals. Save this one too?');
  end if;
  if o.id is not null and coalesce((p ->> 'renew')::boolean, false) then
    if v_last is null then raise exception 'Type the date it was renewed.' using errcode = 'invalid_parameter_value'; end if;
    if v_by <= o.renew_by then raise exception 'The new renew by date must be after %.', to_char(o.renew_by, 'DD/MM/YYYY') using errcode = 'invalid_parameter_value'; end if;
    update public.office_expense_renewals set renewed_at = now(), updated_at = clock_timestamp() where id = o.id;
    insert into public.office_expense_renewals (tenant_id, name, last_renewed, renew_by, amount, gst_pct, gst_claimable, note, replaces, updated_at) values (v_t, v_name, v_last, v_by, v_amt, v_gst, v_cl, v_note, o.id, clock_timestamp()) returning id into v_id;
  elsif o.id is not null then
    update public.office_expense_renewals set name = v_name, last_renewed = v_last, renew_by = v_by, amount = v_amt, gst_pct = v_gst, gst_claimable = v_cl, note = v_note, updated_at = clock_timestamp() where id = o.id; v_id := o.id;
  else
    insert into public.office_expense_renewals (tenant_id, name, last_renewed, renew_by, amount, gst_pct, gst_claimable, note, updated_at) values (v_t, v_name, v_last, v_by, v_amt, v_gst, v_cl, v_note, clock_timestamp()) returning id into v_id;
  end if;
  return jsonb_build_object('id', v_id);
end $$;

/* TDS of one month deposited (p_on, challan number), or not after all (p_on null) */
create function public.office_tds_deposited(p_month date, p_on date, p_ref text default null) returns int language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(true); v_m date := date_trunc('month', p_month)::date; n int;
begin
  if p_on > public._office_today() then raise exception 'The deposit date is ahead of today.' using errcode = 'invalid_parameter_value'; end if;
  if p_on < v_m then raise exception 'The deposit date is before the month of the TDS.' using errcode = 'invalid_parameter_value'; end if;
  update public.office_expense_bills b set tds_deposited_on = p_on, tds_ref = case when p_on is null then null else nullif(left(btrim(coalesce(p_ref, '')), 60), '') end, updated_at = clock_timestamp()
   where b.tenant_id = v_t and b.removed_at is null and b.tds_amt > 0 and public._office_tds_month(b.bill_date, b.paid_on, b.month) = v_m and (b.tds_deposited_on is null) = (p_on is not null);
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No TDS of that month is waiting.' using errcode = 'no_data_found'; end if;
  return n;
end $$;

/* everything that happened to one bill or renewal, newest first */
create function public.office_history(p_id uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public._office_gate(false);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.changed_at, 'by', p.name, 'action', a.action, 'changes', (
      select coalesce(jsonb_agg(jsonb_build_object('f', k.key, 'was', a.old_data ->> k.key, 'now', k.value #>> '{}') order by k.key), '[]') from jsonb_each(a.new_data) k
       where a.new_data ->> k.key is distinct from a.old_data ->> k.key and k.key not in ('id', 'tenant_id', 'item_id', 'created_by', 'created_at', 'updated_at', 'removed_by', 'file_path', 'replaces', 'month', 'skipped', 'sort')
         and (a.action <> 'INSERT' or nullif(a.new_data ->> k.key, '') is not null))) order by a.changed_at desc)
    from public.audit_log a left join public.profiles p on p.id = a.actor_id
   where a.tenant_id = v_t and a.record_id = p_id and a.table_name in ('office_expense_bills', 'office_expense_renewals')), '[]');
end $$;

/* the bell */
create function public.office_renewal_reminders() returns int language plpgsql security definer set search_path to 'public' as $$
declare r record; u uuid; s int; n int := 0; v_today date := public._office_today();
begin
  for r in select x.* from public.office_expense_renewals x where x.removed_at is null and x.renewed_at is null and x.renew_by >= v_today and x.renew_by <= v_today + 30 and public._rks_pay_rules(x.tenant_id) loop
    s := case when r.renew_by - v_today > 7 then 30 when r.renew_by - v_today > 1 then 7 else 1 end;
    -- the day this stage began was before the renewal was typed: it is not news any more
    if r.renew_by - s < (r.created_at at time zone 'Asia/Kolkata')::date then continue; end if;
    insert into public.alert_log (kind, key) values ('office_renewal', r.id::text || ':' || r.renew_by || ':' || s) on conflict do nothing;
    if not found then continue; end if;
    for u in select m.user_id from public.memberships m join public.profiles p on p.id = m.user_id and p.status = 'Active' where m.tenant_id = r.tenant_id and (m.role = 'admin' or m.role = 'staff' and exists (select 1 from public.access_grants g where g.tenant_id = m.tenant_id and g.user_id = m.user_id and g.key = 'fin.office.view')) loop
      perform public.notify_user(r.tenant_id, u, 'renewal_due', case r.renew_by - v_today when 0 then 'Renew today: ' when 1 then 'Renew by tomorrow: ' else 'Renew in ' || (r.renew_by - v_today) || ' days: ' end || r.name, 'Renew by ' || to_char(r.renew_by, 'DD/MM/YYYY'), '/finance/office-expenses#renewals');
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('office-bills', 'office-bills', false, 15728640,
  array['application/pdf', 'image/jpeg', 'image/png', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) on conflict (id) do nothing;
create policy "office-bills read" on storage.objects for select to authenticated
  using (bucket_id = 'office-bills' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.office_can_see()));
create policy "office-bills insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'office-bills' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.office_can_use()));

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'office\_%' or p.proname like '\_office\_%') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like '\_%' and f.proname <> 'office_renewal_reminders' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
select cron.schedule('office-renewals', '37 2 * * *', 'select public.office_renewal_reminders()');

insert into public._functions_before (migration, signature, body) values (3580, '(done)', 'select 1');
