-- 0404 Fedrex F9. Additive only. Customs counts on the job order (Siddharth 10 Dec: ticked on the job order, counted per container),
-- optional storage rate on the tariff, approvals, bank feed (view only), chooser counts, note series in settings.

alter table public.cfs_job_orders
  add column if not exists cu_rms_n int not null default 0, add column if not exists cu_below25_n int not null default 0, add column if not exists cu_above25_n int not null default 0,
  add column if not exists cu_destuff_n int not null default 0, add column if not exists cu_load_n int not null default 0, add column if not exists cu_scan_n int not null default 0;
-- same exclusion rules at job-order level: RMS, below 25% and above 25% never share a container, so together they cannot exceed the boxes (checked in the app and here)
create or replace function public.cfs_jo_customs_check() returns trigger language plpgsql set search_path to 'public' as $$
declare n int;
begin
  select count(*) into n from public.cfs_containers where job_order_id = new.id;
  if n > 0 and new.cu_rms_n + new.cu_below25_n + new.cu_above25_n > n then raise exception 'RMS, below 25%% and above 25%% together cannot cover more than the % containers.', n; end if;
  if n > 0 and greatest(new.cu_destuff_n + new.cu_load_n, new.cu_scan_n) > n then raise exception 'Destuff/load or scanning counts cannot exceed the % containers.', n; end if;
  return new;
end $$;
drop trigger if exists cfs_jo_customs_check on public.cfs_job_orders;
create trigger cfs_jo_customs_check before update of cu_rms_n, cu_below25_n, cu_above25_n, cu_destuff_n, cu_load_n, cu_scan_n on public.cfs_job_orders for each row execute function public.cfs_jo_customs_check();

alter table public.cfs_tariffs add column if not exists storage_rate numeric; -- optional per customer and CFS; empty means typed on the invoice

create table if not exists public.cfs_approvals (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  kind text not null, title text not null, entity_id uuid, payload jsonb not null default '{}', reason text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  requested_by uuid default auth.uid(), requested_by_name text, decided_by uuid, decided_by_name text, decided_at timestamptz, created_at timestamptz not null default now()
);
alter table public.cfs_approvals enable row level security;
revoke all on public.cfs_approvals from anon, public;
grant select, insert, update on public.cfs_approvals to authenticated;
drop policy if exists "cfs read" on public.cfs_approvals; drop policy if exists "cfs insert" on public.cfs_approvals; drop policy if exists "cfs update" on public.cfs_approvals;
create policy "cfs read" on public.cfs_approvals for select to authenticated using (public.cfs_ok(tenant_id, 'cfs.approvals.view') or requested_by = auth.uid());
create policy "cfs insert" on public.cfs_approvals for insert to authenticated with check (public.cfs_ok(tenant_id, 'cfs.jo.use') or public.cfs_ok(tenant_id, 'cfs.jo.change_type.use') or public.cfs_ok(tenant_id, 'cfs.approvals.use'));
create policy "cfs update" on public.cfs_approvals for update to authenticated using (public.cfs_ok(tenant_id, 'cfs.approvals.use')) with check (public.cfs_ok(tenant_id, 'cfs.approvals.use'));
drop trigger if exists cfs_approvals_audit on public.cfs_approvals;
create trigger cfs_approvals_audit after insert or update or delete on public.cfs_approvals for each row execute function public.audit_row_change();

-- approving a type change applies it (the normal trigger would refuse it after CFS IN, so the approved flag is set for this statement only)
create or replace function public.cfs_approval_after() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' then
    new.decided_by := auth.uid(); new.decided_at := now();
  end if;
  return new;
end $$;
drop trigger if exists cfs_approvals_before on public.cfs_approvals;
create trigger cfs_approvals_before before update on public.cfs_approvals for each row execute function public.cfs_approval_after();
create or replace function public.cfs_approval_apply() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.status = 'pending' and new.status = 'approved' and new.kind = 'type_change' and new.entity_id is not null then
    perform set_config('cfs.approved', '1', true);
    update public.cfs_job_orders set jo_type = new.payload->>'to', change_reason = coalesce(new.reason, 'approved') where id = new.entity_id and tenant_id = new.tenant_id;
    perform set_config('cfs.approved', '', true);
  end if;
  if old.status = 'pending' and new.status = 'approved' and new.kind = 'customs_change' and new.entity_id is not null then
    perform set_config('cfs.approved', '1', true);
    update public.cfs_job_orders set cu_rms_n = coalesce((new.payload->>'cu_rms_n')::int, cu_rms_n), cu_below25_n = coalesce((new.payload->>'cu_below25_n')::int, cu_below25_n), cu_above25_n = coalesce((new.payload->>'cu_above25_n')::int, cu_above25_n),
      cu_destuff_n = coalesce((new.payload->>'cu_destuff_n')::int, cu_destuff_n), cu_load_n = coalesce((new.payload->>'cu_load_n')::int, cu_load_n), cu_scan_n = coalesce((new.payload->>'cu_scan_n')::int, cu_scan_n) where id = new.entity_id and tenant_id = new.tenant_id;
    perform set_config('cfs.approved', '', true);
  end if;
  return null;
end $$;
drop trigger if exists cfs_approvals_apply on public.cfs_approvals;
create trigger cfs_approvals_apply after update on public.cfs_approvals for each row execute function public.cfs_approval_apply();

-- bank feed: view only. Rows arrive from the Zoho bank feed later; nothing here connects to a bank.
create table if not exists public.cfs_bank_txns (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id),
  txn_date date not null, narration text, ref text, debit numeric not null default 0, credit numeric not null default 0, balance numeric,
  suggested_invoice_id uuid references public.cfs_invoices(id), match_status text not null default 'none' check (match_status in ('none', 'suggested', 'approved', 'rejected')),
  matched_by_name text, fed_at timestamptz not null default now()
);
select public.cfs_wire('cfs_bank_txns', 'cfs.bank');

