-- 0402  Fedrex F4 job order, F5 mail log, F6 yard and delivery. New tables only (cfs_ prefix, tenant scoped, RLS by cfs_ok). Touches nothing of RKS or Kinetic.

-- wire a table with several read ticks and several write ticks (insert and update; never delete: hold instead of delete)
create or replace function public.cfs_wire_multi(p_table text, p_read_keys text[], p_write_keys text[]) returns void
language plpgsql security definer set search_path to 'public' as $$
declare rc text := (select string_agg(format('public.cfs_ok(tenant_id, %L)', k), ' or ') from unnest(p_read_keys) k);
        wc text := (select string_agg(format('public.cfs_ok(tenant_id, %L)', k), ' or ') from unnest(p_write_keys) k);
begin
  execute format('alter table public.%I enable row level security', p_table);
  execute format('revoke all on public.%I from anon, public', p_table);
  execute format('grant select, insert, update on public.%I to authenticated', p_table);
  execute format('drop policy if exists "cfs read" on public.%I', p_table);
  execute format('drop policy if exists "cfs insert" on public.%I', p_table);
  execute format('drop policy if exists "cfs update" on public.%I', p_table);
  execute format('create policy "cfs read" on public.%I for select to authenticated using (%s)', p_table, rc);
  execute format('create policy "cfs insert" on public.%I for insert to authenticated with check (%s)', p_table, wc);
  execute format('create policy "cfs update" on public.%I for update to authenticated using (%s) with check (%s)', p_table, wc, wc);
  execute format('drop trigger if exists %I on public.%I', p_table || '_audit', p_table);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', p_table || '_audit', p_table);
end $$;
revoke all on function public.cfs_wire_multi(text, text[], text[]) from public, anon, authenticated;

create table if not exists public.cfs_counters (
  tenant_id uuid not null references public.tenants(id), key text not null, value int not null default 0, primary key (tenant_id, key)
);
alter table public.cfs_counters enable row level security;
revoke all on public.cfs_counters from anon, public, authenticated;

create table if not exists public.cfs_job_orders (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  jo_no text, partner_code text not null, customer_id uuid references public.cfs_customers(id), customer_name text,
  bl_no text, bl_date date, edi_ref text, source text not null default 'BL' check (source in ('BL', 'EDI')), jo_type text not null default 'DPD' check (jo_type in ('Enbloc', 'DPD', 'Non-DPD')),
  line text, vessel text, voyage text, port_of_loading text, port_of_discharge text, igm_no text, item_no text, eta date, cha text, consignee text, shipper text, notify_party text,
  cargo_desc text, packages int, weight numeric, volume numeric, tariff_id uuid references public.cfs_tariffs(id),
  status text not null default 'draft' check (status in ('draft', 'ready')), hold boolean not null default false, hold_reason text,
  mailed_at timestamptz, mail_count int not null default 0, delivery text not null default 'full' check (delivery in ('full', 'partial')), edi_count int,
  boe_no text, boe_date date, doc_boe boolean not null default false, doc_bl boolean not null default false, doc_duty boolean not null default false, doc_do boolean not null default false, doc_ooc boolean not null default false,
  do_no text, do_date date, do_validity date, ooc_no text, ooc_date date, non_dpd_papers text,
  invoiced boolean not null default false, change_reason text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, jo_no)
);
create index if not exists cfs_jo_tenant on public.cfs_job_orders (tenant_id, partner_code, created_at desc);
create index if not exists cfs_jo_bl on public.cfs_job_orders (tenant_id, lower(bl_no));

create table if not exists public.cfs_lots (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id),
  lot_no int not null, lot_date date, packages int, note text, created_at timestamptz not null default now(), unique (job_order_id, lot_no)
);

create table if not exists public.cfs_containers (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id),
  container_no text not null check (container_no ~ '^[A-Z]{4}[0-9]{7}$'), size text, ctype text, cargo text not null default 'General', seal_no text, weight numeric, packages int,
  port_in_date date, cfs_in_date date, cfs_out_date date, free_days int, vehicle_no text, empty_date date,
  rms boolean not null default false, below25 boolean not null default false, above25 boolean not null default false, destuff_load text check (destuff_load in ('destuff', 'load')),
  scanning boolean not null default false, scan_done boolean not null default false, exam_count int not null default 0, customs_status text,
  lot_id uuid references public.cfs_lots(id), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  -- customs rules (spec 13.2): RMS excludes both examine ticks; below and above 25% are exclusive
  check (not (rms and (below25 or above25))), check (not (below25 and above25))
);
create index if not exists cfs_cont_jo on public.cfs_containers (tenant_id, job_order_id);
create index if not exists cfs_cont_no on public.cfs_containers (tenant_id, container_no);

