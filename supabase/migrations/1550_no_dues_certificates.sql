-- 1550 (Siddharth, 19 Dec 2026, change 3 of the 11 approved at 6:58 AM IST): no-dues certificates per financial year, in Finance.
--   Approved spec: "Finance page per FY, every customer+vendor with an invoice/bill that FY, new list each 1 April. Status Not asked /
--   Asked on mail (date+who) / Received (upload). 'Not asked yet' filter. Banner for Accounts+Admins from 1 April till all asked;
--   asked-but-not-received after 15 days back on weekly reminder list. Party page shows status per year."
--   Nothing here sends mail: "Asked on mail" is a status Finance sets after mailing the party themselves.
--
--   1. Two Detailed access boxes on the Finance page: fin.no_dues.view (see the list) and fin.no_dues.use (mark asked / received,
--      upload). Admin always has both. "Accounts" = RKS staff who hold the receipts box (acc.receipts.use): they get both boxes now.
--   2. no_dues_certificates: one row per company, financial year and party once someone acts on it (no row = Not asked).
--      party_key says who the party is: party:<parties.id> (merged parties followed), or, for a vendor that is not a party,
--      agent:<agents.id>, line:<lines.id>, vendor:<vendors.id> or name:<cleaned name>.
--   3. The list for a year (_no_dues_parties) = every customer with a live sales invoice dated in that year (Tax Invoice or Debit
--      Note, issued, not cancelled, not test) and every vendor with a bill dated in that year (not rejected). A new year's list
--      starts by itself on 1 April, as its first invoice or bill comes in. Rows already marked stay listed even if the invoice goes.
--   4. Functions (all company-scoped, so Kinetic can use the same ones): no_dues_years(), no_dues_list(fy), no_dues_mark(fy, keys,
--      action, on, path, name, note), no_dues_banner(), no_dues_for_party(party).
--   5. Banner: the year that ended on 31 March, while any party in it is Not asked (shown from 1 April, to Admin and Accounts).
--   6. Bell (rks_alerts kind no_dues_chase): a party asked 15 or more days ago and still not Received comes back every week.
--   7. Files: private bucket no-dues-files, path <company>/<fy>/<file>.
--   No profit, margin or cost is read or shown. No begin/commit inside, so the rolled-back proof can wrap it. Undo: 1550_undo.sql.

-- 1) the two boxes (Finance page), and the Accounts staff who get them
insert into public.access_catalogue (key, company, page, label, kind, requires, sort) values
  ('fin.no_dues.view', 'rks', 'Finance', 'No-dues certificates: the list per financial year and each party''s status: see', 'view', null, 3022),
  ('fin.no_dues.use',  'rks', 'Finance', 'No-dues certificates: mark Asked on mail or Received, upload the certificate: do', 'use', 'fin.no_dues.view', 3023)
on conflict (key) do nothing;

insert into public.access_items (key, company_id, label, page, kind, admin_only, money, needs, sort)
select c.key, t.id, c.label, c.page, case when c.kind = 'view' then 'page' else 'button' end, false, true, c.requires, c.sort
  from public.access_catalogue c cross join public.tenants t
 where c.key in ('fin.no_dues.view', 'fin.no_dues.use') and public.is_rks_tenant(t.id)
on conflict (company_id, key) do nothing;

insert into public.access_grants (tenant_id, user_id, key, granted_by)
select g.tenant_id, g.user_id, k.key, '1550: Accounts (receipts box)'
  from public.access_grants g cross join (values ('fin.no_dues.view'), ('fin.no_dues.use')) k(key)
 where g.key = 'acc.receipts.use' and public.is_rks_tenant(g.tenant_id)
   and not exists (select 1 from public.access_grants x where x.tenant_id = g.tenant_id and x.user_id = g.user_id and x.key = k.key);

