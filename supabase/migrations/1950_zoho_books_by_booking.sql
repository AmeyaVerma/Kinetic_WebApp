-- 1950 · Zoho sales and purchases matched to RKS bookings (19 Dec, Ameya: "can we pull sales and purchase from zoho?" then
-- "match to bookings but only for admin and sudarshan sir").
--
-- What this adds (nothing runs until 1951 schedules it and the edge function zoho-books-sync is deployed):
--   1. zoho_books_config: on/off, the key the tick sends, the function's address, the companies (RKS only), the pace, the daily call
--      cap for this sync, a shared ceiling with the bank feed (1890) so neither starves invoice pushes, and the first document date read.
--   2. zoho_books_viewers: the people besides Admins who may see it. Sudarshan Birwedkar on RKS, by his user id.
--   3. zoho_books_docs: Zoho sales invoices and purchase bills, saved by Zoho's own id (no duplicates), with the booking each one is
--      matched to, how it was matched, and the INR value before tax. A document no longer in Zoho is marked removed_at, never deleted.
--   4. zoho_books_runs / zoho_books_state: one row per run with its Zoho calls; last good run and last error.
--   5. Doors: zoho_books_run_start / _finish / _ingest / _ingest_detail (service role only, for the edge function);
--      zoho_books_tick (the schedule); and for the screens, all checked on the server: zoho_books_access, zoho_books_for_booking,
--      zoho_books_by_booking, zoho_books_review, zoho_books_pick, zoho_books_manual_start.
-- Who sees it: an Admin of the company, or a person in zoho_books_viewers for that company. Nobody else can read a row: the tables
-- give nothing to signed-in users, every screen door checks zoho_books_can_view() first. Staff never see it (sell rates rule).
--
-- Matching, per document, strongest first (one booking found = matched; two or more = "pick one"; none = review list):
--   ERP: an invoice the ERP pushed to Zoho (invoices.zoho_invoice_id), a bill the ERP saved in Zoho (zoho_bills -> vendor_bills).
--   Booking no.: the RKS booking number (RKSF...) in the Zoho number, reference, notes, custom fields or line descriptions.
--   BL: the MBL or HBL number there.   Line booking no.: the line's, carrier's or agent's booking number there.
--   Container: a container number there; shown as a suggestion for a person to confirm (containers are reused), never counted
--   until confirmed. A person can pick another booking or say "not a booking document"; a person's choice is never overwritten.
-- READ ONLY ON ZOHO: nothing here or in zoho-books-sync writes to Zoho. zoho-invoice, zoho-bank-feed and Kinetic are not touched.
-- Undo: 1950_undo.sql.

-- 1. config ------------------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_books_config (key text primary key, value text not null);
alter table public.zoho_books_config enable row level security;
revoke all on public.zoho_books_config from anon, authenticated;
grant select on public.zoho_books_config to service_role;
insert into public.zoho_books_config (key, value) values
  ('enabled', 'off'),
  ('cron_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')),
  ('function_url', 'https://llfakrxybqhrgeszicoa.supabase.co/functions/v1/zoho-books-sync'),
  ('tenants', '1aca8f16-a17c-4a99-96a9-a67302d0a430'),   -- RKS GLOBAL LOGISTICS PRIVATE LIMITED
  ('quick_minutes', '60'),        -- newest page of invoices and of bills, every hour
  ('full_hours', '6'),            -- every page since from_date, every 6 hours (catches edits, payments, deletions)
  ('backlog_minutes', '10'),      -- while documents still wait for their detail read (first days), a detail-only run every 10 minutes
  ('detail_per_run', '50'),       -- detail reads per run (one Zoho call each)
  ('daily_call_cap', '400'),      -- Zoho calls a day for this sync (IST day)
  ('shared_ceiling', '1600'),     -- this sync stops when it and the bank feed together reach this many calls today (Zoho allows 2000)
  ('from_date', '2026-04-01')     -- documents dated before this are not read (RKS bookings in the ERP start in FY 2026-27)
on conflict (key) do nothing;

create or replace function public.zoho_books_cfg(p_key text, p_default text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.zoho_books_config where key = p_key), p_default)
$$;
revoke all on function public.zoho_books_cfg(text, text) from public, anon, authenticated;

