-- 19 Dec: renumbered from 1620/1621 (another build took 1620 for the RKS customer portal).
-- 1640 · RKS BL checker runs by itself on the server (19 Dec, Ameya).
--
-- Ameya: run the RKS BL checker "automatically every 20 seconds", not only when an Admin opens RKS; "add containers found anywhere on
-- both BLs"; and "when we have SI draft, thaat means only HBL will be uploaded, so check the HBL agaisnt the SI draft".
--
-- What this adds (nothing runs until 1641 schedules it):
--   1. bl_auto_config: the key the scheduler sends to the edge function bl-auto-check, its address, on/off. Server only.
--   2. bl_auto_reads: every HBL, MBL and SI file the automatic check has read, once per reader version, with what came of it
--      (read, scanned = needs OCR in a browser, needs_ocr, skipped, error). An SI's read is kept here (SIs have no bl_checks row);
--      a browser that reads an SI keeps its read here too (bl_si_read_save), so it is read once.
--   3. bl_auto_state: per booking, the last pair of reads the server checked (HBL with MBL, or HBL with SI) and what it found.
--   4. bl_auto_runs: one row per run of the edge function (for Settings > Documents, and so two runs never overlap).
--   5. save_bl_check and bl_sync_apply accept the server (service role, through bl_auto_save_check / bl_auto_sync_apply only); every other
--      caller is checked exactly as before. The server's checks are quiet (no mail or bell), as the browser's automatic re-reads are.
--   6. bl_auto_pending / bl_auto_tick: the cheap check the scheduler runs every 20 seconds. It calls the edge function only when there is
--      work (a new or re-read file, a booking whose reads or details changed), or every 10 minutes so a new reader version is picked up.
-- RKS only, open bookings only (closed and deleted bookings are never touched). Only empty booking fields and Container info are filled,
-- as before; each fill is logged in bl_sync_log (source 'server') with before and after. Undo: 1640_undo.sql.

-- 1. config ------------------------------------------------------------------------------------------------------------------------
create table if not exists public.bl_auto_config (key text primary key, value text not null);
alter table public.bl_auto_config enable row level security;
revoke all on public.bl_auto_config from anon, authenticated;
grant select on public.bl_auto_config to service_role;
insert into public.bl_auto_config (key, value) values ('cron_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')) on conflict (key) do nothing;
insert into public.bl_auto_config (key, value) values ('function_url', 'https://llfakrxybqhrgeszicoa.supabase.co/functions/v1/bl-auto-check') on conflict (key) do nothing;
-- the reader version the edge function runs (it writes its own on every run); 1641 switches 'enabled' on
insert into public.bl_auto_config (key, value) values ('reader_version', '7') on conflict (key) do nothing;
insert into public.bl_auto_config (key, value) values ('enabled', 'off') on conflict (key) do nothing;

-- 2. reads -------------------------------------------------------------------------------------------------------------------------
create table if not exists public.bl_auto_reads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id),
  doc_file_id uuid not null references public.ff_doc_files(id),
  slot text not null check (slot in ('HBL', 'MBL', 'SI')),
  reader_version int not null,
  outcome text not null check (outcome in ('read', 'scanned', 'needs_ocr', 'skipped', 'error')),
  method text check (method in ('text', 'ocr')),
  read jsonb,
  check_id uuid references public.bl_checks(id) on delete set null,
  detail text,
  read_by text not null default 'server' check (read_by in ('server', 'browser')),
  created_at timestamptz not null default now(),
  unique (doc_file_id, reader_version)
);
create index if not exists bl_auto_reads_ff on public.bl_auto_reads (ff_shipment_id);
alter table public.bl_auto_reads enable row level security;
revoke all on public.bl_auto_reads from anon, authenticated;
grant select on public.bl_auto_reads to authenticated;
grant select, insert, update, delete on public.bl_auto_reads to service_role;
drop policy if exists "bl auto reads read" on public.bl_auto_reads;
create policy "bl auto reads read" on public.bl_auto_reads for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['rb.documents.view', 'kb.documents.view'], false)));

-- 3. state per booking -------------------------------------------------------------------------------------------------------------
create table if not exists public.bl_auto_state (
  ff_shipment_id uuid primary key references public.ff_shipments(id),
  tenant_id uuid not null references public.tenants(id),
  pair_key text not null,
  second_slot text check (second_slot in ('MBL', 'SI')),
  status text not null check (status in ('synced', 'containers added', 'nothing new', 'discrepancies', 'not confirmed', 'error')),
  detail jsonb not null default '[]'::jsonb,
  log_id uuid references public.bl_sync_log(id) on delete set null,
  checked_at timestamptz not null default now()
);
alter table public.bl_auto_state enable row level security;
revoke all on public.bl_auto_state from anon, authenticated;
grant select on public.bl_auto_state to authenticated;
grant select, insert, update, delete on public.bl_auto_state to service_role;
drop policy if exists "bl auto state read" on public.bl_auto_state;
create policy "bl auto state read" on public.bl_auto_state for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['rb.documents.view', 'kb.documents.view'], false)));