create or replace function public.no_dues_can_see() returns boolean
language sql stable security definer set search_path to 'public' as $$ select public.is_admin() or public.can('fin.no_dues.view') $$;
create or replace function public.no_dues_can_use() returns boolean
language sql stable security definer set search_path to 'public' as $$ select public.is_admin() or (public.can('fin.no_dues.view') and public.can('fin.no_dues.use')) $$;
revoke all on function public.no_dues_can_see() from public, anon;
revoke all on function public.no_dues_can_use() from public, anon;
grant execute on function public.no_dues_can_see() to authenticated;
grant execute on function public.no_dues_can_use() to authenticated;

-- 2) the statuses
create table if not exists public.no_dues_certificates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  fy_code text not null check (fy_code ~ '^[0-9]{4}$'),
  party_key text not null check (party_key ~ '^(party|agent|line|vendor|name):.+'),
  party_id uuid references public.parties(id),
  party_name text not null,
  status text not null check (status in ('asked', 'received')),
  asked_on date,
  asked_by uuid,
  asked_by_name text,
  received_on date,
  received_by uuid,
  received_by_name text,
  file_path text,
  file_name text,
  note text,
  updated_at timestamptz not null default now(),
  unique (tenant_id, fy_code, party_key),
  constraint no_dues_asked_has_date check (status <> 'asked' or asked_on is not null),
  constraint no_dues_received_has_file check (status <> 'received' or (received_on is not null and file_path is not null))
);
create index if not exists no_dues_certificates_party on public.no_dues_certificates (party_id);
alter table public.no_dues_certificates enable row level security;
drop policy if exists "read no_dues_certificates" on public.no_dues_certificates;
create policy "read no_dues_certificates" on public.no_dues_certificates for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.no_dues_can_see()));
-- no write policy: no_dues_mark writes it
revoke all on public.no_dues_certificates from anon;
grant select on public.no_dues_certificates to authenticated;
drop trigger if exists no_dues_certificates_audit on public.no_dues_certificates;
create trigger no_dues_certificates_audit after insert or update or delete on public.no_dues_certificates for each row execute function public.audit_row_change();

-- 3) who is on a year's list
create or replace function public.no_dues_fy_start(p_fy text) returns date
language sql immutable set search_path to 'public' as $$ select make_date(2000 + left(p_fy, 2)::int, 4, 1) $$;
create or replace function public.no_dues_fy_label(p_fy text) returns text
language sql immutable set search_path to 'public' as $$ select 'FY 20' || left(p_fy, 2) || '-' || right(p_fy, 2) $$;
create or replace function public.no_dues_fy_of(p_on date) returns text
language sql immutable set search_path to 'public' as $$
  select case when extract(month from p_on) >= 4 then to_char(p_on, 'YY') || to_char(p_on + interval '1 year', 'YY')
              else to_char(p_on - interval '1 year', 'YY') || to_char(p_on, 'YY') end
$$;

-- a name with case, punctuation, M/s and company words (Pvt, Ltd, LLP ...) taken out, so "M/s ABC Pvt. Ltd." = "abc"
create or replace function public._no_dues_name_key(p_name text) returns text
language sql immutable set search_path to 'public' as $$
  select nullif(regexp_replace(
           regexp_replace(' ' || regexp_replace(lower(coalesce(p_name, '')), '[^a-z0-9]+', ' ', 'g') || ' ',
                          ' (m s|ms|pvt|private|ltd|limited|llp|llc|inc|co|company|corp|corporation|the) ', ' ', 'g'),
           '[^a-z0-9]', '', 'g'), '')
$$;

