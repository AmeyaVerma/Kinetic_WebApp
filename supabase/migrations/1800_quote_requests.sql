-- 1800 (19 Dec 2026, features list section 2, approved by Siddharth in the main chat 7:39 AM IST, "Go with this"; his words
-- 7:38 AM: "no instant quotes, customer can ask for a quote but quotes cannot be instant"): Quote requests.
--
-- Company-neutral (one tenant per row), built first for Kinetic; RKS can switch it on with its own menu item.
--
-- 1) quote_requests: a customer asks for a quote (portal, mail or phone). Sales opens it, types the SELL only (freight and local
--    charges per box, per BL or per shipment) and the validity, and sends it. Nothing is ever priced by the system.
--    Buy rates stay in rate_cards (side 'buy'), which are Admin only at RKS and Kinetic (tenants.ff_rks_rules), so the margin is
--    worked out on screen for Admins only; this table holds no buy and no margin.
-- 2) Each request is also an enquiry (SQL 1560): the enquiry is made with the request, gets the quoted freight when the quote
--    goes, turns Won when the request is booked and Lost when it is declined or closed. Enquiries stay Admin only.
--    An enquiry marked Won from the freight New booking (enquiry booking_id = ff_shipments) marks its request Booked.
-- 3) quote_settings: the quote terms printed on the quote PDF (Admin writes, staff read).
-- 4) RPCs: staff send / close / mark booked / expire; portal customers ask, read their own and accept or decline.
--
-- Status: New -> Quoted (sent; a resend makes a new version) -> Accepted / Declined / Expired -> Booked. Withdrawn = closed by us.
begin;

create table if not exists public.quote_requests (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null default public.auth_tenant_id() references public.tenants(id),
  request_no       text not null default '',
  received_at      timestamptz not null default now(),
  source           text not null default 'mail' check (source in ('portal', 'mail', 'phone', 'whatsapp', 'visit')),
  customer_party_id uuid references public.parties(id) on delete set null,
  customer_name    text not null check (length(btrim(customer_name)) > 0),
  contact_name     text,
  contact_email    text,
  contact_phone    text,
  direction        text not null default 'Export' check (direction in ('Export', 'Import')),
  service          text not null default 'NVOCC' check (service in ('NVOCC', 'Forwarding')),
  pol              text,
  pod              text,
  fpod             text,
  containers       jsonb not null default '[]'::jsonb check (jsonb_typeof(containers) = 'array'),
  cargo_date       date,
  commodity        text,
  remarks          text,
  status           text not null default 'New' check (status in ('New', 'Quoted', 'Accepted', 'Declined', 'Expired', 'Booked', 'Withdrawn')),
  -- the quote: sell only
  quote_lines      jsonb not null default '[]'::jsonb check (jsonb_typeof(quote_lines) = 'array'),
  valid_until      date,
  quote_note       text,
  quote_terms      text,
  quote_version    integer not null default 0,
  quoted_at        timestamptz,
  quoted_by        uuid,
  quoted_by_name   text,
  last_sent_at     timestamptz,
  answered_at      timestamptz,
  decline_reason   text check (decline_reason is null or decline_reason in ('rate', 'no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed')),
  wanted_rate      numeric check (wanted_rate is null or wanted_rate >= 0),
  decline_note     text,
  enquiry_id       uuid references public.enquiries(id) on delete set null,
  booking_kind     text check (booking_kind is null or booking_kind in ('nvocc', 'ff')),
  booking_id       uuid,
  booking_ref      text,
  created_by       uuid default auth.uid(),
  created_by_name  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint quote_requests_no_unique unique (tenant_id, request_no)
);
create index if not exists quote_requests_tenant_idx on public.quote_requests (tenant_id, received_at desc);
create index if not exists quote_requests_party_idx on public.quote_requests (customer_party_id);
create index if not exists quote_requests_enquiry_idx on public.quote_requests (enquiry_id);

