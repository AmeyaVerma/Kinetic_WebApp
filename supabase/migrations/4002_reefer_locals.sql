-- A second run stops here and changes nothing; 4002_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 4002 and signature = '(done)') then raise exception '4002 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 4002 (27 Dec 2026): Kinetic's local charges sheet for a 40' reefer export from Nhava Sheva (Siddharth's tariff PDF), kept beside the local charges per port (3600).
-- Why its own sheet: most of its lines apply only sometimes (BL fee by the number of containers, late BL by days, at actuals), and the local charges per port are put on
-- every invoice. This sheet is looked at; it puts nothing on an invoice by itself.
-- lc_sheets: every save is a new row, the newest counts, nothing is changed or deleted. lc_sheet_bookings: what is different for one booking, the same way.
-- Rights: the standard: Admins change it. One booking: Admins and the people who may make invoices. Seen by both. Kinetic only.
create table if not exists public.lc_sheets (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), code text not null, title text not null,
  rows jsonb not null check (jsonb_typeof(rows) = 'array'), remarks jsonb not null default '[]' check (jsonb_typeof(remarks) = 'array'),
  version int not null, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp(), unique (tenant_id, code, version)
);
create table if not exists public.lc_sheet_bookings (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), code text not null,
  booking_id uuid references public.bookings(id) on delete cascade, ff_shipment_id uuid references public.ff_shipments(id) on delete cascade,
  changes jsonb not null check (jsonb_typeof(changes) = 'object'), version int not null, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default clock_timestamp(),
  check (num_nonnulls(booking_id, ff_shipment_id) = 1)
);
create unique index if not exists lc_sheet_bookings_one on public.lc_sheet_bookings (code, coalesce(booking_id, ff_shipment_id), version);
create index if not exists lc_sheet_bookings_ff on public.lc_sheet_bookings (ff_shipment_id) where ff_shipment_id is not null;
create index if not exists lc_sheet_bookings_nv on public.lc_sheet_bookings (booking_id) where booking_id is not null;
do $$ declare t text; begin
  foreach t in array array['lc_sheets', 'lc_sheet_bookings'] loop
    execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from public, anon, authenticated', t); -- only through the functions below
  end loop;
end $$;

/* a line as typed -> a clean line, or a plain refusal */
create or replace function public._lc_sheet_line(r jsonb, p_named boolean) returns jsonb language plpgsql immutable set search_path = public as $$
declare v_amt numeric; v_name text := btrim(regexp_replace(coalesce(r ->> 'name', ''), '\s+', ' ', 'g'));
begin
  if p_named and length(v_name) not between 1 and 120 then raise exception 'A charge has no name.' using errcode = 'check_violation'; end if;
  if coalesce(r ->> 'amount', '') <> '' then
    if (r ->> 'amount') !~ '^\d{1,9}(\.\d{1,2})?$' then raise exception '%: % is not an amount.', v_name, r ->> 'amount' using errcode = 'check_violation'; end if;
    v_amt := (r ->> 'amount')::numeric;
  end if;
  if coalesce(r ->> 'currency', 'INR') not in ('INR', 'USD') then raise exception '%: rupees or dollars only.', v_name using errcode = 'check_violation'; end if;
  if coalesce(r ->> 'per', '') not in ('', 'container', 'bl') then raise exception '%: per container, per BL or neither.', v_name using errcode = 'check_violation'; end if;
  return jsonb_strip_nulls(jsonb_build_object('key', r ->> 'key', 'name', nullif(v_name, ''), 'per', coalesce(r ->> 'per', ''), 'currency', coalesce(r ->> 'currency', 'INR'), 'main', (r ->> 'main')::boolean, 'from', (r ->> 'from')::int, 'to', (r ->> 'to')::int))
      || jsonb_build_object('amount', v_amt); -- null = at actuals
end $$;
create or replace function public._lc_sheet_right(p_what text) returns uuid language plpgsql stable security definer set search_path = public as $$
declare v uuid := public.auth_tenant_id();
begin
  if v is null or not public.is_staff() or public._portal_fenced() or not exists (select 1 from public.tenants t where t.id = v and t.portal_code = 'kinetic')
     or not (public.is_admin() or p_what <> 'standard' and (public.can('acc.invoice.create.use') or p_what = 'see' and public.can('local_charges.page.view'))) then
    raise exception '%', case p_what when 'standard' then 'Only an Admin can change the standard rates.' when 'booking' then 'You cannot change the local charges of a booking.' else 'You cannot open the local charges.' end using errcode = 'insufficient_privilege'; end if;
  return v;