create or replace function public.zoho_books_tenant_on(p_tenant uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_tenant is not null and p_tenant::text = any (string_to_array(replace(public.zoho_books_cfg('tenants', ''), ' ', ''), ','))
$$;
revoke all on function public.zoho_books_tenant_on(uuid) from public, anon, authenticated;

-- 2. viewers -----------------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_books_viewers (
  tenant_id uuid not null references public.tenants(id),
  user_id uuid not null,
  note text not null default '',
  added_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
alter table public.zoho_books_viewers enable row level security;
revoke all on public.zoho_books_viewers from anon, authenticated;
grant select on public.zoho_books_viewers to service_role;
-- Sudarshan Birwedkar, RKS (Ameya: "only for admin and sudarshan sir"). Only if that user exists.
insert into public.zoho_books_viewers (tenant_id, user_id, note)
select '1aca8f16-a17c-4a99-96a9-a67302d0a430', p.id, 'Sudarshan Birwedkar (Ameya, 19 Dec)'
  from public.profiles p where p.id = 'be7d3715-3883-4584-82d2-323e96d64cc8'
on conflict do nothing;

-- Admin of the open company, or a listed viewer of it, signed in and active. Only for a company the sync runs for.
create or replace function public.zoho_books_can_view() returns boolean
language sql stable security definer set search_path = public as $$
  select public.zoho_books_tenant_on(public.auth_tenant_id())
     and (public.is_admin()
          or exists (select 1 from public.zoho_books_viewers v join public.profiles p on p.id = v.user_id
                      where v.tenant_id = public.auth_tenant_id() and v.user_id = auth.uid() and p.status = 'Active'))
$$;
revoke all on function public.zoho_books_can_view() from public, anon;
grant execute on function public.zoho_books_can_view() to authenticated;

-- 3. documents ---------------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_books_docs (
  tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('invoice', 'bill')),
  zoho_id text not null,
  number text not null default '',
  reference text not null default '',
  party_name text not null default '',
  zoho_contact_id text not null default '',
  doc_date date,
  due_date date,
  status text not null default '',
  currency text not null default 'INR',
  exchange_rate numeric not null default 1,
  total numeric not null default 0,
  balance numeric not null default 0,
  sub_total numeric,                 -- before tax, in the document's currency (from the detail read)
  tax_total numeric,
  match_text text not null default '', -- notes, custom fields, line names and descriptions (from the detail read), for matching
  last_modified text not null default '',
  detail_modified text,              -- last_modified of the detail that was read; differs from last_modified = read it again
  ff_shipment_id uuid references public.ff_shipments(id) on delete set null,
  match_on text,                     -- ERP, Booking no., BL, Line booking no., Container, Picked
  match_state text not null default 'none' check (match_state in ('auto', 'suggested', 'ambiguous', 'none', 'picked', 'not_booking')),
  candidates uuid[] not null default '{}',
  picked_by text, picked_at timestamptz,
  first_seen_at timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (tenant_id, kind, zoho_id)
);
create index if not exists zoho_books_docs_ff on public.zoho_books_docs (tenant_id, ff_shipment_id) where removed_at is null;
create index if not exists zoho_books_docs_state on public.zoho_books_docs (tenant_id, match_state, doc_date desc) where removed_at is null;
alter table public.zoho_books_docs enable row level security;
revoke all on public.zoho_books_docs from anon, authenticated;
grant select, insert, update, delete on public.zoho_books_docs to service_role;

-- 4. runs and state ----------------------------------------------------------------------------------------------------------------
create table if not exists public.zoho_books_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  kind text not null check (kind in ('quick', 'full', 'detail')),
  manual boolean not null default false,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  api_calls integer not null default 0,
  summary jsonb,
  error text
);
create index if not exists zoho_books_runs_tenant on public.zoho_books_runs (tenant_id, started_at desc);
alter table public.zoho_books_runs enable row level security;
revoke all on public.zoho_books_runs from anon, authenticated;
grant select, insert, update, delete on public.zoho_books_runs to service_role;

create table if not exists public.zoho_books_state (
  tenant_id uuid primary key references public.tenants(id),
  last_ok_at timestamptz,
  last_full_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  fail_count integer not null default 0
);
alter table public.zoho_books_state enable row level security;
revoke all on public.zoho_books_state from anon, authenticated;
grant select, insert, update, delete on public.zoho_books_state to service_role;