-- One quote line: { "charge": "Ocean freight", "basis": "box" | "bl" | "shipment", "box": "20GP" | null, "amount": 950, "currency": "USD" }
create or replace function public.quote_lines_ok(p jsonb) returns boolean language sql immutable as $$
  select jsonb_typeof(p) = 'array' and jsonb_array_length(p) > 0 and not exists (
    select 1 from jsonb_array_elements(p) l
     where length(btrim(coalesce(l->>'charge', ''))) = 0
        or coalesce(l->>'basis', '') not in ('box', 'bl', 'shipment')
        or coalesce(l->>'currency', '') not in ('USD', 'INR', 'EUR', 'AED')
        or (l->>'amount') is null or (l->>'amount') !~ '^\d+(\.\d{1,2})?$')
$$;

-- The freight figure the enquiry keeps as "rate we quoted": the first per-box line whose charge says freight, else the first per-box line.
create or replace function public.quote_freight_of(p jsonb) returns table (amount numeric, currency text) language sql immutable as $$
  select (l->>'amount')::numeric, l->>'currency'
    from jsonb_array_elements(coalesce(p, '[]'::jsonb)) with ordinality as x(l, i)
   where l->>'basis' = 'box' and (l->>'amount') ~ '^\d+(\.\d{1,2})?$'
   order by (l->>'charge') !~* 'freight', i
   limit 1
$$;

create or replace function public.quote_requests_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_n int; v_enq uuid;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('quote_request_no:' || new.tenant_id::text));
    select coalesce(max(nullif(substring(q.request_no from '(\d+)$'), '')::int), 0) + 1 into v_n
      from public.quote_requests q where q.tenant_id = new.tenant_id;
    new.request_no := 'QR-' || lpad(v_n::text, 4, '0');
    new.created_at := now();
    if new.source <> 'portal' then new.created_by := auth.uid(); end if;
    new.status := 'New'; new.quote_version := 0; new.quoted_at := null; new.last_sent_at := null; new.answered_at := null;
    new.booking_kind := null; new.booking_id := null; new.booking_ref := null;
  else
    new.request_no := old.request_no; new.tenant_id := old.tenant_id; new.created_at := old.created_at;
    new.created_by := old.created_by; new.received_at := old.received_at; new.source := old.source;
    new.enquiry_id := old.enquiry_id;
    -- the quote, its answer and the booking link move only through the RPCs below (they set this flag)
    if coalesce(current_setting('app.quote_rpc', true), '') <> 'on' then
      new.status := old.status; new.quote_lines := old.quote_lines; new.valid_until := old.valid_until; new.quote_terms := old.quote_terms;
      new.quote_note := old.quote_note; new.quote_version := old.quote_version; new.quoted_at := old.quoted_at; new.quoted_by := old.quoted_by;
      new.quoted_by_name := old.quoted_by_name; new.last_sent_at := old.last_sent_at; new.answered_at := old.answered_at;
      new.decline_reason := old.decline_reason; new.wanted_rate := old.wanted_rate; new.decline_note := old.decline_note;
      new.booking_kind := old.booking_kind; new.booking_id := old.booking_id; new.booking_ref := old.booking_ref;
    end if;
  end if;
  new.customer_name := btrim(new.customer_name);
  new.contact_name := nullif(btrim(coalesce(new.contact_name, '')), '');
  new.contact_email := nullif(btrim(coalesce(new.contact_email, '')), '');
  new.contact_phone := nullif(btrim(coalesce(new.contact_phone, '')), '');
  new.pol := nullif(btrim(coalesce(new.pol, '')), '');
  new.pod := nullif(btrim(coalesce(new.pod, '')), '');
  new.fpod := nullif(btrim(coalesce(new.fpod, '')), '');
  new.commodity := nullif(btrim(coalesce(new.commodity, '')), '');
  new.remarks := nullif(btrim(coalesce(new.remarks, '')), '');
  if new.status <> 'Declined' and new.status <> 'Withdrawn' then new.decline_reason := null; new.wanted_rate := null; new.decline_note := null; end if;
  if new.decline_reason is distinct from 'rate' then new.wanted_rate := null; end if;
  new.updated_at := now();

  -- every request is also an enquiry (made here so there is never a request without one)
  if tg_op = 'INSERT' and new.enquiry_id is null then
    insert into public.enquiries (tenant_id, enquiry_date, direction, customer_party_id, customer_name, containers, pol, pod, fpod,
                                  status, comments, created_by_name)
    values (new.tenant_id, (new.received_at at time zone 'Asia/Kolkata')::date, new.direction, new.customer_party_id, new.customer_name,
            new.containers, new.pol, new.pod, new.fpod, 'Open',
            'Quote request ' || new.request_no || ' (' || new.service || ', by ' || new.source || ')' || coalesce('. ' || new.commodity, ''),
            coalesce(new.created_by_name, 'Customer portal'))
    returning id into v_enq;
    new.enquiry_id := v_enq;
  end if;
  return new;
