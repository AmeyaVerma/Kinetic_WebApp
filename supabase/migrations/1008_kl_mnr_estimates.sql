-- 1008 (Kinetic P7, K12 M&R): repair estimates from depots, Admin approval, recovery on a KLDN or KLINV.
-- Kinetic only (kl_tenant). RKS and Fedrex have no M&R; nothing of theirs is read or changed.
-- Money rule: repair lines (repair, code, hours, who pays) are for M&R readers; the amount of each line sits in its own
-- table (mnr_estimate_line_costs) that only kl_sees_amounts() (Admin or the kl.amounts.view tick) reads or writes.
-- The approval row carries line counts only, never an amount.
-- All writes go through the functions below; the tables are read-only to the app.
-- mnr_jobs (main 0136, id text + data jsonb) stays as it is and is not used by Kinetic M&R any more: it is empty for every
-- tenant today and a jsonb cannot hide amounts by row.
-- Pre-check for whole-row reads: these tables are new, so no existing function reads them.

begin;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
create table if not exists public.mnr_estimates (
  id                     uuid primary key default gen_random_uuid(),
  tenant_id              uuid not null default public.auth_tenant_id() references public.tenants(id),
  job_no                 text not null,                                   -- MR-0007
  container_id           uuid not null references public.containers(id),
  depot_id               uuid references public.empty_depots(id),
  returned_on_booking_id uuid references public.bookings(id),            -- whose turn damaged it; the recovery goes here
  estimate_ref           text,                                            -- the depot's own estimate number
  eir_no                 text,
  gate_in_at             timestamptz,
  damage                 text not null,
  charge_to              text not null default 'customer' check (charge_to in ('customer','agent','kinetic')),
  charge_to_name         text,
  version                integer not null default 1,
  stage                  text not null default 'estimate_received' check (stage in
                           ('estimate_received','waiting_approval','in_repair','to_recover','closed','rejected')),
  revise_note            text,
  checked_by             uuid,
  checked_at             timestamptz,
  approval_id            uuid references public.approvals(id) on delete set null,
  repaired_at            timestamptz,
  survey_note            text,
  recovery_invoice_id    uuid references public.invoices(id) on delete set null,
  closed_at              timestamptz,
  close_note             text,
  created_by             uuid default auth.uid(),
  created_at             timestamptz not null default now(),
  unique (tenant_id, job_no)
);
-- one live job per box
create unique index if not exists mnr_estimates_one_live on public.mnr_estimates (container_id) where stage not in ('closed','rejected');
create index if not exists mnr_estimates_booking_idx on public.mnr_estimates (returned_on_booking_id);
create index if not exists mnr_estimates_recovery_idx on public.mnr_estimates (recovery_invoice_id);
create index if not exists mnr_estimates_approval_idx on public.mnr_estimates (approval_id);

create table if not exists public.mnr_estimate_lines (
  id             uuid primary key default gen_random_uuid(),
  estimate_id    uuid not null references public.mnr_estimates(id) on delete cascade,
  line_no        integer not null,
  repair         text not null,          -- "Straighten side panel 0.6 m"
  code           text,                   -- "PNL-STR"
  hours          numeric not null default 0 check (hours >= 0),
  location_code  text,                   -- CEDEX / IICL location, optional
  component      text,
  damage_code    text,
  repair_code    text,
  qty            numeric not null default 1 check (qty > 0),
  responsibility text not null default 'user' check (responsibility in ('owner','user','third_party')),
  unique (estimate_id, line_no)
);

create table if not exists public.mnr_estimate_line_costs (
  line_id    uuid primary key references public.mnr_estimate_lines(id) on delete cascade,
  tenant_id  uuid not null references public.tenants(id),
  amount     numeric not null check (amount >= 0),
  currency   text not null default 'INR' check (currency in ('INR','USD')),
  set_by     uuid default auth.uid(),
  set_at     timestamptz not null default now()
);

alter table public.mnr_estimates enable row level security;
alter table public.mnr_estimate_lines enable row level security;
alter table public.mnr_estimate_line_costs enable row level security;