-- 5. doors -------------------------------------------------------------------------------------------------------------------------
create or replace function public.zoho_books_calls_today(p_tenant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(sum(api_calls), 0)::int from public.zoho_books_runs
   where tenant_id = p_tenant and started_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
$$;
revoke all on function public.zoho_books_calls_today(uuid) from public, anon, authenticated;

-- Calls this sync may still make today: under its own cap, and under the ceiling it shares with the bank feed (1890), if installed.
create or replace function public.zoho_books_budget(p_tenant uuid) returns integer
language plpgsql stable security definer set search_path = public as $$
declare v_mine int := public.zoho_books_calls_today(p_tenant); v_bank int := 0;
begin
  if to_regprocedure('public.zoho_bank_calls_today(uuid)') is not null then
    execute 'select public.zoho_bank_calls_today($1)' into v_bank using p_tenant;
  end if;
  return greatest(0, least(public.zoho_books_cfg('daily_call_cap', '400')::int - v_mine,
                           public.zoho_books_cfg('shared_ceiling', '1600')::int - v_mine - coalesce(v_bank, 0)));
end $$;
revoke all on function public.zoho_books_budget(uuid) from public, anon, authenticated;

create or replace function public.zoho_books_detail_pending(p_tenant uuid) returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.zoho_books_docs
   where tenant_id = p_tenant and removed_at is null and detail_modified is distinct from last_modified
$$;
revoke all on function public.zoho_books_detail_pending(uuid) from public, anon, authenticated;

-- Starts a run, or null: one running (started under 3 minutes ago, not finished), "Sync now" under 30 seconds after the last run,
-- or no calls left today. Kind: full on the first run, on "Sync now" and every full_hours; quick when quick_minutes have passed;
-- detail otherwise (only when detail reads are waiting). Returns the run, its kind and the calls it may make.
create or replace function public.zoho_books_run_start(p_tenant uuid, p_manual boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s public.zoho_books_state; v_kind text; v_id uuid; v_budget int; v_last timestamptz;
begin
  if not public.zoho_books_tenant_on(p_tenant) then return null; end if;
  perform pg_advisory_xact_lock(hashtext('zoho_books_run:' || p_tenant::text));
  if exists (select 1 from public.zoho_books_runs where tenant_id = p_tenant and finished_at is null and started_at > now() - interval '3 minutes') then return null; end if;
  if p_manual and exists (select 1 from public.zoho_books_runs where tenant_id = p_tenant and started_at > now() - interval '30 seconds') then return null; end if;
  v_budget := public.zoho_books_budget(p_tenant);
  if v_budget < 1 then return null; end if;
  insert into public.zoho_books_state (tenant_id) values (p_tenant) on conflict (tenant_id) do nothing;
  select * into s from public.zoho_books_state where tenant_id = p_tenant;
  select max(started_at) into v_last from public.zoho_books_runs where tenant_id = p_tenant and kind in ('quick', 'full');
  v_kind := case when p_manual or s.last_full_at is null or s.last_full_at < now() - make_interval(hours => public.zoho_books_cfg('full_hours', '6')::int) then 'full'
                 when v_last is null or v_last < now() - make_interval(mins => public.zoho_books_cfg('quick_minutes', '60')::int) + interval '15 seconds' then 'quick'
                 else 'detail' end;
  if v_kind = 'detail' and public.zoho_books_detail_pending(p_tenant) = 0 then return null; end if;
  insert into public.zoho_books_runs (tenant_id, kind, manual) values (p_tenant, v_kind, p_manual) returning id into v_id;
  return jsonb_build_object('run_id', v_id, 'kind', v_kind, 'tenant_id', p_tenant, 'budget', v_budget,
                            'detail_per_run', public.zoho_books_cfg('detail_per_run', '50')::int, 'from_date', public.zoho_books_cfg('from_date', '2026-04-01'));
end $$;
revoke all on function public.zoho_books_run_start(uuid, boolean) from public, anon, authenticated;
grant execute on function public.zoho_books_run_start(uuid, boolean) to service_role;

create or replace function public.zoho_books_run_finish(p_run uuid, p_calls integer, p_error text, p_summary jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.zoho_books_runs;
begin
  update public.zoho_books_runs set finished_at = now(), api_calls = greatest(coalesce(p_calls, 0), 0), error = left(p_error, 500), summary = p_summary
   where id = p_run and finished_at is null returning * into r;
  if r.id is null then return; end if;
  if p_error is null then
    update public.zoho_books_state set last_ok_at = now(), fail_count = 0, last_error = null, last_error_at = null,
           last_full_at = case when r.kind = 'full' then now() else last_full_at end
     where tenant_id = r.tenant_id;
  else
    update public.zoho_books_state set fail_count = fail_count + 1, last_error = left(p_error, 500), last_error_at = now() where tenant_id = r.tenant_id;
  end if;
  delete from public.zoho_books_runs where tenant_id = r.tenant_id and started_at < now() - interval '14 days';
end $$;
revoke all on function public.zoho_books_run_finish(uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_books_run_finish(uuid, integer, text, jsonb) to service_role;

-- The words a key can be found as in a text: every run of letters and digits (so RKSF2627000018 is not found inside
-- RKSF26270000181), every word with its dashes, slashes and dots taken out (so "RKSF-2627-000018" finds RKSF2627000018), and
-- container numbers written with a space or dash ("CSNU 225414-0" finds CSNU2254140).
create or replace function public._zoho_books_tokens(p_text text) returns text[]
language sql immutable set search_path = public as $$
  select coalesce(array_agg(distinct t), '{}') from (
    select m[1] t from regexp_matches(upper(coalesce(p_text, '')), '([A-Z0-9]+)', 'g') m
    union select regexp_replace(w, '[^A-Z0-9]', '', 'g') from regexp_split_to_table(upper(coalesce(p_text, '')), '[[:space:],;:()|]+') w
    union select m[1] || m[2] || m[3] from regexp_matches(upper(coalesce(p_text, '')), '(?:^|[^A-Z0-9])([A-Z]{4})[ ./-]?([0-9]{6})[ ./-]?([0-9])(?![0-9])', 'g') m) x
   where length(t) >= 6
$$;
revoke all on function public._zoho_books_tokens(text) from public, anon, authenticated;

create or replace function public._zoho_books_key(p text) returns text
language sql immutable set search_path = public as $$
  select case when length(k) >= 6 then k end from (select regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]', '', 'g') k) x
$$;
revoke all on function public._zoho_books_key(text) from public, anon, authenticated;

-- Works out the booking of one document (unless a person decided it). Returns the state it set.
create or replace function public._zoho_books_match(p_tenant uuid, p_kind text, p_zoho_id text) returns text
language plpgsql security definer set search_path = public as $$
declare d public.zoho_books_docs; v_tok text[]; v_ff uuid; v_ids uuid[]; v_on text; v_state text; tier record;
begin
  select * into d from public.zoho_books_docs where tenant_id = p_tenant and kind = p_kind and zoho_id = p_zoho_id;
  if d.zoho_id is null or d.match_state in ('picked', 'not_booking') then return d.match_state; end if;

  -- ERP: the ERP itself put this document in Zoho
  if p_kind = 'invoice' then
    select i.ff_shipment_id into v_ff from public.invoices i
     where i.tenant_id = p_tenant and i.zoho_invoice_id = p_zoho_id and i.ff_shipment_id is not null and i.deleted_at is null limit 1;
  elsif to_regclass('public.vendor_bills') is not null and to_regclass('public.zoho_bills') is not null then
    execute 'select vb.ff_shipment_id from public.zoho_bills zb join public.vendor_bills vb on vb.id = zb.bill_id
              where zb.tenant_id = $1 and zb.zoho_bill_id = $2 and vb.ff_shipment_id is not null limit 1' into v_ff using p_tenant, p_zoho_id;
  end if;
  if v_ff is not null then
    update public.zoho_books_docs set ff_shipment_id = v_ff, match_on = 'ERP', match_state = 'auto', candidates = array[v_ff]
     where tenant_id = p_tenant and kind = p_kind and zoho_id = p_zoho_id;
    return 'auto';
  end if;

  v_tok := public._zoho_books_tokens(concat_ws(' ', d.number, d.reference, d.match_text));
  -- booking number, then BL, then the line's / carrier's / agent's booking number: the first tier that finds anything decides
  for tier in
    select * from (values (1, 'Booking no.'), (2, 'BL'), (3, 'Line booking no.')) t(n, label) order by n
  loop
    select coalesce(array_agg(distinct s.id), '{}') into v_ids
      from public.ff_shipments s
     where s.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false)
       and case tier.n
             when 1 then public._zoho_books_key(s.ref) = any (v_tok)
             when 2 then public._zoho_books_key(s.mbl_no) = any (v_tok) or public._zoho_books_key(s.hbl_no) = any (v_tok)
             else public._zoho_books_key(s.line_booking_no) = any (v_tok) or public._zoho_books_key(s.carrier_booking_ref) = any (v_tok)
                  or public._zoho_books_key(s.agent_booking_no) = any (v_tok)
           end;
    if cardinality(v_ids) > 0 then v_on := tier.label; exit; end if;
  end loop;

  -- container number: a suggestion only (a container comes back on later bookings)
  if cardinality(coalesce(v_ids, '{}')) = 0 then
    select coalesce(array_agg(distinct s.id), '{}') into v_ids
      from public.ff_containers c join public.ff_shipments s on s.id = c.ff_shipment_id
     where c.tenant_id = p_tenant and s.deleted_at is null and not coalesce(s.is_test, false)
       and length(public._zoho_books_key(c.container_no)) = 11 and public._zoho_books_key(c.container_no) = any (v_tok);
    if cardinality(v_ids) > 0 then v_on := 'Container'; end if;
  end if;

  v_state := case when cardinality(coalesce(v_ids, '{}')) = 0 then 'none'
                  when cardinality(v_ids) > 1 then 'ambiguous'
                  when v_on = 'Container' then 'suggested'
                  else 'auto' end;
  update public.zoho_books_docs
     set ff_shipment_id = case when v_state = 'auto' then v_ids[1] end,
         match_on = case when v_state = 'none' then null else v_on end,
         match_state = v_state, candidates = coalesce(v_ids, '{}')
   where tenant_id = p_tenant and kind = p_kind and zoho_id = p_zoho_id
     and (ff_shipment_id, match_on, match_state, candidates) is distinct from
         (case when v_state = 'auto' then v_ids[1] end, case when v_state = 'none' then null else v_on end, v_state, coalesce(v_ids, '{}'));
  return v_state;
end $$;
revoke all on function public._zoho_books_match(uuid, text, text) from public, anon, authenticated;

-- Saves the list rows of one run. p_docs: [{kind, zoho_id, number, reference, party_name, zoho_contact_id, date, due_date, status,
-- currency, exchange_rate, total, balance, last_modified}]. p_complete: the kinds whose every page since from_date was read in this
-- run; a saved document of that kind dated from from_date on that Zoho no longer lists is marked removed.
-- Returns counts and the documents whose detail should be read next (newest first, up to p_detail_limit).
create or replace function public.zoho_books_ingest(p_tenant uuid, p_docs jsonb, p_complete text[], p_detail_limit integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_new int := 0; v_changed int := 0; v_removed int := 0; v_n int; v_from date := public.zoho_books_cfg('from_date', '2026-04-01')::date;
        k text; r record; v_need jsonb; v_ids text[];
begin
  if not public.zoho_books_tenant_on(p_tenant) then raise exception 'The Zoho sales and purchases sync is not on for this company.'; end if;
  create temp table if not exists _zb_touched (kind text, zoho_id text) on commit drop;
  truncate _zb_touched;

  with rows as (
    select distinct on (x.kind, x.zoho_id) x.* from jsonb_to_recordset(coalesce(p_docs, '[]'::jsonb)) as x(kind text, zoho_id text, number text, reference text,
           party_name text, zoho_contact_id text, date date, due_date date, status text, currency text, exchange_rate numeric, total numeric, balance numeric, last_modified text)
     where x.kind in ('invoice', 'bill') and coalesce(x.zoho_id, '') <> ''
  ), up as (
    insert into public.zoho_books_docs as t (tenant_id, kind, zoho_id, number, reference, party_name, zoho_contact_id, doc_date, due_date, status, currency,
           exchange_rate, total, balance, last_modified)
    select p_tenant, x.kind, x.zoho_id, coalesce(x.number, ''), coalesce(x.reference, ''), coalesce(x.party_name, ''), coalesce(x.zoho_contact_id, ''), x.date, x.due_date,
           lower(coalesce(x.status, '')), upper(coalesce(nullif(x.currency, ''), 'INR')), coalesce(nullif(x.exchange_rate, 0), 1), coalesce(x.total, 0), coalesce(x.balance, 0),
           coalesce(x.last_modified, '')
      from rows x
    on conflict (tenant_id, kind, zoho_id) do update set
      number = excluded.number, reference = excluded.reference, party_name = excluded.party_name, zoho_contact_id = excluded.zoho_contact_id,
      doc_date = excluded.doc_date, due_date = excluded.due_date, status = excluded.status, currency = excluded.currency,
      exchange_rate = excluded.exchange_rate, total = excluded.total, balance = excluded.balance, last_modified = excluded.last_modified,
      changed_at = now(), removed_at = null
    where (t.number, t.reference, t.party_name, t.zoho_contact_id, t.doc_date, t.due_date, t.status, t.currency, t.exchange_rate, t.total, t.balance, t.last_modified, t.removed_at)
          is distinct from (excluded.number, excluded.reference, excluded.party_name, excluded.zoho_contact_id, excluded.doc_date, excluded.due_date,
                            excluded.status, excluded.currency, excluded.exchange_rate, excluded.total, excluded.balance, excluded.last_modified, null::timestamptz)
    returning t.kind, t.zoho_id, (xmax = 0) as inserted
  ), ins as (insert into _zb_touched select kind, zoho_id from up returning 1)
  select count(*) filter (where inserted), count(*) filter (where not inserted) into v_new, v_changed from up;

  foreach k in array coalesce(p_complete, '{}') loop
    select coalesce(array_agg(x->>'zoho_id'), '{}') into v_ids from jsonb_array_elements(coalesce(p_docs, '[]'::jsonb)) x where x->>'kind' = k;
    update public.zoho_books_docs d set removed_at = now(), changed_at = now()
     where d.tenant_id = p_tenant and d.kind = k and d.removed_at is null and d.doc_date >= v_from
       and not (d.zoho_id = any (v_ids));
    get diagnostics v_n = row_count;
    v_removed := v_removed + v_n;
  end loop;

  -- a changed number or reference can change the match; so can a new booking number typed in the ERP since (unmatched rows)
  for r in select distinct t.kind, t.zoho_id from _zb_touched t
           union select d.kind, d.zoho_id from public.zoho_books_docs d
                  where d.tenant_id = p_tenant and d.removed_at is null and d.match_state in ('none', 'ambiguous', 'suggested') loop
    perform public._zoho_books_match(p_tenant, r.kind, r.zoho_id);
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'zoho_id', zoho_id)), '[]'::jsonb) into v_need from (
    select kind, zoho_id from public.zoho_books_docs
     where tenant_id = p_tenant and removed_at is null and detail_modified is distinct from last_modified
     order by doc_date desc nulls last, zoho_id limit greatest(coalesce(p_detail_limit, 0), 0)) n;
  return jsonb_build_object('docs_new', v_new, 'docs_changed', v_changed, 'docs_removed', v_removed, 'need_detail', v_need,
                            'detail_pending', public.zoho_books_detail_pending(p_tenant));
end $$;
revoke all on function public.zoho_books_ingest(uuid, jsonb, text[], integer) from public, anon, authenticated;
grant execute on function public.zoho_books_ingest(uuid, jsonb, text[], integer) to service_role;

-- The documents whose detail should be read next (a detail-only run, which reads no list page).
create or replace function public.zoho_books_need_detail(p_tenant uuid, p_limit integer) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'zoho_id', zoho_id)), '[]'::jsonb) from (
    select kind, zoho_id from public.zoho_books_docs
     where tenant_id = p_tenant and removed_at is null and detail_modified is distinct from last_modified
     order by doc_date desc nulls last, zoho_id limit greatest(coalesce(p_limit, 0), 0)) n