end $$;
revoke all on function public.quote_requests_before_write() from public, anon, authenticated;

-- keep the enquiry in step: lanes and boxes while it is open, the quoted freight, Won when booked, Lost when declined or closed
create or replace function public.quote_requests_after_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare f record; e public.enquiries%rowtype;
begin
  if new.enquiry_id is null then return new; end if;
  select * into e from public.enquiries where id = new.enquiry_id;
  if not found then return new; end if;
  select * into f from public.quote_freight_of(new.quote_lines);
  if e.status = 'Open' then
    update public.enquiries set direction = new.direction, customer_party_id = new.customer_party_id, customer_name = new.customer_name,
           containers = new.containers, pol = new.pol, pod = new.pod, fpod = new.fpod,
           quoted_rate = coalesce(f.amount, quoted_rate), quoted_currency = coalesce(f.currency, quoted_currency)
     where id = e.id
       and (direction is distinct from new.direction or customer_name is distinct from new.customer_name or containers is distinct from new.containers
            or pol is distinct from new.pol or pod is distinct from new.pod or fpod is distinct from new.fpod
            or customer_party_id is distinct from new.customer_party_id
            or (f.amount is not null and (quoted_rate is distinct from f.amount or quoted_currency is distinct from f.currency)));
  end if;
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.status = 'Booked' and e.status <> 'Won' then
      update public.enquiries set status = 'Won',
             booking_id = case when new.booking_kind = 'ff' and exists (select 1 from public.ff_shipments s where s.id = new.booking_id) then new.booking_id end,
             decided_by_name = new.quoted_by_name,
             comments = concat_ws('. ', comments, 'Booked as ' || coalesce(new.booking_ref, 'a booking'))
       where id = e.id;
    elsif new.status in ('Declined', 'Withdrawn') and e.status = 'Open' then
      update public.enquiries set status = 'Lost',
             loss_reason = case when new.decline_reason = 'rate' and new.wanted_rate is null then 'customer_dropped' else coalesce(new.decline_reason, 'customer_dropped') end,
             wanted_rate = case when new.decline_reason = 'rate' then new.wanted_rate end,
             loss_note = concat_ws('. ', case when new.decline_reason = 'rate' and new.wanted_rate is null then 'Rate too high, no target rate given' end,
                                   new.decline_note, case when new.status = 'Declined' then 'Declined by the customer' else 'Closed by us' end)
       where id = e.id;
    elsif new.status in ('New', 'Quoted', 'Accepted') and e.status = 'Lost' then
      update public.enquiries set status = 'Open' where id = e.id;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.quote_requests_after_write() from public, anon, authenticated;

drop trigger if exists a00_quote_requests_before_write on public.quote_requests;
create trigger a00_quote_requests_before_write before insert or update on public.quote_requests
  for each row execute function public.quote_requests_before_write();
drop trigger if exists z00_quote_requests_after_write on public.quote_requests;
create trigger z00_quote_requests_after_write after insert or update on public.quote_requests
  for each row execute function public.quote_requests_after_write();
drop trigger if exists quote_requests_audit on public.quote_requests;
create trigger quote_requests_audit after insert or update or delete on public.quote_requests
  for each row execute function public.audit_row_change();

