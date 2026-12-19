-- 1660 · RKS: containers from a lone HBL or MBL, or from the HBL and MBL drafts (19 Dec, Ameya).
--
-- Ameya: "put all the container no.s from the HBl/mbl draft in the bookings" and "there are 50+ bookings in total, even if any one hbl or
-- mbl is there for now, just add the containers". Most open RKS bookings have their BLs uploaded as HBL draft and MBL draft, which the
-- automatic check (1640) never read, and a booking with one BL only was never filled.
--
-- What this adds (the edge function bl-auto-check does the reading and writing):
--   1. bl_auto_reads keeps reads of HBL drafts and MBL drafts too (like an SI's read: drafts have no bl_checks row).
--   2. bl_auto_latest_files lists the newest HBL draft and MBL draft of each open RKS booking, so the server reads them (digital PDFs only;
--      a scan waits for OCR in a browser, as before).
--   3. bl_auto_one_doc: per booking with no read HBL and MBL pair, the documents used and the containers added (or, in preview, that
--      would be added), with any container printed on one of two documents only.
--   4. bl_auto_one_doc_todo: those bookings whose documents or details changed since the server last looked. A booking with a read HBL
--      and MBL (or HBL and SI) is left to the pair check (1640) and never appears here.
--   5. bl_auto_config one_doc_fill = 'preview': the server records what it would add and writes nothing to any booking. Set it to 'on'
--      to write; 'off' stops this part. Only Container info is filled from these documents (no booking field), a container already
--      listed only gets its empty details, a number already there is never added again, and every write is logged in bl_sync_log
--      (source 'server') with containers before and after.
-- RKS only, open bookings only. Undo: 1660_undo.sql.

-- 1. reads of drafts ---------------------------------------------------------------------------------------------------------------
alter table public.bl_auto_reads drop constraint if exists bl_auto_reads_slot_check;
alter table public.bl_auto_reads add constraint bl_auto_reads_slot_check check (slot in ('HBL', 'MBL', 'SI', 'HBL_DRAFT', 'MBL_DRAFT'));

-- 2. the newest files, drafts included ------------------------------------------------------------------------------------------------
create or replace view public.bl_auto_latest_files with (security_invoker = true) as
  select distinct on (d.ff_shipment_id, d.slot) d.id doc_file_id, d.ff_shipment_id, d.slot, d.storage_path, d.content_type, d.file_name, s.tenant_id
  from public.ff_doc_files d
  join public.ff_shipments s on s.id = d.ff_shipment_id
  where d.slot in ('HBL', 'MBL', 'SI', 'HBL_DRAFT', 'MBL_DRAFT') and d.deleted_at is null and d.status <> 'Superseded'
    and s.deleted_at is null and not coalesce(s.lc_closed, false) and public.is_rks_tenant(s.tenant_id)
  order by d.ff_shipment_id, d.slot, d.version desc;
revoke all on public.bl_auto_latest_files from public, anon, authenticated;
grant select on public.bl_auto_latest_files to service_role;

-- 3. state per booking ------------------------------------------------------------------------------------------------------------
create table if not exists public.bl_auto_one_doc (
  ff_shipment_id uuid primary key references public.ff_shipments(id),
  tenant_id uuid not null references public.tenants(id),
  source_key text not null,
  mode text not null check (mode in ('preview', 'on')),
  docs text[] not null default '{}',
  status text not null check (status in ('would add', 'containers added', 'nothing new', 'error')),
  boxes jsonb not null default '[]'::jsonb,
  flags jsonb not null default '[]'::jsonb,
  detail jsonb not null default '[]'::jsonb,
  log_id uuid references public.bl_sync_log(id) on delete set null,
  checked_at timestamptz not null default now()
);
alter table public.bl_auto_one_doc enable row level security;
revoke all on public.bl_auto_one_doc from anon, authenticated;
grant select on public.bl_auto_one_doc to authenticated;
grant select, insert, update, delete on public.bl_auto_one_doc to service_role;
drop policy if exists "bl auto one doc read" on public.bl_auto_one_doc;
create policy "bl auto one doc read" on public.bl_auto_one_doc for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and (select (not public.ff_rules_tenant(public.auth_tenant_id())) or public.acc_gate_any(array['rb.documents.view', 'kb.documents.view'], false)));