-- 4. runs --------------------------------------------------------------------------------------------------------------------------
create table if not exists public.bl_auto_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  reader_version int,
  files_read int not null default 0,
  bookings_checked int not null default 0,
  bookings_filled int not null default 0,
  summary jsonb not null default '[]'::jsonb,
  error text
);
create index if not exists bl_auto_runs_started on public.bl_auto_runs (started_at desc);
alter table public.bl_auto_runs enable row level security;
revoke all on public.bl_auto_runs from anon, authenticated;
grant select on public.bl_auto_runs to authenticated;
grant select, insert, update, delete on public.bl_auto_runs to service_role;
drop policy if exists "bl auto runs read" on public.bl_auto_runs;
-- runs name no booking or company detail in their columns, only counts; Admins of an RKS company read them (Settings > Documents)
create policy "bl auto runs read" on public.bl_auto_runs for select to authenticated
  using ((select public.is_rks_tenant(public.auth_tenant_id())) and (select public.auth_role()) = 'admin');

-- 5. the server may run the BL check and the fill --------------------------------------------------------------------------------
-- True only inside bl_auto_save_check / bl_auto_sync_apply (which set app.bl_server) AND for the service role. A signed-in person can never
-- pass both: the setting is set only by those two functions, which only the service role may run.
create or replace function public._bl_server() returns boolean language sql stable set search_path = public as $$
  select coalesce(current_setting('app.bl_server', true), '') = '1' and coalesce(auth.role(), '') = 'service_role'
$$;
revoke all on function public._bl_server() from public, anon, authenticated;

do $$
declare d text; n text;
begin
  -- save_bl_check
  d := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure);
  if position('public._bl_server()' in d) = 0 then
    n := replace(d, 'where id = p_file and tenant_id = public.auth_tenant_id() and deleted_at is null;',
                    'where id = p_file and (tenant_id = public.auth_tenant_id() or public._bl_server()) and deleted_at is null;');
    n := replace(n, 'if not public.ff_rules_tenant(f.tenant_id) or not public.can(''rb.documents.check_bl.use'') then',
                    'if not public.ff_rules_tenant(f.tenant_id) or not (public.can(''rb.documents.check_bl.use'') or public._bl_server()) then');
    n := replace(n, 'select name into v_me from public.profiles where id = auth.uid();',
                    'select name into v_me from public.profiles where id = auth.uid();' || chr(10) || '  if v_me is null and public._bl_server() then v_me := ''Automatic check''; end if;');
    if n = d or (length(n) - length(replace(n, 'public._bl_server()', ''))) / length('public._bl_server()') <> 3 then
      raise exception '1640: save_bl_check is not as expected; nothing changed';
    end if;
    execute n;
  end if;

  -- bl_sync_apply
  d := pg_get_functiondef('public.bl_sync_apply(uuid, jsonb, text, uuid, uuid, jsonb, jsonb)'::regprocedure);
  if position('public._bl_server()' in d) = 0 then
    n := replace(d, 'where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;',
                    'where id = p_ff and (tenant_id = public.auth_tenant_id() or public._bl_server()) and deleted_at is null;');
    n := replace(n, 'if not public.ff_rules_tenant(s.tenant_id) or not public.can(''rb.documents.check_bl.use'') then',
                    'if not public.ff_rules_tenant(s.tenant_id) or not (public.can(''rb.documents.check_bl.use'') or public._bl_server()) then');
    n := replace(n, 'not in (''auto'', ''manual'', ''backfill'')', 'not in (''auto'', ''manual'', ''backfill'', ''server'')');
    n := replace(n, 'select name into v_me from public.profiles where id = auth.uid();',
                    'select name into v_me from public.profiles where id = auth.uid();' || chr(10) || '  if v_me is null and public._bl_server() then v_me := ''Automatic check''; end if;');
    if n = d or (length(n) - length(replace(n, 'public._bl_server()', ''))) / length('public._bl_server()') <> 3 or position('''server''' in n) = 0 then
      raise exception '1640: bl_sync_apply is not as expected; nothing changed';
    end if;
    execute n;
  end if;
end $$;

-- the server's two doors (service role only)
create or replace function public.bl_auto_save_check(p_file uuid, p_read jsonb, p_method text default 'text') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  perform set_config('app.bl_server', '1', true);
  perform set_config('app.bl_quiet', '1', true);
  return public.save_bl_check(p_file, p_read, p_method);
end $$;