-- an enquiry marked Won from the freight New booking (Admin) marks its request Booked
create or replace function public.enquiries_won_books_quote()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_prev text := coalesce(current_setting('app.quote_rpc', true), '');
begin
  if new.status = 'Won' and old.status is distinct from 'Won' then
    perform set_config('app.quote_rpc', 'on', true);
    update public.quote_requests q
       set status = 'Booked', booking_kind = coalesce(q.booking_kind, case when new.booking_id is not null then 'ff' end),
           booking_id = coalesce(q.booking_id, new.booking_id),
           booking_ref = coalesce(q.booking_ref, (select s.ref from public.ff_shipments s where s.id = new.booking_id))
     where q.enquiry_id = new.id and q.status not in ('Booked', 'Withdrawn');
    perform set_config('app.quote_rpc', v_prev, true);
  end if;
  return new;
end $$;
revoke all on function public.enquiries_won_books_quote() from public, anon, authenticated;
drop trigger if exists z10_enquiries_won_books_quote on public.enquiries;
create trigger z10_enquiries_won_books_quote after update of status on public.enquiries
  for each row execute function public.enquiries_won_books_quote();

-- who may work quote requests: Admins and staff who can see NVOCC or freight bookings of the company (never portal logins)
create or replace function public.quote_staff_read() returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.can_read_ff() or public.can_read_nvocc()
$$;
create or replace function public.quote_staff_write() returns boolean language sql stable security definer set search_path = public as $$
  select public.is_admin() or public.can_write_ff() or public.can_write_nvocc()
$$;
revoke all on function public.quote_staff_read() from public, anon;
revoke all on function public.quote_staff_write() from public, anon;
grant execute on function public.quote_staff_read() to authenticated;
grant execute on function public.quote_staff_write() to authenticated;

alter table public.quote_requests enable row level security;
drop policy if exists "quote requests read" on public.quote_requests;
create policy "quote requests read" on public.quote_requests for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.quote_staff_read()));
drop policy if exists "quote requests insert" on public.quote_requests;
create policy "quote requests insert" on public.quote_requests for insert to authenticated
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.quote_staff_write()) and source <> 'portal');
drop policy if exists "quote requests update" on public.quote_requests;
create policy "quote requests update" on public.quote_requests for update to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.quote_staff_write()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.quote_staff_write()));
drop policy if exists "quote requests delete admin" on public.quote_requests;
create policy "quote requests delete admin" on public.quote_requests for delete to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
revoke all on public.quote_requests from anon;
grant select, insert, update, delete on public.quote_requests to authenticated;

-- quote terms per company
create table if not exists public.quote_settings (
  tenant_id       uuid primary key default public.auth_tenant_id() references public.tenants(id),
  terms           text,
  default_valid_days integer not null default 14 check (default_valid_days between 1 and 90),
  updated_at      timestamptz not null default now(),
  updated_by_name text
);
alter table public.quote_settings enable row level security;
drop policy if exists "quote settings read" on public.quote_settings;
create policy "quote settings read" on public.quote_settings for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.quote_staff_read()));
drop policy if exists "quote settings admin write" on public.quote_settings;
create policy "quote settings admin write" on public.quote_settings for all to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
revoke all on public.quote_settings from anon;
grant select, insert, update, delete on public.quote_settings to authenticated;
drop trigger if exists quote_settings_audit on public.quote_settings;
create trigger quote_settings_audit after insert or update or delete on public.quote_settings
  for each row execute function public.audit_row_change();