-- secrets (bank account number) live apart from cfs_config, readable only with settings or bank ticks
create table if not exists public.cfs_private (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), key text not null, value text, updated_at timestamptz not null default now(), unique (tenant_id, key)
);
select public.cfs_wire_any('cfs_private', 'cfs.settings.use', array['cfs.settings.view', 'cfs.bank.view']);

-- chooser card numbers: only a member of the Fedrex company gets any
create or replace function public.cfs_chooser_counts() returns json language plpgsql stable security definer set search_path to 'public' as $$
declare t uuid := (select id from public.tenants where public.is_fedrex_tenant(id) limit 1);
begin
  if t is null or not exists (select 1 from public.memberships where user_id = auth.uid() and tenant_id = t) then return null; end if;
  return json_build_object(
    'open_jo', (select count(*) from public.cfs_job_orders where tenant_id = t and invoiced = false),
    'in_cfs', (select count(*) from public.cfs_containers where tenant_id = t and cfs_in_date is not null and cfs_out_date is null),
    'approvals', (select count(*) from public.cfs_approvals where tenant_id = t and status = 'pending'));
end $$;
revoke all on function public.cfs_chooser_counts() from public, anon; grant execute on function public.cfs_chooser_counts() to authenticated;

-- settings: note series stored, numbers stay manual until switched on; Zoho plan
do $$
declare t uuid := (select id from public.tenants where name ilike 'fedrex%' limit 1);
begin
  insert into public.cfs_config (tenant_id, key, value, note) values
   (t, 'cn_pattern_mswc', 'FED/CN/MSW26-27/0001', 'Credit note pattern. On hold: numbers stay manual.'),
   (t, 'dn_pattern_mswc', 'FED/DN/MSW26-27/0001', 'Debit note pattern. On hold: numbers stay manual.'),
   (t, 'cn_pattern_drt', 'FED/CN/DRT26-27/0001', 'Same pattern for DRT.'), (t, 'dn_pattern_drt', 'FED/DN/DRT26-27/0001', 'Same pattern for DRT.'),
   (t, 'note_numbering', 'manual', 'manual until Siddharth switches it on'), (t, 'zoho_plan', 'Zoho Books Premium', 'Not connected'),
   (t, 'bank_ifsc', '', 'IFSC typed in settings')
  on conflict (tenant_id, key) do nothing;
end $$;

-- CFS OUT rule enforced in the database (spec 13.4): customs cleared, the five delivery documents ticked and a NOC made.
-- Only a holder of cfs.out.override.use (Admin always) may go out without them, and must give a reason (out_override_reason).
alter table public.cfs_containers add column if not exists out_override_reason text;
create or replace function public.cfs_out_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare j public.cfs_job_orders; miss text[] := '{}';
begin
  if new.cfs_out_date is not null and old.cfs_out_date is null then
    select * into j from public.cfs_job_orders where id = new.job_order_id;
    if new.cfs_in_date is null then miss := array_append(miss, 'CFS IN'); end if;
    if coalesce(new.customs_status, '') <> 'Cleared' then miss := array_append(miss, 'customs cleared'); end if;
    if not (j.doc_boe and j.doc_bl and j.doc_duty and j.doc_do and j.doc_ooc) then miss := array_append(miss, 'delivery documents'); end if;
    if not exists (select 1 from public.cfs_noc n where n.job_order_id = new.job_order_id and (n.lot_id is null or n.lot_id is not distinct from new.lot_id)) then miss := array_append(miss, 'NOC'); end if;
    if array_length(miss, 1) > 0 then
      if public.can('cfs.out.override.use') and coalesce(new.out_override_reason, '') <> '' then
        insert into public.cfs_jo_events (tenant_id, job_order_id, container_id, kind, detail, reason, by_name) values (new.tenant_id, new.job_order_id, new.id, 'override', 'CFS OUT override. Missing: ' || array_to_string(miss, ', '), new.out_override_reason, null);
      else
        raise exception 'CFS OUT is blocked. Still missing: %.', array_to_string(miss, ', ');
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists cfs_out_guard on public.cfs_containers;
create trigger cfs_out_guard before update of cfs_out_date on public.cfs_containers for each row execute function public.cfs_out_guard();

-- customs counts after an invoice exists (spec 13.2): a draft invoice is flagged for refresh and the change logged; once issued, the change needs approval
alter table public.cfs_invoices add column if not exists needs_refresh boolean not null default false;
create or replace function public.cfs_jo_customs_after_invoice() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.cfs_invoices where job_order_id = new.id and status = 'issued') and coalesce(current_setting('cfs.approved', true), '') <> '1' then
    raise exception 'An invoice is already issued for this job order. Ask for approval to change the customs counts.';
  end if;
  if exists (select 1 from public.cfs_invoices where job_order_id = new.id and status = 'draft') then
    update public.cfs_invoices set needs_refresh = true where job_order_id = new.id and status = 'draft';
    insert into public.cfs_jo_events (tenant_id, job_order_id, kind, detail, by_name) values (new.tenant_id, new.id, 'customs', 'Customs counts changed while a draft invoice exists: refresh its lines', (select name from public.profiles where id = auth.uid()));
  end if;
  return new;
end $$;
drop trigger if exists cfs_jo_customs_after_invoice on public.cfs_job_orders;
create trigger cfs_jo_customs_after_invoice before update of cu_rms_n, cu_below25_n, cu_above25_n, cu_destuff_n, cu_load_n, cu_scan_n on public.cfs_job_orders for each row execute function public.cfs_jo_customs_after_invoice();