$$;
revoke all on function public.zoho_books_need_detail(uuid, integer) from public, anon, authenticated;
grant execute on function public.zoho_books_need_detail(uuid, integer) to service_role;

-- Saves detail reads: [{kind, zoho_id, sub_total, tax_total, total, exchange_rate, last_modified, match_text}], then matches them again.
create or replace function public.zoho_books_ingest_detail(p_tenant uuid, p_details jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x record; n int := 0; v_auto int := 0; v_st text;
begin
  if not public.zoho_books_tenant_on(p_tenant) then raise exception 'The Zoho sales and purchases sync is not on for this company.'; end if;
  for x in select * from jsonb_to_recordset(coalesce(p_details, '[]'::jsonb)) as y(kind text, zoho_id text, sub_total numeric, tax_total numeric, total numeric,
           exchange_rate numeric, last_modified text, match_text text) loop
    update public.zoho_books_docs set
      sub_total = x.sub_total, tax_total = x.tax_total, total = coalesce(x.total, total),
      exchange_rate = coalesce(nullif(x.exchange_rate, 0), exchange_rate),
      match_text = left(coalesce(x.match_text, ''), 6000),
      last_modified = coalesce(nullif(x.last_modified, ''), last_modified),
      detail_modified = coalesce(nullif(x.last_modified, ''), last_modified), changed_at = now()
     where tenant_id = p_tenant and kind = x.kind and zoho_id = x.zoho_id;
    if found then
      n := n + 1;
      v_st := public._zoho_books_match(p_tenant, x.kind, x.zoho_id);
      if v_st = 'auto' then v_auto := v_auto + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('details_saved', n, 'matched', v_auto, 'detail_pending', public.zoho_books_detail_pending(p_tenant));
end $$;
revoke all on function public.zoho_books_ingest_detail(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.zoho_books_ingest_detail(uuid, jsonb) to service_role;

-- INR value before tax: the detail's sub-total at the document's rate; the total when the detail has not been read yet.
create or replace function public._zoho_books_inr(d public.zoho_books_docs) returns numeric
language sql immutable set search_path = public as $$
  select round(coalesce(d.sub_total, d.total, 0) * coalesce(nullif(d.exchange_rate, 0), 1), 2)
$$;
revoke all on function public._zoho_books_inr(public.zoho_books_docs) from public, anon, authenticated;

-- A document counts toward a booking's sales or purchases when it is matched (by the server or a person), not void and not a draft.
create or replace function public._zoho_books_counts(d public.zoho_books_docs) returns boolean
language sql immutable set search_path = public as $$
  select d.removed_at is null and d.match_state in ('auto', 'picked') and d.ff_shipment_id is not null and d.status not in ('void', 'draft')
$$;
revoke all on function public._zoho_books_counts(public.zoho_books_docs) from public, anon, authenticated;

create or replace function public._zoho_books_doc_json(d public.zoho_books_docs) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('kind', d.kind, 'zoho_id', d.zoho_id, 'number', d.number, 'reference', d.reference, 'party', d.party_name,
    'date', d.doc_date, 'due_date', d.due_date, 'status', d.status, 'currency', d.currency, 'exchange_rate', d.exchange_rate, 'total', d.total,
    'balance', d.balance, 'sub_total', d.sub_total, 'inr', public._zoho_books_inr(d), 'detail_read', d.detail_modified is not null,
    'match_on', d.match_on, 'match_state', d.match_state, 'picked_by', d.picked_by, 'counts', public._zoho_books_counts(d),
    'ff_id', d.ff_shipment_id, 'ff_ref', (select s.ref from public.ff_shipments s where s.id = d.ff_shipment_id),
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'ref', s.ref, 'customer', s.customer_name) order by s.ref)
                              from public.ff_shipments s where s.id = any (d.candidates)), '[]'::jsonb))