drop policy if exists "kl mnr estimates read" on public.mnr_estimates;
create policy "kl mnr estimates read" on public.mnr_estimates for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.kl_tenant(tenant_id) and (select public.can_read_mnr()));
drop policy if exists "kl mnr lines read" on public.mnr_estimate_lines;
create policy "kl mnr lines read" on public.mnr_estimate_lines for select to authenticated
  using ((select public.can_read_mnr()) and exists (select 1 from public.mnr_estimates e where e.id = estimate_id
          and e.tenant_id = (select public.auth_tenant_id()) and public.kl_tenant(e.tenant_id)));
drop policy if exists "kl mnr costs read" on public.mnr_estimate_line_costs;
create policy "kl mnr costs read" on public.mnr_estimate_line_costs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.kl_tenant(tenant_id) and (select public.kl_sees_amounts()));

revoke all on public.mnr_estimates, public.mnr_estimate_lines, public.mnr_estimate_line_costs from anon;
revoke insert, update, delete on public.mnr_estimates, public.mnr_estimate_lines, public.mnr_estimate_line_costs from authenticated;
grant select on public.mnr_estimates, public.mnr_estimate_lines, public.mnr_estimate_line_costs to authenticated;

create or replace function public.kl_mnr_me() returns text
language sql stable security definer set search_path to 'public' as $$
  select coalesce((select p.name from public.profiles p where p.id = auth.uid()), 'Admin') $$;
revoke all on function public.kl_mnr_me() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Open a job: the depot's estimate for a damaged box (or a box just returned empty, which is then surveyed damaged)
-- ---------------------------------------------------------------------------
create or replace function public.kl_mnr_open(
  p_container uuid, p_damage text, p_depot uuid default null, p_estimate_ref text default null, p_eir text default null,
  p_gate_in timestamptz default null, p_charge_to text default 'customer', p_booking uuid default null, p_charge_name text default null
) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare c record; v_ten uuid := public.auth_tenant_id(); v_booking uuid := p_booking; v_no text; v_id uuid; v_name text := nullif(trim(p_charge_name), '');
begin
  if not public.kl_tenant(v_ten) then raise exception 'M&R estimates are a Kinetic feature' using errcode = '42501'; end if;
  if not public.can_write_mnr() then raise exception 'You do not have access to open M&R jobs.' using errcode = '42501'; end if;
  if coalesce(trim(p_damage), '') = '' then raise exception 'Say what the damage is.'; end if;
  if p_charge_to not in ('customer','agent','kinetic') then raise exception 'Charge to must be customer, agent or Kinetic.'; end if;
  select id, tenant_id, container_no, fleet_status into c from public.containers where id = p_container for update;
  if not found or c.tenant_id <> v_ten then raise exception 'No such container'; end if;
  if coalesce(c.fleet_status, '') not in ('damaged', 'empty_returned') then
    raise exception '% is not back at a depot (it is %). Record the empty return first.', c.container_no, coalesce(c.fleet_status, 'not on the fleet');
  end if;
  if exists (select 1 from public.mnr_estimates where container_id = c.id and stage not in ('closed','rejected')) then
    raise exception '% already has an open M&R job.', c.container_no;
  end if;
  if v_booking is null then   -- the booking of its last turn
    select e.booking_id into v_booking from public.container_events e
     where e.container_id = c.id and e.cancelled_at is null and e.booking_id is not null order by e.event_at desc limit 1;
  end if;
  if v_booking is not null and not exists (select 1 from public.bookings b where b.id = v_booking and b.tenant_id = v_ten) then
    raise exception 'No such booking';
  end if;
  if v_name is null then
    v_name := case p_charge_to
      when 'kinetic' then 'Kinetic (wear and tear)'
      when 'customer' then (select b.booking_party_name from public.bookings b where b.id = v_booking)
      else null end;
  end if;
  if c.fleet_status = 'empty_returned' then
    insert into public.container_events (container_id, event, event_at, depot_id, note)
    values (c.id, 'survey_damaged', least(coalesce(p_gate_in, now()), now()), p_depot, 'M&R job opened');
  end if;

  perform pg_advisory_xact_lock(hashtext('kl_mnr_job_no:' || v_ten::text));
  select 'MR-' || lpad((coalesce(max(substring(job_no from 4)::int), 0) + 1)::text, 4, '0') into v_no
    from public.mnr_estimates where tenant_id = v_ten and job_no ~ '^MR-[0-9]+$';
  insert into public.mnr_estimates (tenant_id, job_no, container_id, depot_id, returned_on_booking_id, estimate_ref, eir_no, gate_in_at,
                                    damage, charge_to, charge_to_name)
  values (v_ten, v_no, c.id, p_depot, v_booking, nullif(trim(p_estimate_ref), ''), nullif(trim(p_eir), ''), p_gate_in,
          trim(p_damage), p_charge_to, v_name)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Lines (no amounts) and line amounts (Admin and Accounts)