end $$;
create or replace function public.lc_sheet_get(p_code text, p_booking uuid default null, p_ff uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v uuid := public._lc_sheet_right('see'); s public.lc_sheets%rowtype; b public.lc_sheet_bookings%rowtype;
begin
  select * into s from public.lc_sheets where tenant_id = v and code = p_code order by version desc limit 1;
  if not found then return null; end if;
  select * into b from public.lc_sheet_bookings x where x.tenant_id = v and x.code = p_code and (x.booking_id = p_booking or x.ff_shipment_id = p_ff) order by x.version desc limit 1;
  return jsonb_build_object('code', s.code, 'title', s.title, 'rows', s.rows, 'remarks', s.remarks, 'version', s.version, 'by', s.created_by_name, 'at', s.created_at, 'can_edit', public.is_admin(),
    'can_booking', public.is_admin() or public.can('acc.invoice.create.use'), 'changes', coalesce(b.changes, '{}'), 'booking_version', coalesce(b.version, 0), 'booking_by', b.created_by_name, 'booking_at', b.created_at,
    'history', (select coalesce(jsonb_agg(jsonb_build_object('version', h.version, 'by', h.created_by_name, 'at', h.created_at) order by h.version desc), '[]') from (select * from public.lc_sheets where tenant_id = v and code = p_code order by version desc limit 10) h));
end $$;
/* the whole standard sheet, as a new version; refused when a colleague saved in between */
create or replace function public.lc_sheet_save(p_code text, p_rows jsonb, p_remarks jsonb, p_version int) returns int language plpgsql security definer set search_path = public as $$
declare v uuid := public._lc_sheet_right('standard'); s public.lc_sheets%rowtype; v_rows jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('lc_sheet:' || v || p_code));
  select * into s from public.lc_sheets where tenant_id = v and code = p_code order by version desc limit 1;
  if not found then raise exception 'That sheet does not exist.' using errcode = 'no_data_found'; end if;
  if s.version <> p_version then raise exception '% saved these rates while you were typing. Open them again.', coalesce(s.created_by_name, 'Somebody') using errcode = 'serialization_failure'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 60 or jsonb_typeof(p_remarks) is distinct from 'array' or jsonb_array_length(p_remarks) > 20 or length(p_remarks::text) > 6000 then raise exception 'These rates cannot be saved.' using errcode = 'check_violation'; end if;
  select jsonb_agg(public._lc_sheet_line(r || jsonb_build_object('key', coalesce(nullif(r ->> 'key', ''), 'x' || substr(md5(random()::text), 1, 8))), true) order by n) into v_rows from jsonb_array_elements(p_rows) with ordinality x(r, n);
  if (select count(distinct r ->> 'key') from jsonb_array_elements(v_rows) r) <> jsonb_array_length(v_rows) then raise exception 'A charge is in the list twice.' using errcode = 'check_violation'; end if;
  insert into public.lc_sheets (tenant_id, code, title, rows, remarks, version, created_by_name) values (v, p_code, s.title, v_rows, p_remarks, s.version + 1, (select name from public.profiles where id = auth.uid()));
  return s.version + 1;
end $$;
/* one booking: {line key: {amount, currency}}; {} = back to the standard */
create or replace function public.lc_sheet_booking_save(p_code text, p_booking uuid, p_ff uuid, p_changes jsonb, p_version int) returns int language plpgsql security definer set search_path = public as $$
declare v uuid := public._lc_sheet_right('booking'); s public.lc_sheets%rowtype; v_last public.lc_sheet_bookings%rowtype; v_out jsonb := '{}'; k text; r jsonb;
begin
  if num_nonnulls(p_booking, p_ff) <> 1 or not (exists (select 1 from public.bookings where id = p_booking and tenant_id = v) or exists (select 1 from public.ff_shipments where id = p_ff and tenant_id = v and deleted_at is null)) then
    raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  perform pg_advisory_xact_lock(hashtext('lc_sheet:' || coalesce(p_booking, p_ff) || p_code));
  select * into s from public.lc_sheets where tenant_id = v and code = p_code order by version desc limit 1;
  if not found then raise exception 'That sheet does not exist.' using errcode = 'no_data_found'; end if;
  select * into v_last from public.lc_sheet_bookings x where x.tenant_id = v and x.code = p_code and (x.booking_id = p_booking or x.ff_shipment_id = p_ff) order by x.version desc limit 1;
  if coalesce(v_last.version, 0) <> coalesce(p_version, 0) then raise exception '% changed this booking''s rates while you were typing. Open them again.', coalesce(v_last.created_by_name, 'Somebody') using errcode = 'serialization_failure'; end if;
  for k, r in select key, value from jsonb_each(coalesce(p_changes, '{}')) loop
    if not exists (select 1 from jsonb_array_elements(s.rows) x where x ->> 'key' = k) then raise exception 'A charge is no longer in the standard rates. Open them again.' using errcode = 'restrict_violation'; end if;
    r := public._lc_sheet_line(r, false); v_out := v_out || jsonb_build_object(k, jsonb_build_object('amount', r -> 'amount', 'currency', r -> 'currency'));
  end loop;
  insert into public.lc_sheet_bookings (tenant_id, code, booking_id, ff_shipment_id, changes, version, created_by_name) values (v, p_code, p_booking, p_ff, v_out, coalesce(v_last.version, 0) + 1, (select name from public.profiles where id = auth.uid()));
  return coalesce(v_last.version, 0) + 1;