$$;
revoke all on function public._zoho_books_doc_json(public.zoho_books_docs) from public, anon, authenticated;

-- Screens ---------------------------------------------------------------------------------------------------------------------------
-- What the screens need to decide whether to show anything. Never raises: someone who may not see it gets can_view false only.
create or replace function public.zoho_books_access() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); s public.zoho_books_state; v_last timestamptz; v_running boolean;
begin
  if not public.zoho_books_can_view() then return jsonb_build_object('can_view', false); end if;
  select * into s from public.zoho_books_state where tenant_id = v_t;
  select max(started_at) into v_last from public.zoho_books_runs where tenant_id = v_t;
  select exists (select 1 from public.zoho_books_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') into v_running;
  return jsonb_build_object('can_view', true, 'admin', public.is_admin(),
    'viewer', exists (select 1 from public.zoho_books_viewers where tenant_id = v_t and user_id = auth.uid()),
    'enabled', public.zoho_books_cfg('enabled', 'off') = 'on',
    'connected', exists (select 1 from public.zoho_connections where tenant_id = v_t and connected),
    'quick_minutes', public.zoho_books_cfg('quick_minutes', '60')::int, 'from_date', public.zoho_books_cfg('from_date', '2026-04-01'),
    'calls_today', public.zoho_books_calls_today(v_t), 'daily_call_cap', public.zoho_books_cfg('daily_call_cap', '400')::int,
    'detail_pending', public.zoho_books_detail_pending(v_t),
    'last_ok_at', s.last_ok_at, 'last_run_at', v_last, 'running', v_running, 'last_error', s.last_error, 'last_error_at', s.last_error_at);
end $$;
revoke all on function public.zoho_books_access() from public, anon;
grant execute on function public.zoho_books_access() to authenticated;

-- One booking: its Zoho sales and purchases, totals before tax in INR, and the margin. Container suggestions for it are listed apart.
create or replace function public.zoho_books_for_booking(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); v_sales numeric; v_buy numeric;
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t) then raise exception 'That booking is not in this company.' using errcode = 'no_data_found'; end if;
  select coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0), coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0)
    into v_sales, v_buy
    from public.zoho_books_docs d where d.tenant_id = v_t and d.ff_shipment_id = p_ff and public._zoho_books_counts(d);
  return jsonb_build_object(
    'sales', v_sales, 'purchases', v_buy, 'margin', v_sales - v_buy,
    'docs', coalesce((select jsonb_agg(public._zoho_books_doc_json(d) order by d.kind desc, d.doc_date desc nulls last, d.number)
                        from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id = p_ff), '[]'::jsonb),
    'suggested', coalesce((select jsonb_agg(public._zoho_books_doc_json(d) order by d.doc_date desc nulls last)
                             from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id is null
                              and d.match_state in ('suggested', 'ambiguous') and p_ff = any (d.candidates)), '[]'::jsonb),
    'pending_detail', (select count(*) from public.zoho_books_docs d where d.tenant_id = v_t and d.removed_at is null and d.ff_shipment_id = p_ff and d.detail_modified is null));