-- 4. what is left to do ------------------------------------------------------------------------------------------------------------
insert into public.bl_auto_config (key, value) values ('one_doc_fill', 'preview') on conflict (key) do nothing;

create or replace function public.bl_auto_one_doc_todo(p_limit int default 20)
returns table (ff_shipment_id uuid, tenant_id uuid, hbl_check_id uuid, mbl_check_id uuid, hbl_draft_read_id uuid, mbl_draft_read_id uuid, source_key text)
language sql stable security definer set search_path = public as $$
  with f as (
    select l.ff_shipment_id, l.tenant_id, l.slot,
           case when l.slot in ('HBL', 'MBL') then (select c.id from public.bl_checks c where c.doc_file_id = l.doc_file_id order by c.created_at desc limit 1)
                else (select r.id from public.bl_auto_reads r where r.doc_file_id = l.doc_file_id and r.outcome = 'read' order by r.reader_version desc limit 1) end rid
    from public.bl_auto_latest_files l
  ), g as (
    select f.ff_shipment_id, (array_agg(f.tenant_id))[1] tenant_id,
           (array_agg(f.rid) filter (where f.slot = 'HBL'))[1] hc, (array_agg(f.rid) filter (where f.slot = 'MBL'))[1] mc,
           (array_agg(f.rid) filter (where f.slot = 'HBL_DRAFT'))[1] hd, (array_agg(f.rid) filter (where f.slot = 'MBL_DRAFT'))[1] md,
           (array_agg(f.rid) filter (where f.slot = 'SI'))[1] si, bool_or(f.slot = 'MBL') has_mbl
    from f group by f.ff_shipment_id
  ), k as (
    select g.*, coalesce(g.hc::text, '-') || ':' || coalesce(g.mc::text, '-') || ':' || coalesce(g.hd::text, '-') || ':' || coalesce(g.md::text, '-') || ':' || coalesce(s.version, 0)::text
             || ':' || (select value from public.bl_auto_config where key = 'one_doc_fill') key
    from g join public.ff_shipments s on s.id = g.ff_shipment_id
    -- the pair check (1640) owns a booking with a read HBL and MBL, or a read HBL and SI when there is no MBL
    where not (g.hc is not null and ((g.has_mbl and g.mc is not null) or (not g.has_mbl and g.si is not null)))
      and coalesce(g.hc, g.mc, g.hd, g.md) is not null
  )
  select k.ff_shipment_id, k.tenant_id, k.hc, k.mc, k.hd, k.md, k.key
  from k left join public.bl_auto_one_doc o on o.ff_shipment_id = k.ff_shipment_id
  where coalesce((select value from public.bl_auto_config where key = 'one_doc_fill'), 'off') in ('preview', 'on')
    and o.source_key is distinct from k.key
  order by k.ff_shipment_id
  limit greatest(1, least(coalesce(p_limit, 20), 100))
$$;
revoke all on function public.bl_auto_one_doc_todo(int) from public, anon, authenticated;
grant execute on function public.bl_auto_one_doc_todo(int) to service_role;

-- the scheduler calls the edge function while this work waits too
create or replace function public.bl_auto_pending() returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from public.bl_auto_files_todo((select value::int from public.bl_auto_config where key = 'reader_version'), 50))::int
       + (select count(*) from public.bl_auto_bookings_todo(100))::int
       + (select count(*) from public.bl_auto_one_doc_todo(100))::int
$$;
revoke all on function public.bl_auto_pending() from public, anon, authenticated;