create or replace function public._no_dues_parties(p_tenant uuid, p_fy text)
returns table (party_key text, party_id uuid, party_name text, is_customer boolean, is_vendor boolean, invoices integer, bills integer)
language sql stable security definer set search_path to 'public' as $$
  with bounds as (select public.no_dues_fy_start(p_fy) d0, (public.no_dues_fy_start(p_fy) + interval '1 year')::date d1),
  named as (  -- parties by cleaned legal / display name, only where one party has that name
    select k, (array_agg(id))[1] id from (
      select p.id, public._no_dues_name_key(n) k from public.parties p cross join lateral unnest(array[p.legal_name, p.display_name]) n
       where p.tenant_id = p_tenant and p.merged_into is null) x
     where k is not null group by k having count(distinct id) = 1),
  sales as (
    select coalesce(case when p.id is not null then 'party:' || coalesce(p.merged_into, p.id) end, 'name:' || public._no_dues_name_key(i.party_name)) k,
           coalesce(p.merged_into, p.id) pid, coalesce(p.display_name, p.legal_name, i.party_name) nm, 1 inv, 0 bill
      from public.invoices i cross join bounds b left join public.parties p on p.id = i.party_id
     where i.tenant_id = p_tenant and i.type = 'AR' and i.doc_kind in ('Tax Invoice', 'Debit Note') and i.locked_at is not null
       and i.deleted_at is null and i.cancelled_at is null and not coalesce(i.is_test, false) and coalesce(i.status, '') not in ('Cancelled', 'Void')
       and i.invoice_date >= b.d0 and i.invoice_date < b.d1 and (p.id is not null or public._no_dues_name_key(i.party_name) is not null)),
  bill_raw as (
    select vb.id, coalesce(a.party_id, vp.id, nk1.id) pid,
           case when a.party_id is null and a.id is not null then 'agent:' || a.id
                when ln.id is not null then 'line:' || ln.id
                when vd.id is not null then 'vendor:' || vd.id end other_key,
           coalesce(a.name, vp.display_name, vp.legal_name, ln.name, vd.name, nullif(trim(vb.vendor_name), ''), nullif(trim(vl.vendor_name), '')) nm,
           x.nk
      from public.vendor_bills vb cross join bounds b
      left join public.agents a on a.id = vb.vendor_agent_id and a.tenant_id = p_tenant
      left join public.ff_vendor_lines vl on vl.id = vb.vendor_line_id
      cross join lateral (select case when vl.vendor_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then vl.vendor_id::uuid end vid,
                                 public._no_dues_name_key(coalesce(nullif(trim(vb.vendor_name), ''), vl.vendor_name, a.name)) nk) x
      left join public.parties vp on vp.id = x.vid and vp.tenant_id = p_tenant
      left join public.lines ln on vp.id is null and ln.id = x.vid and ln.tenant_id = p_tenant
      left join public.vendors vd on vp.id is null and ln.id is null and vd.id = x.vid and vd.tenant_id = p_tenant
      left join named nk1 on a.id is null and vp.id is null and ln.id is null and vd.id is null and nk1.k = x.nk
     where vb.tenant_id = p_tenant and coalesce(vb.status, '') <> 'Rejected'
       and coalesce(vb.bill_date, (vb.created_at at time zone 'Asia/Kolkata')::date) >= b.d0
       and coalesce(vb.bill_date, (vb.created_at at time zone 'Asia/Kolkata')::date) < b.d1),
  bills as (
    select coalesce('party:' || coalesce(p.merged_into, p.id), r.other_key, 'name:' || r.nk) k, coalesce(p.merged_into, p.id) pid,
           coalesce(p.display_name, p.legal_name, r.nm) nm, 0 inv, 1 bill
      from bill_raw r left join public.parties p on p.id = r.pid
     where coalesce('party:' || coalesce(p.merged_into, p.id), r.other_key, 'name:' || r.nk) is not null),
  src as (select * from sales union all select * from bills),
  agg as (
    select k, (array_agg(pid) filter (where pid is not null))[1] pid, min(nm) nm, sum(inv)::int inv, sum(bill)::int bill from src group by k),
  marked as (
    select c.party_key k, c.party_id pid, c.party_name nm from public.no_dues_certificates c where c.tenant_id = p_tenant and c.fy_code = p_fy)
  select coalesce(a.k, m.k), coalesce(a.pid, m.pid), coalesce(pp.display_name, pp.legal_name, a.nm, m.nm),
         coalesce(a.inv, 0) > 0, coalesce(a.bill, 0) > 0, coalesce(a.inv, 0), coalesce(a.bill, 0)
    from agg a full join marked m on m.k = a.k
    left join public.parties pp on pp.id = coalesce(a.pid, m.pid)
$$;
revoke all on function public._no_dues_parties(uuid, text) from public, anon, authenticated;