create table if not exists public.cfs_jo_events (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id), container_id uuid,
  kind text not null, detail text, from_value text, to_value text, reason text, by_user uuid default auth.uid(), by_name text, at timestamptz not null default now()
);
create index if not exists cfs_ev_jo on public.cfs_jo_events (tenant_id, job_order_id, at desc);

create table if not exists public.cfs_jo_files (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id),
  kind text not null default 'Other', file_name text not null, storage_path text not null, size_bytes bigint, uploaded_by uuid default auth.uid(), at timestamptz not null default now()
);

create table if not exists public.cfs_mail_log (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id),
  kind text not null check (kind in ('enbloc', 'bl')), partner_code text, to_list text[] not null default '{}', cc_list text[] not null default '{}', subject text not null, body text, files jsonb not null default '[]',
  status text not null check (status in ('sent', 'failed', 'test', 'blocked')), error text, resend boolean not null default false, attempts int not null default 1,
  by_user uuid default auth.uid(), by_name text, at timestamptz not null default now()
);

create table if not exists public.cfs_noc (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), job_order_id uuid not null references public.cfs_job_orders(id), lot_id uuid references public.cfs_lots(id),
  noc_no text, noc_at timestamptz, igm_no text, item_no text, vessel text, consignee text, do_no text, do_date date, do_validity date, line text, cha text, cargo_desc text,
  ooc_no text, ooc_date date, bl_no text, boe_no text, boe_date date, bl_weight numeric, bl_packages int, remarks text default 'Cargo received in full and sound condition',
  prepared_by text, cfs_executive text, customs_officer text, copy_path text, created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.cfs_noc_rows (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), noc_id uuid not null references public.cfs_noc(id), container_id uuid references public.cfs_containers(id),
  sr int not null, container_no text not null, size text, ctype text, vehicle_no text, packages int, gross_weight numeric, cfs_in_at text
);

select public.cfs_wire_multi('cfs_job_orders', array['cfs.jo.view','cfs.pipeline.view','cfs.port.view','cfs.incfs.view','cfs.customs.view','cfs.docs.view','cfs.noc.view','cfs.out.view','cfs.reports.view','cfs.invoices.view','cfs.unbilled.view'], array['cfs.jo.use','cfs.jo.change_type.use','cfs.jo.mail.use','cfs.jo.hold.use','cfs.docs.use','cfs.out.use','cfs.invoices.use']);
select public.cfs_wire_multi('cfs_containers', array['cfs.jo.view','cfs.pipeline.view','cfs.port.view','cfs.incfs.view','cfs.customs.view','cfs.docs.view','cfs.noc.view','cfs.out.view','cfs.reports.view','cfs.invoices.view','cfs.unbilled.view'], array['cfs.jo.use','cfs.port.use','cfs.incfs.use','cfs.customs.use','cfs.docs.use','cfs.noc.use','cfs.out.use']);
select public.cfs_wire_multi('cfs_lots', array['cfs.jo.view','cfs.noc.view','cfs.out.view','cfs.reports.view','cfs.invoices.view'], array['cfs.noc.use','cfs.out.use','cfs.jo.use']);
select public.cfs_wire_multi('cfs_jo_events', array['cfs.jo.view','cfs.noc.view','cfs.out.view'], array['cfs.jo.use','cfs.jo.change_type.use','cfs.jo.mail.use','cfs.jo.hold.use','cfs.port.use','cfs.incfs.use','cfs.customs.use','cfs.docs.use','cfs.noc.use','cfs.out.use','cfs.invoices.use']);
select public.cfs_wire_multi('cfs_jo_files', array['cfs.jo.view','cfs.noc.view','cfs.reports.view'], array['cfs.jo.use','cfs.noc.use','cfs.jo.mail.use']);
select public.cfs_wire_multi('cfs_mail_log', array['cfs.jo.view','cfs.jo.mail.use'], array['cfs.jo.mail.use']);
select public.cfs_wire_multi('cfs_noc', array['cfs.noc.view','cfs.out.view','cfs.jo.view'], array['cfs.noc.use']);
select public.cfs_wire_multi('cfs_noc_rows', array['cfs.noc.view','cfs.out.view','cfs.jo.view'], array['cfs.noc.use']);