-- ---------------------------------------------------------------------------
-- p_lines: [{repair, code, hours, qty, responsibility, location_code, component, damage_code, repair_code}, ...]
-- Replaces every line; allowed only while the estimate is with M&R (before it goes to Admin, or after a revise).
create or replace function public.kl_mnr_set_lines(p_estimate uuid, p_lines jsonb) returns integer
language plpgsql security definer set search_path to 'public' as $$
declare e record; n integer := 0; l jsonb;
begin
  if not public.can_write_mnr() then raise exception 'You do not have access to change M&R estimates.' using errcode = '42501'; end if;
  select id, tenant_id, stage into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such estimate'; end if;
  if e.stage <> 'estimate_received' then raise exception 'Lines can be changed only before the estimate goes to Admin.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one repair line.'; end if;
  delete from public.mnr_estimate_lines where estimate_id = e.id;
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce(trim(l ->> 'repair'), '') = '' then raise exception 'Every line needs the repair.'; end if;
    n := n + 1;
    insert into public.mnr_estimate_lines (estimate_id, line_no, repair, code, hours, qty, responsibility, location_code, component, damage_code, repair_code)
    values (e.id, n, trim(l ->> 'repair'), nullif(trim(l ->> 'code'), ''), coalesce((l ->> 'hours')::numeric, 0),
            coalesce((l ->> 'qty')::numeric, 1), coalesce(nullif(l ->> 'responsibility', ''), 'user'),
            nullif(trim(l ->> 'location_code'), ''), nullif(trim(l ->> 'component'), ''), nullif(trim(l ->> 'damage_code'), ''),
            nullif(trim(l ->> 'repair_code'), ''));
  end loop;
  return n;
end $$;

create or replace function public.kl_mnr_set_cost(p_line uuid, p_amount numeric, p_currency text default 'INR') returns void
language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if not public.kl_sees_amounts() then raise exception 'Only Admin and Accounts enter M&R amounts.' using errcode = '42501'; end if;
  select x.id, x.tenant_id, x.stage into e from public.mnr_estimate_lines l join public.mnr_estimates x on x.id = l.estimate_id
   where l.id = p_line and x.tenant_id = public.auth_tenant_id();
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such line'; end if;
  if e.stage not in ('estimate_received','waiting_approval') then raise exception 'Amounts are fixed once the estimate is approved.'; end if;
  if p_amount is null then
    delete from public.mnr_estimate_line_costs where line_id = p_line;
    return;
  end if;
  if p_amount < 0 then raise exception 'An amount cannot be below zero.'; end if;
  insert into public.mnr_estimate_line_costs (line_id, tenant_id, amount, currency)
  values (p_line, e.tenant_id, p_amount, coalesce(p_currency, 'INR'))
  on conflict (line_id) do update set amount = excluded.amount, currency = excluded.currency, set_by = auth.uid(), set_at = now();
end $$;

-- ---------------------------------------------------------------------------
-- 4. Send to Admin, and Admin's decision (approve / ask the depot to revise / reject)
-- ---------------------------------------------------------------------------
create or replace function public.kl_mnr_send_for_approval(p_estimate uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare e record; v_box text; v_ap uuid;
begin
  if not (public.is_admin() or public.can_write_mnr()) then raise exception 'You do not have access to send M&R estimates.' using errcode = '42501'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such estimate'; end if;
  if e.stage <> 'estimate_received' then raise exception 'This estimate is not waiting to be sent.'; end if;
  if not exists (select 1 from public.mnr_estimate_lines where estimate_id = e.id) then raise exception 'The estimate has no lines.'; end if;
  select container_no into v_box from public.containers where id = e.container_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, payload)
  values (e.tenant_id, 'repair_estimate', e.id::text, e.returned_on_booking_id, e.job_no,
          'M&R ' || e.job_no || ' for ' || v_box || ': ' || e.damage || ' (version ' || e.version || ')',
          public.kl_mnr_me(), auth.uid(),
          jsonb_build_object('job', e.job_no, 'version', e.version,
                             'lines', (select count(*) from public.mnr_estimate_lines where estimate_id = e.id),
                             'user_lines', (select count(*) from public.mnr_estimate_lines where estimate_id = e.id and responsibility = 'user'),
                             'charge_to', e.charge_to))
  returning id into v_ap;
  update public.mnr_estimates set stage = 'waiting_approval', checked_by = auth.uid(), checked_at = now(), approval_id = v_ap, revise_note = null
   where id = e.id;
  return v_ap;