end $$;
revoke all on function public.zoho_books_for_booking(uuid) from public, anon;
grant execute on function public.zoho_books_for_booking(uuid) to authenticated;

-- Every booking with Zoho documents dated in the period (or no period): sales, purchases and margin before tax in INR, plus what
-- is left unmatched in the period.
create or replace function public.zoho_books_by_booking(p_from date default null, p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(x order by x->>'ref' desc) from (
        select jsonb_build_object('ff_id', s.id, 'ref', s.ref, 'customer', s.customer_name, 'booking_type', s.booking_type,
               'sales', coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0),
               'purchases', coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0),
               'margin', coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0) - coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0),
               'invoices', count(*) filter (where d.kind = 'invoice'), 'bills', count(*) filter (where d.kind = 'bill'),
               'sales_balance', coalesce(sum(d.balance * coalesce(nullif(d.exchange_rate, 0), 1)) filter (where d.kind = 'invoice'), 0),
               'purchase_balance', coalesce(sum(d.balance * coalesce(nullif(d.exchange_rate, 0), 1)) filter (where d.kind = 'bill'), 0)) x
          from public.zoho_books_docs d join public.ff_shipments s on s.id = d.ff_shipment_id
         where d.tenant_id = v_t and public._zoho_books_counts(d)
           and (p_from is null or d.doc_date >= p_from) and (p_to is null or d.doc_date <= p_to)
         group by s.id, s.ref, s.customer_name, s.booking_type) q), '[]'::jsonb),
    'unmatched', (select jsonb_build_object(
        'invoices', count(*) filter (where d.kind = 'invoice'), 'bills', count(*) filter (where d.kind = 'bill'),
        'sales', coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'invoice'), 0),
        'purchases', coalesce(sum(public._zoho_books_inr(d)) filter (where d.kind = 'bill'), 0))
        from public.zoho_books_docs d
       where d.tenant_id = v_t and d.removed_at is null and d.match_state in ('none', 'ambiguous', 'suggested') and d.status not in ('void', 'draft')
         and (p_from is null or d.doc_date >= p_from) and (p_to is null or d.doc_date <= p_to)));