-- job order number FTM-JO-0001 ... allocated on the server, never typed
create or replace function public.cfs_next_no(p_tenant uuid, p_key text) returns int language plpgsql security definer set search_path to 'public' as $$
declare v int;
begin
  insert into public.cfs_counters (tenant_id, key, value) values (p_tenant, p_key, 1) on conflict (tenant_id, key) do update set value = cfs_counters.value + 1 returning value into v;
  return v;
end $$;
revoke all on function public.cfs_next_no(uuid, text) from public, anon, authenticated;

create or replace function public.cfs_jo_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_in boolean; v_name text; v_admin boolean := public.auth_role() = 'admin' or coalesce(current_setting('cfs.approved', true), '') = '1';
begin
  select name into v_name from public.profiles where id = auth.uid();
  if tg_op = 'INSERT' then
    if new.jo_no is null or new.jo_no = '' then new.jo_no := 'FTM-JO-' || lpad(public.cfs_next_no(new.tenant_id, 'jo')::text, 4, '0'); end if;
  else
    new.updated_at := now();
    select exists (select 1 from public.cfs_containers c where c.job_order_id = old.id and c.cfs_in_date is not null) into v_in;
    if new.jo_type is distinct from old.jo_type then
      if coalesce(new.change_reason, '') = '' then raise exception 'A reason is needed to change the type.' using errcode = 'check_violation'; end if;
      if v_in and not v_admin then raise exception 'After CFS IN a type change needs Admin approval.' using errcode = 'insufficient_privilege'; end if;
      insert into public.cfs_jo_events (tenant_id, job_order_id, kind, from_value, to_value, reason, by_name) values (old.tenant_id, old.id, 'type_changed', old.jo_type, new.jo_type, new.change_reason, v_name);
    elsif v_in and (new.bl_no is distinct from old.bl_no or new.consignee is distinct from old.consignee or new.customer_name is distinct from old.customer_name) then
      if coalesce(new.change_reason, '') = '' then raise exception 'After CFS IN a change to BL number, consignee or customer needs a reason.' using errcode = 'check_violation'; end if;
      insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, reason, by_name) values (old.tenant_id, old.id, 'key_edit', 'BL ' || coalesce(old.bl_no, '') || ' > ' || coalesce(new.bl_no, '') || '; consignee ' || coalesce(old.consignee, '') || ' > ' || coalesce(new.consignee, ''), new.change_reason, v_name);
    end if;
    new.change_reason := null;
  end if;
  if new.status = 'ready' and (new.partner_code is null or coalesce(new.customer_name, '') = '' or (coalesce(new.bl_no, '') = '' and coalesce(new.edi_ref, '') = '') or new.eta is null) then
    raise exception 'Ready needs the CFS, customer, BL or EDI reference and ETA. Save it as a draft instead.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_before on public.cfs_job_orders;
create trigger cfs_jo_before before insert or update on public.cfs_job_orders for each row execute function public.cfs_jo_before();

-- the same box cannot be in the yard twice: a container number open (not yet out) in another job order is refused
create or replace function public.cfs_container_before() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.container_no := upper(regexp_replace(new.container_no, '[^A-Za-z0-9]', '', 'g'));
  new.updated_at := now();
  if exists (select 1 from public.cfs_containers c where c.tenant_id = new.tenant_id and c.container_no = new.container_no and c.id <> new.id and c.job_order_id <> new.job_order_id and c.cfs_out_date is null) then
    raise exception 'Container % is already open in another job order.', new.container_no using errcode = 'unique_violation';
  end if;
  if new.rms then new.customs_status := coalesce(new.customs_status, 'Cleared'); end if;
  return new;
end $$;
drop trigger if exists cfs_container_before on public.cfs_containers;
create trigger cfs_container_before before insert or update on public.cfs_containers for each row execute function public.cfs_container_before();

-- storage for attachments (job order files, NOC copies)
insert into storage.buckets (id, name, public) values ('cfs-files', 'cfs-files', false) on conflict (id) do nothing;
drop policy if exists "cfs files read" on storage.objects;
drop policy if exists "cfs files write" on storage.objects;
-- the folder is the company id; the cast is guarded so no other bucket's path can ever raise
create policy "cfs files read" on storage.objects for select to authenticated using (bucket_id = 'cfs-files' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then public.cfs_ok((storage.foldername(name))[1]::uuid, 'cfs.jo.view') else false end);
create policy "cfs files write" on storage.objects for insert to authenticated with check (bucket_id = 'cfs-files' and case when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then (public.cfs_ok((storage.foldername(name))[1]::uuid, 'cfs.jo.use') or public.cfs_ok((storage.foldername(name))[1]::uuid, 'cfs.noc.use')) else false end);