end $$;

-- The approval row moves the job, whether it is decided here or on Approvals.
create or replace function public.kl_apply_mnr_approval() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if new.entity_type <> 'repair_estimate' or new.status is not distinct from old.status or not public.kl_tenant(new.tenant_id) then return new; end if;
  select id, stage into e from public.mnr_estimates where approval_id = new.id for update;
  if not found or e.stage <> 'waiting_approval' then return new; end if;
  if new.status = 'Approved' then
    if exists (select 1 from public.mnr_estimate_lines l where l.estimate_id = e.id
                and not exists (select 1 from public.mnr_estimate_line_costs k where k.line_id = l.id)) then
      raise exception 'Enter the amount of every repair line on M&R before approving.' using errcode = 'restrict_violation';
    end if;
    update public.mnr_estimates set stage = 'in_repair' where id = e.id;
  elsif new.status = 'Rejected' then
    update public.mnr_estimates set stage = 'rejected', closed_at = now(), close_note = coalesce(new.reject_reason, 'Rejected') where id = e.id;
  end if;
  return new;
end $$;
drop trigger if exists kl_apply_mnr_approval on public.approvals;
create trigger kl_apply_mnr_approval after update of status on public.approvals for each row execute function public.kl_apply_mnr_approval();
revoke all on function public.kl_apply_mnr_approval() from public, anon, authenticated;