-- 4a) the years: from FY 2024-25 to this one, any year with invoices, bills or marks; counts per status
create or replace function public._no_dues_fys(p_tenant uuid) returns setof text
language sql stable security definer set search_path to 'public' as $$
  with f as (
    select public.no_dues_fy_of((now() at time zone 'Asia/Kolkata')::date) f
    union select public.no_dues_fy_of(i.invoice_date) from public.invoices i
     where i.tenant_id = p_tenant and i.type = 'AR' and i.invoice_date is not null and i.deleted_at is null
    union select public.no_dues_fy_of(coalesce(b.bill_date, (b.created_at at time zone 'Asia/Kolkata')::date)) from public.vendor_bills b where b.tenant_id = p_tenant
    union select c.fy_code from public.no_dues_certificates c where c.tenant_id = p_tenant)
  select f from f where public.no_dues_fy_start(f) >= date '2024-04-01'
     and public.no_dues_fy_start(f) <= (now() at time zone 'Asia/Kolkata')::date
$$;
revoke all on function public._no_dues_fys(uuid) from public, anon, authenticated;

create or replace function public.no_dues_years()
returns table (fy_code text, label text, ended boolean, parties integer, not_asked integer, asked integer, received integer, chase integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not public.no_dues_can_see() then return; end if;
  return query
  select y.f, public.no_dues_fy_label(y.f), (public.no_dues_fy_start(y.f) + interval '1 year')::date <= v_today,
         count(p.party_key)::int,
         (count(p.party_key) filter (where c.id is null))::int,
         (count(c.id) filter (where c.status = 'asked'))::int,
         (count(c.id) filter (where c.status = 'received'))::int,
         (count(c.id) filter (where c.status = 'asked' and c.asked_on + 15 <= v_today))::int
    from public._no_dues_fys(v_t) y(f)
    left join lateral public._no_dues_parties(v_t, y.f) p on true
    left join public.no_dues_certificates c on c.tenant_id = v_t and c.fy_code = y.f and c.party_key = p.party_key
   group by y.f order by y.f desc;
end $$;
revoke all on function public.no_dues_years() from public, anon;
grant execute on function public.no_dues_years() to authenticated;

-- 4b) one year's list
create or replace function public.no_dues_list(p_fy text)
returns table (party_key text, party_id uuid, party_name text, side text, invoices integer, bills integer, status text,
               asked_on date, asked_by_name text, received_on date, received_by_name text, file_path text, file_name text, note text,
               days_waiting integer, chase boolean, updated_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_t is null or not public.no_dues_can_see() or coalesce(p_fy, '') !~ '^[0-9]{4}$' then return; end if;
  return query
  select p.party_key, p.party_id, p.party_name,
         case when p.is_customer and p.is_vendor then 'Customer and vendor' when p.is_vendor then 'Vendor' when p.is_customer then 'Customer' else '' end,
         p.invoices, p.bills,
         case c.status when 'asked' then 'Asked on mail' when 'received' then 'Received' else 'Not asked' end,
         c.asked_on, c.asked_by_name, c.received_on, c.received_by_name, c.file_path, c.file_name, c.note,
         case when c.status = 'asked' then v_today - c.asked_on end,
         coalesce(c.status = 'asked' and c.asked_on + 15 <= v_today, false), c.updated_at
    from public._no_dues_parties(v_t, p_fy) p
    left join public.no_dues_certificates c on c.tenant_id = v_t and c.fy_code = p_fy and c.party_key = p.party_key
   order by case c.status when 'asked' then 1 when 'received' then 2 else 0 end, lower(p.party_name);
end $$;
revoke all on function public.no_dues_list(text) from public, anon;
grant execute on function public.no_dues_list(text) to authenticated;

-- 4c) mark one or more parties: 'asked' (on mail, with the date), 'received' (one party, with the certificate file), 'reset' (back to Not asked)
create or replace function public.no_dues_mark(p_fy text, p_keys text[], p_action text, p_on date default null,
                                               p_path text default null, p_name text default null, p_note text default null)
returns integer
language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_me text; v_on date; n int := 0;
        r record;