-- ── staff RPCs ────────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.quote_request_send(p_id uuid, p_lines jsonb, p_valid_until date, p_note text default null)
returns integer language plpgsql security definer set search_path = public as $$
declare q public.quote_requests%rowtype; v_terms text; v_name text;
begin
  if not public.quote_staff_write() then raise exception 'Your login cannot send quotes.' using errcode = 'insufficient_privilege'; end if;
  select * into q from public.quote_requests where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'Quote request not found.'; end if;
  if q.status in ('Booked', 'Withdrawn') then raise exception 'This request is % and cannot be quoted again.', lower(q.status); end if;
  if not public.quote_lines_ok(p_lines) then raise exception 'Every line needs a charge, per box, per BL or per shipment, a currency and an amount.'; end if;
  if p_valid_until is null or p_valid_until < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Valid until must be today or later.'; end if;
  select s.terms into v_terms from public.quote_settings s where s.tenant_id = q.tenant_id;
  select coalesce(nullif(btrim(p.name), ''), 'Sales') into v_name from public.profiles p where p.id = auth.uid();
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = 'Quoted', quote_lines = p_lines, valid_until = p_valid_until,
         quote_note = nullif(btrim(coalesce(p_note, '')), ''), quote_terms = v_terms, quote_version = quote_version + 1,
         quoted_at = coalesce(quoted_at, now()), quoted_by = coalesce(quoted_by, auth.uid()), quoted_by_name = coalesce(quoted_by_name, v_name),
         last_sent_at = now(), answered_at = null
   where id = p_id;
  perform set_config('app.quote_rpc', '', true);
  if q.customer_party_id is not null then
    perform public.portal_notify_party(q.tenant_id, q.customer_party_id, 'customer', 'quote',
      'Your quote ' || q.request_no || ' is ready',
      'Quote ' || q.request_no || ' for ' || coalesce(q.pol, '?') || ' to ' || coalesce(q.pod, '?') || ' is ready, valid until '
        || to_char(p_valid_until, 'DD Mon YYYY') || '. You can accept it in your portal.',
      '/quotes');
  end if;
  return q.quote_version + 1;
end $$;