create or replace function public.bl_auto_sync_apply(p_ff uuid, p_patch jsonb, p_hbl_check uuid, p_mbl_check uuid, p_containers_before jsonb, p_issues jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  -- an open RKS booking only: the server never writes to a closed or deleted booking
  if not exists (select 1 from public.ff_shipments s where s.id = p_ff and s.deleted_at is null and not coalesce(s.lc_closed, false) and public.is_rks_tenant(s.tenant_id)) then
    raise exception 'Not an open RKS booking.' using errcode = 'restrict_violation';
  end if;
  perform set_config('app.bl_server', '1', true);
  return public.bl_sync_apply(p_ff, p_patch, 'server', p_hbl_check, p_mbl_check, p_containers_before, p_issues);
end $$;

revoke all on function public.bl_auto_save_check(uuid, jsonb, text) from public, anon, authenticated;
revoke all on function public.bl_auto_sync_apply(uuid, jsonb, uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.bl_auto_save_check(uuid, jsonb, text) to service_role;
grant execute on function public.bl_auto_sync_apply(uuid, jsonb, uuid, uuid, jsonb, jsonb) to service_role;

-- a browser that read an SI keeps the read for the server and the next visit (an SI has no bl_checks row)
create or replace function public.bl_si_read_save(p_file uuid, p_read jsonb, p_method text, p_version int) returns void
language plpgsql security definer set search_path = public as $$
declare f public.ff_doc_files%rowtype;
begin
  select * into f from public.ff_doc_files where id = p_file and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or f.slot <> 'SI' then raise exception 'That SI file does not exist.' using errcode = 'no_data_found'; end if;
  if not public.ff_rules_tenant(f.tenant_id) or not public.can('rb.documents.check_bl.use') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_method, 'text') not in ('text', 'ocr') or p_version is null or p_version < 1 then raise exception 'Unknown reading.' using errcode = 'restrict_violation'; end if;
  insert into public.bl_auto_reads (tenant_id, ff_shipment_id, doc_file_id, slot, reader_version, outcome, method, read, read_by)
  values (f.tenant_id, f.ff_shipment_id, f.id, 'SI', p_version, case when coalesce((p_read ->> '_scanned')::boolean, false) then 'scanned' else 'read' end, coalesce(p_method, 'text'), p_read, 'browser')
  on conflict (doc_file_id, reader_version) do nothing;
end $$;
revoke all on function public.bl_si_read_save(uuid, jsonb, text, int) from public, anon;
grant execute on function public.bl_si_read_save(uuid, jsonb, text, int) to authenticated;

-- 6. what is left to do ------------------------------------------------------------------------------------------------------------
-- the newest HBL, MBL and SI of each open RKS booking
create or replace view public.bl_auto_latest_files with (security_invoker = true) as
  select distinct on (d.ff_shipment_id, d.slot) d.id doc_file_id, d.ff_shipment_id, d.slot, d.storage_path, d.content_type, d.file_name, s.tenant_id
  from public.ff_doc_files d
  join public.ff_shipments s on s.id = d.ff_shipment_id
  where d.slot in ('HBL', 'MBL', 'SI') and d.deleted_at is null and d.status <> 'Superseded'
    and s.deleted_at is null and not coalesce(s.lc_closed, false) and public.is_rks_tenant(s.tenant_id)
  order by d.ff_shipment_id, d.slot, d.version desc;
revoke all on public.bl_auto_latest_files from public, anon, authenticated;
grant select on public.bl_auto_latest_files to service_role;

-- files not read yet by this reader (by the server, or as an HBL/MBL check by anyone's browser), oldest bookings first
create or replace function public.bl_auto_files_todo(p_version int, p_limit int default 10)
returns table (doc_file_id uuid, ff_shipment_id uuid, slot text, storage_path text, content_type text, file_name text, tenant_id uuid)
language sql stable security definer set search_path = public as $$
  select l.doc_file_id, l.ff_shipment_id, l.slot, l.storage_path, l.content_type, l.file_name, l.tenant_id
  from public.bl_auto_latest_files l
  -- a read that failed (download or PDF error) is tried again after an hour
  where not exists (select 1 from public.bl_auto_reads r where r.doc_file_id = l.doc_file_id and r.reader_version >= p_version and not (r.outcome = 'error' and r.created_at < now() - interval '1 hour'))
    and not exists (select 1 from public.bl_checks c where c.doc_file_id = l.doc_file_id and coalesce((c.read ->> '_v')::int, 0) >= p_version)
  order by l.ff_shipment_id
  limit greatest(1, least(coalesce(p_limit, 10), 50))
$$;

-- bookings whose pair of reads (or whose details) changed since the server last checked them. pair_key: the HBL check, the MBL check or
-- the SI read, and the booking's version (so a booking edited by a person is checked again).
create or replace function public.bl_auto_bookings_todo(p_limit int default 20)
returns table (ff_shipment_id uuid, tenant_id uuid, hbl_check_id uuid, second_slot text, mbl_check_id uuid, si_read_id uuid, pair_key text)
language sql stable security definer set search_path = public as $$
  with h as (
    select l.ff_shipment_id, l.tenant_id, (select c.id from public.bl_checks c where c.doc_file_id = l.doc_file_id order by c.created_at desc limit 1) chk
    from public.bl_auto_latest_files l where l.slot = 'HBL'
  ), m as (
    select l.ff_shipment_id, (select c.id from public.bl_checks c where c.doc_file_id = l.doc_file_id order by c.created_at desc limit 1) chk
    from public.bl_auto_latest_files l where l.slot = 'MBL'
  ), si as (
    select l.ff_shipment_id, (select r.id from public.bl_auto_reads r where r.doc_file_id = l.doc_file_id and r.outcome = 'read' order by r.reader_version desc limit 1) rd
    from public.bl_auto_latest_files l where l.slot = 'SI'
  ), pairs as (
    select h.ff_shipment_id, h.tenant_id, h.chk hbl_check_id,
           case when m.ff_shipment_id is not null then 'MBL' else 'SI' end second_slot, m.chk mbl_check_id, case when m.ff_shipment_id is null then si.rd end si_read_id
    from h left join m on m.ff_shipment_id = h.ff_shipment_id left join si on si.ff_shipment_id = h.ff_shipment_id
    where h.chk is not null and ((m.ff_shipment_id is not null and m.chk is not null) or (m.ff_shipment_id is null and si.rd is not null))
  )
  select p.ff_shipment_id, p.tenant_id, p.hbl_check_id, p.second_slot, p.mbl_check_id, p.si_read_id,
         p.hbl_check_id::text || ':' || coalesce(p.mbl_check_id, p.si_read_id)::text || ':' || coalesce(s.version, 0)::text pair_key
  from pairs p join public.ff_shipments s on s.id = p.ff_shipment_id
  left join public.bl_auto_state st on st.ff_shipment_id = p.ff_shipment_id
  where st.pair_key is distinct from (p.hbl_check_id::text || ':' || coalesce(p.mbl_check_id, p.si_read_id)::text || ':' || coalesce(s.version, 0)::text)
  order by p.ff_shipment_id
  limit greatest(1, least(coalesce(p_limit, 20), 100))
$$;

revoke all on function public.bl_auto_files_todo(int, int) from public, anon, authenticated;
revoke all on function public.bl_auto_bookings_todo(int) from public, anon, authenticated;
grant execute on function public.bl_auto_files_todo(int, int) to service_role;
grant execute on function public.bl_auto_bookings_todo(int) to service_role;

-- a run starts only when no other run is under way (a run that never finished counts as over after 3 minutes)
create or replace function public.bl_auto_run_start(p_version int) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('bl_auto_run'));
  if exists (select 1 from public.bl_auto_runs where finished_at is null and started_at > now() - interval '3 minutes') then return null; end if;
  update public.bl_auto_config set value = p_version::text where key = 'reader_version' and value <> p_version::text;
  insert into public.bl_auto_runs (reader_version) values (p_version) returning id into v_id;
  -- keep a week of runs
  delete from public.bl_auto_runs where started_at < now() - interval '7 days';
  return v_id;
end $$;
revoke all on function public.bl_auto_run_start(int) from public, anon, authenticated;
grant execute on function public.bl_auto_run_start(int) to service_role;

-- how much work is waiting (cheap: run every 20 seconds by 1641)
create or replace function public.bl_auto_pending() returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.bl_auto_files_todo((select value::int from public.bl_auto_config where key = 'reader_version'), 50))::int
       + (select count(*) from public.bl_auto_bookings_todo(100))::int
$$;
revoke all on function public.bl_auto_pending() from public, anon, authenticated;

create or replace function public.bl_auto_tick() returns void
language plpgsql security definer set search_path = public as $$
declare v_url text; v_key text; v_last timestamptz;
begin
  if coalesce((select value from public.bl_auto_config where key = 'enabled'), 'off') <> 'on' then return; end if;
  if exists (select 1 from public.bl_auto_runs where finished_at is null and started_at > now() - interval '3 minutes') then return; end if;
  select max(started_at) into v_last from public.bl_auto_runs;
  if public.bl_auto_pending() = 0 and v_last is not null and v_last > now() - interval '10 minutes' then return; end if;
  select value into v_url from public.bl_auto_config where key = 'function_url';
  select value into v_key from public.bl_auto_config where key = 'cron_key';
  perform net.http_post(url := v_url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-bl-key', v_key), body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;
revoke all on function public.bl_auto_tick() from public, anon, authenticated;