create or replace function public.kl_mnr_decide(p_estimate uuid, p_decision text, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e record; v_ap uuid;
begin
  if not public.is_admin() then raise exception 'Only Admin decides M&R estimates.' using errcode = '42501'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such estimate'; end if;
  if e.stage <> 'waiting_approval' then raise exception 'This estimate is not waiting for approval.'; end if;
  if p_decision not in ('approve','revise','reject') then raise exception 'Decision must be approve, revise or reject.'; end if;
  if p_decision <> 'approve' and coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  v_ap := e.approval_id;
  if p_decision = 'revise' then
    -- back to M&R for the depot's new version; the approval closes as Rejected with the reason
    update public.mnr_estimates set stage = 'estimate_received', version = version + 1, revise_note = trim(p_reason), approval_id = null where id = e.id;
    update public.approvals set status = 'Rejected', decided_by = public.kl_mnr_me(), decided_at = now(),
           reject_reason = 'Depot to revise: ' || trim(p_reason) where id = v_ap and status = 'Pending';
    return;
  end if;
  update public.approvals set status = case when p_decision = 'approve' then 'Approved' else 'Rejected' end,
         decided_by = public.kl_mnr_me(), decided_at = now(),
         reject_reason = case when p_decision = 'approve' then null else trim(p_reason) end
   where id = v_ap and status = 'Pending';
  if not found then raise exception 'The approval for this estimate is not pending.'; end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Repair passed: box back to available; user lines go to recovery, otherwise the job closes as Kinetic's cost
-- ---------------------------------------------------------------------------
create or replace function public.kl_mnr_mark_repaired(p_estimate uuid, p_survey_note text default null, p_at timestamptz default null) returns text
language plpgsql security definer set search_path to 'public' as $$
declare e record; v_status text; v_at timestamptz := least(coalesce(p_at, now()), now()); v_next text;
begin
  if not public.can_write_mnr() then raise exception 'You do not have access to M&R.' using errcode = '42501'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such estimate'; end if;
  if e.stage <> 'in_repair' then raise exception 'This job is not in repair.'; end if;
  select fleet_status into v_status from public.containers where id = e.container_id;
  if v_status = 'damaged' then
    insert into public.container_events (container_id, event, event_at, depot_id, note)
    values (e.container_id, 'repair_passed', v_at, e.depot_id, 'M&R ' || e.job_no || ' repair passed');
  end if;
  v_next := case when e.charge_to <> 'kinetic' and exists (select 1 from public.mnr_estimate_lines where estimate_id = e.id and responsibility = 'user')
                 then 'to_recover' else 'closed' end;
  update public.mnr_estimates set stage = v_next, repaired_at = v_at, survey_note = nullif(trim(p_survey_note), ''),
         closed_at = case when v_next = 'closed' then now() end,
         close_note = case when v_next = 'closed' then 'Kinetic''s cost' end
   where id = e.id;
  return v_next;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Recovery: an invoice line "M&R MR-0007 ..." on a Kinetic sales invoice of the same booking links the job;
--    a cancelled invoice frees it; a paid one (Zoho read-back or Mark as paid) closes it.
-- ---------------------------------------------------------------------------
create or replace function public.kl_link_mnr_line() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare i record; v_no text;
begin
  if new.particulars is null or new.particulars not ilike 'M&R MR-%' then return new; end if;
  select x.id, x.tenant_id, x.booking_id, x.type into i from public.invoices x where x.id = new.invoice_id;
  if not found or i.booking_id is null or i.type <> 'AR' or not public.kl_tenant(i.tenant_id) then return new; end if;
  v_no := upper(substring(new.particulars from '(MR-[0-9]+)'));
  update public.mnr_estimates set recovery_invoice_id = i.id
   where tenant_id = i.tenant_id and job_no = v_no and returned_on_booking_id = i.booking_id and stage = 'to_recover' and recovery_invoice_id is null;
  return new;
end $$;
drop trigger if exists kl_link_mnr_line on public.invoice_lines;
create trigger kl_link_mnr_line after insert on public.invoice_lines for each row execute function public.kl_link_mnr_line();
revoke all on function public.kl_link_mnr_line() from public, anon, authenticated;

create or replace function public.kl_mnr_recovery_invoice() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.kl_tenant(new.tenant_id) then return new; end if;
  if new.status = 'Cancelled' and old.status is distinct from 'Cancelled' then
    update public.mnr_estimates set recovery_invoice_id = null where recovery_invoice_id = new.id and stage = 'to_recover';
  elsif (new.paid_at is not null and old.paid_at is null) or (new.status = 'Paid' and old.status is distinct from 'Paid') then
    update public.mnr_estimates set stage = 'closed', closed_at = now(), close_note = 'Recovered'
     where recovery_invoice_id = new.id and stage = 'to_recover';
  end if;
  return new;
end $$;
drop trigger if exists kl_mnr_recovery_invoice on public.invoices;
create trigger kl_mnr_recovery_invoice after update of status, paid_at on public.invoices for each row execute function public.kl_mnr_recovery_invoice();
revoke all on function public.kl_mnr_recovery_invoice() from public, anon, authenticated;

-- Admin closes a job by hand (recovered outside the ERP, or written off), with a note
create or replace function public.kl_mnr_close(p_estimate uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e record;
begin
  if not public.is_admin() then raise exception 'Only Admin closes an M&R job by hand.' using errcode = '42501'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Say why the job is closed.'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such estimate'; end if;
  if e.stage <> 'to_recover' then raise exception 'Only a job waiting for recovery can be closed by hand.'; end if;
  update public.mnr_estimates set stage = 'closed', closed_at = now(), close_note = trim(p_note) where id = e.id;
end $$;

-- ---------------------------------------------------------------------------
-- 7. Reads for K12 and the booking's Invoicing tab. Amounts only for kl_sees_amounts(), else null.
-- ---------------------------------------------------------------------------
create or replace function public.kl_mnr_board() returns table (
  id uuid, job_no text, container_id uuid, container_no text, depot text, damage text, charge_to text, charge_to_name text,
  stage text, version integer, booking_id uuid, booking_ref text, estimate_ref text, eir_no text, gate_in_at timestamptz,
  revise_note text, approval_id uuid, repaired_at timestamptz, recovery_invoice text, closed_at timestamptz, close_note text,
  created_at timestamptz, line_count bigint, priced_lines bigint, total numeric, user_total numeric, currency text
)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_amounts boolean := public.kl_sees_amounts(); v_ten uuid := public.auth_tenant_id();
begin
  if not public.kl_tenant(v_ten) or not public.can_read_mnr() then raise exception 'You do not have access to M&R.' using errcode = '42501'; end if;
  return query
  select e.id, e.job_no, e.container_id, c.container_no, d.name, e.damage, e.charge_to, e.charge_to_name,
         e.stage, e.version, e.returned_on_booking_id, b.booking_ref, e.estimate_ref, e.eir_no, e.gate_in_at,
         e.revise_note, e.approval_id, e.repaired_at,
         coalesce(i.erp_ref, i.zoho_invoice_number), e.closed_at, e.close_note, e.created_at,
         (select count(*) from public.mnr_estimate_lines l where l.estimate_id = e.id),
         (select count(*) from public.mnr_estimate_lines l join public.mnr_estimate_line_costs k on k.line_id = l.id where l.estimate_id = e.id),
         case when v_amounts then (select sum(k.amount) from public.mnr_estimate_lines l join public.mnr_estimate_line_costs k on k.line_id = l.id where l.estimate_id = e.id) end,
         case when v_amounts then (select sum(k.amount) from public.mnr_estimate_lines l join public.mnr_estimate_line_costs k on k.line_id = l.id where l.estimate_id = e.id and l.responsibility = 'user') end,
         case when v_amounts then (select min(k.currency) from public.mnr_estimate_lines l join public.mnr_estimate_line_costs k on k.line_id = l.id where l.estimate_id = e.id) end
    from public.mnr_estimates e
    join public.containers c on c.id = e.container_id
    left join public.empty_depots d on d.id = e.depot_id
    left join public.bookings b on b.id = e.returned_on_booking_id
    left join public.invoices i on i.id = e.recovery_invoice_id
   where e.tenant_id = v_ten
   order by e.created_at desc;
end $$;

create or replace function public.kl_mnr_lines(p_estimate uuid) returns table (
  id uuid, line_no integer, repair text, code text, hours numeric, qty numeric, responsibility text,
  location_code text, component text, damage_code text, repair_code text, amount numeric, currency text
)
language plpgsql stable security definer set search_path to 'public' as $$
declare v_amounts boolean := public.kl_sees_amounts();
begin
  if not public.kl_tenant(public.auth_tenant_id()) or not public.can_read_mnr() then raise exception 'You do not have access to M&R.' using errcode = '42501'; end if;
  return query
  select l.id, l.line_no, l.repair, l.code, l.hours, l.qty, l.responsibility, l.location_code, l.component, l.damage_code, l.repair_code,
         case when v_amounts then k.amount end, case when v_amounts then k.currency end
    from public.mnr_estimate_lines l
    join public.mnr_estimates e on e.id = l.estimate_id and e.tenant_id = public.auth_tenant_id()
    left join public.mnr_estimate_line_costs k on k.line_id = l.id
   where l.estimate_id = p_estimate
   order by l.line_no;
end $$;

-- Jobs of a booking waiting for recovery, with the user lines to put on a KLDN / KLINV. Admin and Accounts only.
create or replace function public.kl_mnr_to_recover(p_booking uuid) returns table (
  id uuid, job_no text, container_no text, damage text, repair text, amount numeric, currency text
)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.kl_tenant(public.auth_tenant_id()) or not public.kl_sees_amounts() then raise exception 'Only Admin and Accounts see M&R amounts.' using errcode = '42501'; end if;
  return query
  select e.id, e.job_no, c.container_no, e.damage, l.repair, k.amount, k.currency
    from public.mnr_estimates e
    join public.containers c on c.id = e.container_id
    join public.mnr_estimate_lines l on l.estimate_id = e.id and l.responsibility = 'user'
    join public.mnr_estimate_line_costs k on k.line_id = l.id
   where e.tenant_id = public.auth_tenant_id() and e.returned_on_booking_id = p_booking and e.stage = 'to_recover' and e.recovery_invoice_id is null
   order by e.job_no, l.line_no;
end $$;

do $g$
declare f text;
begin
  foreach f in array array[
    'kl_mnr_open(uuid,text,uuid,text,text,timestamptz,text,uuid,text)', 'kl_mnr_set_lines(uuid,jsonb)', 'kl_mnr_set_cost(uuid,numeric,text)',
    'kl_mnr_send_for_approval(uuid)', 'kl_mnr_decide(uuid,text,text)', 'kl_mnr_mark_repaired(uuid,text,timestamptz)',
    'kl_mnr_close(uuid,text)', 'kl_mnr_board()', 'kl_mnr_lines(uuid)', 'kl_mnr_to_recover(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $g$;

commit;
