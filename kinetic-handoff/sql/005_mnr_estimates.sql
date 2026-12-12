-- 005  M&R estimates: repair lines staff can see, costs only Admin and Accounts can see
-- Screens: K12 M&R (Admin and staff views), K21 Approvals > MNR, K07 (KLDN recovery)
-- DRAFT. Dry-run locally only.
--
-- The live mnr_jobs table (id text, stage, data jsonb) is empty for every tenant today. Keep it for the
-- job card, photos (mnr_damage_photos) and stage, but do NOT put amounts in mnr_jobs.data: anyone with
-- mnr.jobs.view can read that jsonb. Amounts go in mnr_estimate_line_costs below (RLS works on rows, not
-- on keys inside a jsonb, so money must sit in its own table).
--
-- Flow (doc, matches mockups): depot sends estimate -> MNR checks codes and photos (no amounts) ->
-- Admin approves every estimate in Approvals > MNR -> repair -> survey passed -> user lines recovered
-- from customer or agent on a KLDN debit note linked to the booking that returned the box.

create table if not exists public.mnr_estimates (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default public.auth_tenant_id(),
  job_id         text references public.mnr_jobs(id),
  container_id   uuid not null references public.containers(id),
  depot_id       uuid references public.empty_depots(id),
  returned_on_booking_id uuid references public.bookings(id),     -- whose turn damaged it; the KLDN goes here
  estimate_ref   text,                                            -- depot's own estimate number
  version        integer not null default 1,
  stage          text not null default 'estimate_received' check (stage in
                   ('estimate_received','waiting_approval','in_repair','repaired','to_recover','closed','rejected')),
  checked_by     uuid,  checked_at timestamptz,                    -- MNR check of codes and photos
  approval_id    uuid references public.approvals(id),             -- Admin decision
  recovery_invoice_id uuid references public.invoices(id),         -- KLDN
  created_at     timestamptz not null default now(),
  unique (container_id, estimate_ref, version)
);

create table if not exists public.mnr_estimate_lines (
  id            uuid primary key default gen_random_uuid(),
  estimate_id   uuid not null references public.mnr_estimates(id) on delete cascade,
  line_no       integer not null,
  location_code text,             -- CEDEX / IICL location, e.g. DB1N
  component     text,             -- e.g. PAA (panel)
  damage_code   text,             -- e.g. DT (dent)
  repair_code   text,             -- e.g. RP (replace)
  qty           numeric not null default 1,
  labour_hours  numeric not null default 0,
  responsibility text not null check (responsibility in ('owner','user','third_party')),
  note          text,
  unique (estimate_id, line_no)
);

-- Money for each line: Admin and Accounts only.
create table if not exists public.mnr_estimate_line_costs (
  line_id       uuid primary key references public.mnr_estimate_lines(id) on delete cascade,
  tenant_id     uuid not null default public.auth_tenant_id(),
  labour_rate   numeric not null default 0,
  labour_amount numeric not null default 0,
  material_amount numeric not null default 0,
  currency      text not null default 'INR',
  total         numeric generated always as (labour_amount + material_amount) stored
);

alter table public.mnr_estimates enable row level security;
alter table public.mnr_estimate_lines enable row level security;
alter table public.mnr_estimate_line_costs enable row level security;

drop policy if exists "kl mnr est read" on public.mnr_estimates;
create policy "kl mnr est read" on public.mnr_estimates for select using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_mnr()));
drop policy if exists "kl mnr est write" on public.mnr_estimates;
create policy "kl mnr est write" on public.mnr_estimates for all using (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_mnr()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.can_write_mnr()));
drop policy if exists "kl mnr lines read" on public.mnr_estimate_lines;
create policy "kl mnr lines read" on public.mnr_estimate_lines for select using (exists (select 1 from public.mnr_estimates e where e.id = estimate_id
  and e.tenant_id = (select public.auth_tenant_id())) and (select public.can_read_mnr()));
drop policy if exists "kl mnr lines write" on public.mnr_estimate_lines;
create policy "kl mnr lines write" on public.mnr_estimate_lines for all using (exists (select 1 from public.mnr_estimates e where e.id = estimate_id
  and e.tenant_id = (select public.auth_tenant_id())) and (select public.can_write_mnr()))
  with check (exists (select 1 from public.mnr_estimates e where e.id = estimate_id and e.tenant_id = (select public.auth_tenant_id())) and (select public.can_write_mnr()));
drop policy if exists "kl mnr costs read" on public.mnr_estimate_line_costs;
create policy "kl mnr costs read" on public.mnr_estimate_line_costs for select using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));
drop policy if exists "kl mnr costs write" on public.mnr_estimate_line_costs;
create policy "kl mnr costs write" on public.mnr_estimate_line_costs for all using (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.kl_sees_amounts()));

-- MNR sends a checked estimate to Admin. Creates the approval row; amounts are not copied into it
-- (approvals is readable by staff approvers), Admin opens the costs from the estimate.
create or replace function public.kl_mnr_send_for_approval(p_estimate uuid) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare e public.mnr_estimates%rowtype; v_ap uuid; v_box text;
begin
  if not public.can_write_mnr() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or e.stage <> 'estimate_received' then raise exception 'Estimate is not waiting for a check'; end if;
  if not exists (select 1 from public.mnr_estimate_lines where estimate_id = e.id) then raise exception 'Estimate has no lines'; end if;
  select container_no into v_box from public.containers where id = e.container_id;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, requested_by_user, payload)
  values (e.tenant_id, 'mnr_estimate', e.id::text, e.returned_on_booking_id, v_box,
          'M&R estimate ' || coalesce(e.estimate_ref, '') || ' for ' || v_box, coalesce(auth.uid()::text, 'system'), auth.uid(),
          jsonb_build_object('lines', (select count(*) from public.mnr_estimate_lines where estimate_id = e.id),
                             'user_lines', (select count(*) from public.mnr_estimate_lines where estimate_id = e.id and responsibility = 'user')))
  returning id into v_ap;
  update public.mnr_estimates set stage = 'waiting_approval', checked_by = auth.uid(), checked_at = now(), approval_id = v_ap where id = e.id;
  return v_ap;
end $$;
grant execute on function public.kl_mnr_send_for_approval(uuid) to authenticated;

-- Admin decides. Approve moves the estimate to in_repair; reject sends it back to the depot.
create or replace function public.kl_mnr_decide(p_estimate uuid, p_approve boolean, p_reason text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e public.mnr_estimates%rowtype;
begin
  if not public.is_admin() then raise exception 'Only Admin approves M&R estimates' using errcode = '42501'; end if;
  select * into e from public.mnr_estimates where id = p_estimate and tenant_id = public.auth_tenant_id() for update;
  if not found or e.stage <> 'waiting_approval' then raise exception 'Estimate is not waiting for approval'; end if;
  if not p_approve and coalesce(trim(p_reason), '') = '' then raise exception 'A reason is needed to reject'; end if;
  update public.approvals set status = case when p_approve then 'Approved' else 'Rejected' end, decided_by = auth.uid()::text,
         decided_at = now(), reject_reason = case when p_approve then null else p_reason end where id = e.approval_id;
  update public.mnr_estimates set stage = case when p_approve then 'in_repair' else 'rejected' end where id = e.id;
end $$;
grant execute on function public.kl_mnr_decide(uuid, boolean, text) to authenticated;