create or replace function public.quote_request_close(p_id uuid, p_reason text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.quote_staff_write() then raise exception 'Your login cannot close quote requests.' using errcode = 'insufficient_privilege'; end if;
  if p_reason not in ('no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed', 'rate') then raise exception 'Pick why it is closed.'; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = 'Withdrawn', decline_reason = p_reason, decline_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_id and tenant_id = public.auth_tenant_id() and status not in ('Booked', 'Withdrawn');
  if not found then raise exception 'Only an open request can be closed.'; end if;
  perform set_config('app.quote_rpc', '', true);
end $$;

-- reopen a closed, declined or expired request (it goes back to New, or Quoted when a quote was sent before)
create or replace function public.quote_request_reopen(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.quote_staff_write() then raise exception 'Your login cannot reopen quote requests.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = case when quote_version > 0 then 'Quoted' else 'New' end, answered_at = null,
         valid_until = case when quote_version > 0 and valid_until < (now() at time zone 'Asia/Kolkata')::date then null else valid_until end
   where id = p_id and tenant_id = public.auth_tenant_id() and status in ('Declined', 'Withdrawn', 'Expired');
  if not found then raise exception 'Only a declined, closed or expired request can be reopened.'; end if;
  -- a quote whose date has passed needs a new date, so it goes back to New until it is sent again
  update public.quote_requests set status = 'New' where id = p_id and status = 'Quoted' and valid_until is null;
  perform set_config('app.quote_rpc', '', true);
end $$;

-- staff record the customer's answer when it came by mail or phone
create or replace function public.quote_request_answer(p_id uuid, p_accept boolean, p_reason text default null, p_wanted numeric default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.quote_staff_write() then raise exception 'Your login cannot do this.' using errcode = 'insufficient_privilege'; end if;
  if not p_accept and coalesce(p_reason, '') not in ('rate', 'no_equipment', 'no_space', 'customer_dropped', 'agent_not_confirmed') then raise exception 'Pick why the customer said no.'; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = case when p_accept then 'Accepted' else 'Declined' end, answered_at = now(),
         decline_reason = case when p_accept then null else p_reason end, wanted_rate = case when p_accept then null else p_wanted end,
         decline_note = case when p_accept then null else nullif(btrim(coalesce(p_note, '')), '') end
   where id = p_id and tenant_id = public.auth_tenant_id() and status in ('Quoted', 'Expired');
  if not found then raise exception 'Only a sent quote can be accepted or declined.'; end if;
  perform set_config('app.quote_rpc', '', true);
end $$;

create or replace function public.quote_request_booked(p_id uuid, p_kind text, p_booking_id uuid, p_ref text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.quote_staff_write() then raise exception 'Your login cannot do this.' using errcode = 'insufficient_privilege'; end if;
  if p_kind not in ('nvocc', 'ff') then raise exception 'Unknown booking kind.'; end if;
  if length(btrim(coalesce(p_ref, ''))) = 0 then raise exception 'Give the booking number.'; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = 'Booked', booking_kind = p_kind, booking_id = p_booking_id, booking_ref = btrim(p_ref)
   where id = p_id and tenant_id = public.auth_tenant_id() and status not in ('Booked', 'Withdrawn');
  if not found then raise exception 'This request is already booked or closed.'; end if;
  perform set_config('app.quote_rpc', '', true);
end $$;

-- quotes past their date (the day after valid until, India time) are Expired; runs when the list opens
create or replace function public.expire_quote_requests()
returns integer language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.quote_staff_read() then return 0; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = 'Expired'
   where tenant_id = public.auth_tenant_id() and status = 'Quoted' and valid_until < (now() at time zone 'Asia/Kolkata')::date;
  get diagnostics n = row_count;
  perform set_config('app.quote_rpc', '', true);
  return n;
end $$;

-- ── portal RPCs (customer logins only, their own company and party) ──────────────────────────────────────────────────────
create or replace function public.portal_request_quote(p_payload jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare v_party uuid := public.portal_party_id(); v_name text; v_p jsonb := public.kl_portal_clean(p_payload); v_boxes jsonb; v_no text; v_me record;
begin
  if public.portal_kind() is distinct from 'customer' or v_party is null then raise exception 'Customer portal logins only.' using errcode = 'insufficient_privilege'; end if;
  perform public.portal_role_require('operations');
  if coalesce(btrim(v_p->>'pol'), '') = '' or coalesce(btrim(v_p->>'pod'), '') = '' then raise exception 'Choose the load port and the discharge port.'; end if;
  if coalesce(btrim(v_p->>'commodity'), '') = '' then raise exception 'Say what the cargo is.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('type', left(btrim(b->>'type'), 10), 'n', least(999, (b->>'n')::int))), '[]'::jsonb) into v_boxes
    from jsonb_array_elements(case when jsonb_typeof(v_p->'containers') = 'array' then v_p->'containers' else '[]'::jsonb end) b
   where coalesce(b->>'n', '') ~ '^\d{1,3}$' and (b->>'n')::int > 0 and length(btrim(coalesce(b->>'type', ''))) > 0;
  if jsonb_array_length(v_boxes) = 0 then raise exception 'Say how many boxes of which type.'; end if;
  select coalesce(p.legal_name, p.display_name) into v_name from public.parties p where p.id = v_party;
  select name, email, phone into v_me from public.profiles where id = auth.uid();
  insert into public.quote_requests (tenant_id, source, customer_party_id, customer_name, contact_name, contact_email, contact_phone,
                                     direction, service, pol, pod, fpod, containers, cargo_date, commodity, remarks, created_by, created_by_name)
  values (public.auth_tenant_id(), 'portal', v_party, coalesce(v_name, 'Portal customer'), v_me.name, v_me.email, v_me.phone,
          case when v_p->>'direction' = 'Import' then 'Import' else 'Export' end,
          case when v_p->>'service' = 'Forwarding' then 'Forwarding' else 'NVOCC' end,
          left(btrim(v_p->>'pol'), 120), left(btrim(v_p->>'pod'), 120), left(nullif(btrim(coalesce(v_p->>'fpod', '')), ''), 120), v_boxes,
          case when coalesce(v_p->>'cargoDate', '') ~ '^\d{4}-\d{2}-\d{2}$' then (v_p->>'cargoDate')::date end,
          left(btrim(v_p->>'commodity'), 300), left(nullif(btrim(coalesce(v_p->>'remarks', '')), ''), 1000), auth.uid(), coalesce(v_me.name, 'Customer portal'))
  returning request_no into v_no;
  return v_no;
end $$;

create or replace function public.portal_my_quotes()
returns table (id uuid, request_no text, received_at timestamptz, status text, direction text, service text, pol text, pod text, fpod text,
               containers jsonb, cargo_date date, commodity text, quote_lines jsonb, valid_until date, quote_note text, quote_terms text,
               quote_version integer, last_sent_at timestamptz, answered_at timestamptz, booking_ref text)
language sql stable security definer set search_path = public as $$
  select q.id, q.request_no, q.received_at, q.status, q.direction, q.service, q.pol, q.pod, q.fpod, q.containers, q.cargo_date, q.commodity,
         case when q.quote_version > 0 then q.quote_lines else '[]'::jsonb end, case when q.quote_version > 0 then q.valid_until end,
         case when q.quote_version > 0 then q.quote_note end, case when q.quote_version > 0 then q.quote_terms end,
         q.quote_version, q.last_sent_at, q.answered_at, q.booking_ref
    from public.quote_requests q
   where public.portal_kind() = 'customer' and public.portal_party_id() is not null
     and q.tenant_id = public.auth_tenant_id() and q.customer_party_id = public.portal_party_id()
   order by q.received_at desc
   limit 200
$$;

create or replace function public.portal_answer_quote(p_id uuid, p_accept boolean, p_reason text default null, p_wanted numeric default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare q public.quote_requests%rowtype;
begin
  if public.portal_kind() is distinct from 'customer' or public.portal_party_id() is null then raise exception 'Customer portal logins only.' using errcode = 'insufficient_privilege'; end if;
  perform public.portal_role_require('operations');
  select * into q from public.quote_requests where id = p_id and tenant_id = public.auth_tenant_id() and customer_party_id = public.portal_party_id() for update;
  if not found then raise exception 'Quote not found.'; end if;
  if q.status <> 'Quoted' then raise exception 'This quote is % and cannot be answered now.', lower(q.status); end if;
  if q.valid_until < (now() at time zone 'Asia/Kolkata')::date then raise exception 'This quote has expired. Ask us for a new one.'; end if;
  if not p_accept and coalesce(p_reason, '') not in ('rate', 'customer_dropped', 'no_space', 'no_equipment') then raise exception 'Tell us why, so we can do better.'; end if;
  perform set_config('app.quote_rpc', 'on', true);
  update public.quote_requests set status = case when p_accept then 'Accepted' else 'Declined' end, answered_at = now(),
         decline_reason = case when p_accept then null else p_reason end,
         wanted_rate = case when not p_accept and p_reason = 'rate' and p_wanted >= 0 then p_wanted end,
         decline_note = case when p_accept then null else left(nullif(btrim(coalesce(p_note, '')), ''), 500) end
   where id = p_id;
  perform set_config('app.quote_rpc', '', true);
end $$;

revoke all on function public.quote_request_send(uuid, jsonb, date, text) from public, anon;
revoke all on function public.quote_request_close(uuid, text, text) from public, anon;
revoke all on function public.quote_request_reopen(uuid) from public, anon;
revoke all on function public.quote_request_answer(uuid, boolean, text, numeric, text) from public, anon;
revoke all on function public.quote_request_booked(uuid, text, uuid, text) from public, anon;
revoke all on function public.expire_quote_requests() from public, anon;
revoke all on function public.portal_request_quote(jsonb) from public, anon;
revoke all on function public.portal_my_quotes() from public, anon;
revoke all on function public.portal_answer_quote(uuid, boolean, text, numeric, text) from public, anon;
grant execute on function public.quote_request_send(uuid, jsonb, date, text) to authenticated;
grant execute on function public.quote_request_close(uuid, text, text) to authenticated;
grant execute on function public.quote_request_reopen(uuid) to authenticated;
grant execute on function public.quote_request_answer(uuid, boolean, text, numeric, text) to authenticated;
grant execute on function public.quote_request_booked(uuid, text, uuid, text) to authenticated;
grant execute on function public.expire_quote_requests() to authenticated;
grant execute on function public.portal_request_quote(jsonb) to authenticated;
grant execute on function public.portal_my_quotes() to authenticated;
grant execute on function public.portal_answer_quote(uuid, boolean, text, numeric, text) to authenticated;

commit;