begin
  if v_t is null or not public.no_dues_can_use() then
    raise exception 'Only Admin and people with the No-dues certificates "do" box can change these.' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(p_fy, '') !~ '^[0-9]{4}$' then raise exception 'Choose the financial year.' using errcode = 'restrict_violation'; end if;
  if coalesce(array_length(p_keys, 1), 0) = 0 then raise exception 'Choose at least one party.' using errcode = 'restrict_violation'; end if;
  if p_action not in ('asked', 'received', 'reset') then raise exception 'Unknown action %.', p_action using errcode = 'restrict_violation'; end if;
  v_on := coalesce(p_on, v_today);
  if v_on > v_today then raise exception 'The date cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if v_on < public.no_dues_fy_start(p_fy) then raise exception 'The date is before % started.', public.no_dues_fy_label(p_fy) using errcode = 'restrict_violation'; end if;
  if p_action = 'received' then
    if array_length(p_keys, 1) <> 1 then raise exception 'Mark one party Received at a time, with its certificate.' using errcode = 'restrict_violation'; end if;
    if p_path is null then raise exception 'Upload the no-dues certificate.' using errcode = 'restrict_violation'; end if;
    if p_path not like v_t::text || '/' || p_fy || '/%' then raise exception 'The file is not in this year''s no-dues folder.' using errcode = 'restrict_violation'; end if;
    if not exists (select 1 from storage.objects o where o.bucket_id = 'no-dues-files' and o.name = p_path) then
      raise exception 'That file has not been uploaded.' using errcode = 'restrict_violation';
    end if;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  v_me := coalesce(v_me, 'Finance');

  for r in select p.* from public._no_dues_parties(v_t, p_fy) p where p.party_key = any(p_keys) loop
    if p_action = 'reset' then
      delete from public.no_dues_certificates c where c.tenant_id = v_t and c.fy_code = p_fy and c.party_key = r.party_key;
    elsif p_action = 'asked' then
      insert into public.no_dues_certificates as c (tenant_id, fy_code, party_key, party_id, party_name, status, asked_on, asked_by, asked_by_name, note, updated_at)
      values (v_t, p_fy, r.party_key, r.party_id, r.party_name, 'asked', v_on, auth.uid(), v_me, nullif(trim(p_note), ''), now())
      on conflict (tenant_id, fy_code, party_key) do update set
        status = 'asked', asked_on = excluded.asked_on, asked_by = excluded.asked_by, asked_by_name = excluded.asked_by_name,
        received_on = null, received_by = null, received_by_name = null, file_path = null, file_name = null,
        note = coalesce(excluded.note, c.note), party_id = excluded.party_id, party_name = excluded.party_name, updated_at = now();
    else
      insert into public.no_dues_certificates as c (tenant_id, fy_code, party_key, party_id, party_name, status, received_on, received_by, received_by_name,
                                                    file_path, file_name, note, updated_at)
      values (v_t, p_fy, r.party_key, r.party_id, r.party_name, 'received', v_on, auth.uid(), v_me, p_path, nullif(trim(p_name), ''), nullif(trim(p_note), ''), now())
      on conflict (tenant_id, fy_code, party_key) do update set
        status = 'received', received_on = excluded.received_on, received_by = excluded.received_by, received_by_name = excluded.received_by_name,
        file_path = excluded.file_path, file_name = excluded.file_name, note = coalesce(excluded.note, c.note),
        party_id = excluded.party_id, party_name = excluded.party_name, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'None of those parties is on the % list.', public.no_dues_fy_label(p_fy) using errcode = 'no_data_found'; end if;
  return n;
end $$;
revoke all on function public.no_dues_mark(text, text[], text, date, text, text, text) from public, anon;
grant execute on function public.no_dues_mark(text, text[], text, date, text, text, text) to authenticated;