end $$;
revoke all on function public.zoho_books_by_booking(date, date) from public, anon;
grant execute on function public.zoho_books_by_booking(date, date) to authenticated;

-- The review list: documents with no booking, two or more possible bookings, or a container suggestion. Newest first, 500 at most.
create or replace function public.zoho_books_review(p_kind text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  return coalesce((select jsonb_agg(public._zoho_books_doc_json(d) order by d.doc_date desc nulls last, d.number)
      from public.zoho_books_docs d
     where (d.tenant_id, d.kind, d.zoho_id) in (
        select q.tenant_id, q.kind, q.zoho_id from public.zoho_books_docs q
         where q.tenant_id = v_t and q.removed_at is null and q.match_state in ('none', 'ambiguous', 'suggested') and q.status not in ('void')
           and (p_kind is null or q.kind = p_kind)
         order by q.doc_date desc nulls last, q.number limit 500)), '[]'::jsonb);
end $$;
revoke all on function public.zoho_books_review(text) from public, anon;
grant execute on function public.zoho_books_review(text) to authenticated;

-- A person links a document to a booking (p_ff), says it is not a booking document (p_not_booking), or hands it back to the
-- server's matching (both empty). Only in the ERP: nothing is written to Zoho.
create or replace function public.zoho_books_pick(p_kind text, p_zoho_id text, p_ff uuid default null, p_not_booking boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id(); d public.zoho_books_docs; v_me text;
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  select * into d from public.zoho_books_docs where tenant_id = v_t and kind = p_kind and zoho_id = p_zoho_id for update;
  if d.zoho_id is null then raise exception 'That Zoho document is not in the list.' using errcode = 'no_data_found'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  if p_ff is not null then
    if not exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v_t and deleted_at is null) then
      raise exception 'Pick a booking of this company.' using errcode = 'restrict_violation';
    end if;
    update public.zoho_books_docs set ff_shipment_id = p_ff, match_on = 'Picked', match_state = 'picked', picked_by = coalesce(v_me, 'user'), picked_at = now()
     where tenant_id = v_t and kind = p_kind and zoho_id = p_zoho_id;
  elsif coalesce(p_not_booking, false) then
    update public.zoho_books_docs set ff_shipment_id = null, match_on = null, match_state = 'not_booking', picked_by = coalesce(v_me, 'user'), picked_at = now()
     where tenant_id = v_t and kind = p_kind and zoho_id = p_zoho_id;
  else
    update public.zoho_books_docs set match_state = 'none', ff_shipment_id = null, match_on = null, picked_by = null, picked_at = null
     where tenant_id = v_t and kind = p_kind and zoho_id = p_zoho_id;
    perform public._zoho_books_match(v_t, p_kind, p_zoho_id);
  end if;
  if to_regprocedure('public.audit_event(text, text, uuid, jsonb)') is not null then
    perform public.audit_event('ZOHO_DOC_BOOKING', 'ff_shipments', coalesce(p_ff, d.ff_shipment_id),
      jsonb_build_object('kind', p_kind, 'zoho_id', p_zoho_id, 'number', d.number, 'not_booking', coalesce(p_not_booking, false), 'was', d.ff_shipment_id));
  end if;
  select * into d from public.zoho_books_docs where tenant_id = v_t and kind = p_kind and zoho_id = p_zoho_id;
  return public._zoho_books_doc_json(d);
end $$;
revoke all on function public.zoho_books_pick(text, text, uuid, boolean) from public, anon;
grant execute on function public.zoho_books_pick(text, text, uuid, boolean) to authenticated;

-- "Sync now": someone who may see it, the company connected, calls left today.
create or replace function public.zoho_books_manual_start() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_t uuid := public.auth_tenant_id();
begin
  if not public.zoho_books_can_view() then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.zoho_connections where tenant_id = v_t and connected) then raise exception 'Zoho is not connected for this company.'; end if;
  if public.zoho_books_budget(v_t) < 1 then raise exception 'Today''s Zoho call allowance for this sync is used up. It starts again at midnight.'; end if;
  return public.zoho_books_run_start(v_t, true);