end $$;
revoke all on function public._lc_sheet_line(jsonb, boolean), public._lc_sheet_right(text) from public, anon, authenticated;
revoke all on function public.lc_sheet_get(text, uuid, uuid), public.lc_sheet_save(text, jsonb, jsonb, int), public.lc_sheet_booking_save(text, uuid, uuid, jsonb, int) from public, anon;
grant execute on function public.lc_sheet_get(text, uuid, uuid), public.lc_sheet_save(text, jsonb, jsonb, int), public.lc_sheet_booking_save(text, uuid, uuid, jsonb, int) to authenticated;

insert into public.lc_sheets (tenant_id, code, title, version, created_by, created_by_name, remarks, rows)
select t.id, 'nsa-export-40rf', '40'' reefer export, Nhava Sheva', 1, null, 'the tariff PDF', $j$[
 "Taxes as applicable.", "Port ground rent as applicable.", "PTI, any other requirement or restow of a container: charges case to case.",
 "If the vessel is delayed, port storage, reefer plug-in and monitoring are on the customer's account.", "Late BL charges apply after 5 days of the vessel sailing.", "2 days of plug-in are free, after that plug-in charges apply."]$j$::jsonb, $j$[
 {"key":"thc","name":"Local THC","amount":48500,"currency":"INR","per":"container","main":true},
 {"key":"bl-5","name":"BL fee, 1 to 5 containers","amount":5500,"currency":"INR","per":"bl","main":true,"from":1,"to":5},
 {"key":"bl-6","name":"BL fee, 6 or more containers","amount":8000,"currency":"INR","per":"bl","main":true,"from":6},
 {"key":"seal","name":"Seal charges","amount":10,"currency":"USD","per":"container","main":true},
 {"key":"muc","name":"Mandatory user charges","amount":170,"currency":"INR","per":"container","main":true},
 {"key":"toll","name":"Toll charges","amount":600,"currency":"INR","per":"container","main":true},
 {"key":"reefer-doc","name":"Reefer documentation","amount":2500,"currency":"INR","per":"bl","main":true},
 {"key":"fuel","name":"Fuel surcharge","amount":15,"currency":"USD","per":"container","main":true},
 {"key":"seaway","name":"Seaway BL","amount":5500,"currency":"INR","per":"bl"},
 {"key":"surrender","name":"Surrender BL","amount":5500,"currency":"INR","per":"bl"},
 {"key":"reissue","name":"BL reissue","amount":5500,"currency":"INR","per":"bl"},
 {"key":"late-7","name":"Late or re-release BL, 5 to 7 days","amount":6000,"currency":"INR","per":"bl"},
 {"key":"late-10","name":"Late or re-release BL, 8 to 10 days","amount":12000,"currency":"INR","per":"bl"},
 {"key":"late-11","name":"Late or re-release BL, after 10 days","amount":15000,"currency":"INR","per":"bl"},
 {"key":"outstation","name":"Outstation BL release","amount":4000,"currency":"INR","per":"bl"},
 {"key":"certificate","name":"Certificate","amount":2500,"currency":"INR","per":"bl"},
 {"key":"late-si","name":"Late SI submission","amount":100,"currency":"USD","per":""},
 {"key":"amend","name":"BL amendment","amount":200,"currency":"USD","per":""},
 {"key":"switch","name":"Switch BL","amount":200,"currency":"USD","per":"bl"},
 {"key":"plugin","name":"Plug-in and monitoring","amount":null,"currency":"INR","per":""},
 {"key":"ssr","name":"SSR / VIA","amount":null,"currency":"INR","per":""}]$j$::jsonb
  from public.tenants t where t.portal_code = 'kinetic' and not exists (select 1 from public.lc_sheets x where x.tenant_id = t.id and x.code = 'nsa-export-40rf');

insert into public._functions_before (migration, signature, body) values (4002, '(done)', 'select 1');
notify pgrst, 'reload schema';