-- 5) the banner: the year that ended on 31 March, while any party in it is not asked yet (Admin and the "do" box only)
create or replace function public.no_dues_banner() returns table (fy_code text, label text, not_asked integer, parties integer)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_fy text;
begin
  if v_t is null or not public.no_dues_can_use() then return; end if;
  v_fy := public.no_dues_fy_of((public.no_dues_fy_start(public.no_dues_fy_of((now() at time zone 'Asia/Kolkata')::date)) - 1));
  return query
  select v_fy, public.no_dues_fy_label(v_fy), (count(*) filter (where c.id is null))::int, count(*)::int
    from public._no_dues_parties(v_t, v_fy) p
    left join public.no_dues_certificates c on c.tenant_id = v_t and c.fy_code = v_fy and c.party_key = p.party_key
  having count(*) filter (where c.id is null) > 0;
end $$;
revoke all on function public.no_dues_banner() from public, anon;
grant execute on function public.no_dues_banner() to authenticated;

-- 6) one party, every year it is on a list (party page)
create or replace function public.no_dues_for_party(p_party uuid)
returns table (fy_code text, label text, status text, asked_on date, asked_by_name text, received_on date, received_by_name text,
               file_path text, file_name text, chase boolean)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_key text;
begin
  if v_t is null or not public.no_dues_can_see() then return; end if;
  select 'party:' || coalesce(p.merged_into, p.id) into v_key from public.parties p where p.id = p_party and p.tenant_id = v_t;
  if v_key is null then return; end if;
  return query
  select y.f, public.no_dues_fy_label(y.f),
         case c.status when 'asked' then 'Asked on mail' when 'received' then 'Received' else 'Not asked' end,
         c.asked_on, c.asked_by_name, c.received_on, c.received_by_name, c.file_path, c.file_name,
         coalesce(c.status = 'asked' and c.asked_on + 15 <= v_today, false)
    from public._no_dues_fys(v_t) y(f)
    join lateral public._no_dues_parties(v_t, y.f) p on p.party_key = v_key
    left join public.no_dues_certificates c on c.tenant_id = v_t and c.fy_code = y.f and c.party_key = v_key
   order by y.f desc;
end $$;
revoke all on function public.no_dues_for_party(uuid) from public, anon;
grant execute on function public.no_dues_for_party(uuid) to authenticated;

-- 7) the certificate files
insert into storage.buckets (id, name, public, file_size_limit) values ('no-dues-files', 'no-dues-files', false, 15728640) on conflict (id) do nothing;
drop policy if exists "no-dues-files read" on storage.objects;
create policy "no-dues-files read" on storage.objects for select to authenticated
  using (bucket_id = 'no-dues-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.no_dues_can_see()));
drop policy if exists "no-dues-files insert" on storage.objects;
create policy "no-dues-files insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'no-dues-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text and (select public.no_dues_can_use()));

-- 8) the bell: asked 15 or more days ago and still not received, every week, to Admin and the "do" box
do $$
declare d text; n text; br text;
begin
  d := pg_get_functiondef('public.rks_alerts()'::regprocedure);
  if position('no_dues_chase' in d) > 0 then raise notice '1550: rks_alerts already chases no-dues certificates'; return; end if;
  br := $b$    union all
    -- 1550: no-dues certificate asked 15+ days ago and not received, back every week
    select 'no_dues_chase'::text, 'amber'::text,
           ('No-dues certificate not received: ' || c.party_name)::text,
           (public.no_dues_fy_label(c.fy_code) || ' · asked on mail ' || to_char(c.asked_on, 'DD Mon YYYY') || coalesce(' by ' || c.asked_by_name, '') || ' · '
             || (((now() at time zone 'Asia/Kolkata')::date) - c.asked_on) || ' days ago')::text,
           ('/finance/no-dues?fy=' || c.fy_code)::text,
           ('nd-' || c.id || '-w' || ((((now() at time zone 'Asia/Kolkata')::date) - c.asked_on - 15) / 7))::text
      from public.no_dues_certificates c
     where c.tenant_id = v_ten and c.status = 'asked' and c.asked_on + 15 <= ((now() at time zone 'Asia/Kolkata')::date) and public.no_dues_can_use()
$b$;
  n := replace(d, E'    union all\n    select ''quote_expiring''', br || E'    union all\n    select ''quote_expiring''');
  if n = d then raise exception '1550: rks_alerts text not as expected (no quote_expiring branch); nothing changed'; end if;
  execute n;
end $$;