end $$;
revoke all on function public.zoho_books_manual_start() from public, anon;
grant execute on function public.zoho_books_manual_start() to authenticated;

-- The schedule (1951, every 10 minutes). Calls zoho-books-sync for each company that is due: not running, calls left today, past
-- its back-off after a failure (2, 4, 8 … up to 60 minutes), and quick_minutes since its last list read, or backlog_minutes since
-- its last run while detail reads wait. Returns how many calls it sent.
create or replace function public.zoho_books_tick() returns integer
language plpgsql security definer set search_path = public as $$
declare v_t uuid; s public.zoho_books_state; v_last timestamptz; v_list timestamptz; v_sent int := 0; v_url text; v_key text; v_due boolean;
begin
  if public.zoho_books_cfg('enabled', 'off') <> 'on' or to_regnamespace('net') is null then return 0; end if;
  v_url := public.zoho_books_cfg('function_url', ''); v_key := public.zoho_books_cfg('cron_key', '');
  if v_url = '' or v_key = '' then return 0; end if;
  for v_t in select c.tenant_id from public.zoho_connections c where c.connected and public.zoho_books_tenant_on(c.tenant_id) loop
    if exists (select 1 from public.zoho_books_runs where tenant_id = v_t and finished_at is null and started_at > now() - interval '3 minutes') then continue; end if;
    if public.zoho_books_budget(v_t) < 3 then continue; end if;
    select * into s from public.zoho_books_state where tenant_id = v_t;
    if coalesce(s.fail_count, 0) > 0 and s.last_error_at > now() - least(60, power(2, least(s.fail_count, 6))::int) * interval '1 minute' then continue; end if;
    select max(started_at) into v_last from public.zoho_books_runs where tenant_id = v_t;
    select max(started_at) into v_list from public.zoho_books_runs where tenant_id = v_t and kind in ('quick', 'full');
    v_due := v_list is null or v_list < now() - make_interval(mins => public.zoho_books_cfg('quick_minutes', '60')::int) + interval '15 seconds'
          or (public.zoho_books_detail_pending(v_t) > 0
              and (v_last is null or v_last < now() - make_interval(mins => public.zoho_books_cfg('backlog_minutes', '10')::int) + interval '15 seconds'));
    if not v_due then continue; end if;
    perform net.http_post(url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-key', v_key),
                          body := jsonb_build_object('tenant_id', v_t), timeout_milliseconds := 5000);
    v_sent := v_sent + 1;
  end loop;
  return v_sent;
end $$;
revoke all on function public.zoho_books_tick() from public, anon, authenticated;
