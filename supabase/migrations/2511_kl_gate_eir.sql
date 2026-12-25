-- 2511 Kinetic: depot gate photos and EIR on each box, with the repair estimate opened from a damaged gate-in (Siddharth 21 Dec).
-- Kinetic only (kl_tenant). RKS and Fedrex are not read or changed.
--   1. kl_gate_eirs: one row per depot gate move of a box (in or out): date, depot, EIR no., condition (sound or damaged), seal,
--      remark, the EIR scan and the gate photos. Files sit in the private bucket container-files (1220) under
--      <company id>/gate-eir/<container id>/ ; the bucket's policies already let only the company's staff read and upload.
--   2. kl_gate_eir_save: add or change one (a damaged one needs at least one photo). With a booking, the booking's own box
--      date is filled when it is still blank (export gate out -> "Empty picked up from depot", import gate in -> "Empty
--      returned at destination depot"), so the Lifecycle stays in sync. A date already there is left as it is.
--   3. kl_gate_eir_cancel: cancel with a reason (kept, struck through).
--   4. kl_mnr_open_from_eir: open the M&R estimate from a damaged gate-in (uses 1008's kl_mnr_open with the EIR no., gate date,
--      depot and booking), and links the two, so Admin sees the photos when approving.
-- Undo: 2511_undo.sql. Proof: 2511_proof.sql (rolls back).

create table if not exists public.kl_gate_eirs (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default public.auth_tenant_id() references public.tenants(id),
  container_id   uuid not null references public.containers(id) on delete cascade,
  direction      text not null check (direction in ('in', 'out')),
  gate_at        timestamptz not null,
  depot_id       uuid references public.empty_depots(id),
  booking_id     uuid references public.bookings(id) on delete set null,
  eir_no         text,
  condition      text not null default 'sound' check (condition in ('sound', 'damaged')),
  seal_no        text,
  remark         text,
  eir_file       jsonb,
  photos         jsonb not null default '[]'::jsonb,
  estimate_id    uuid references public.mnr_estimates(id) on delete set null,
  created_by     uuid default auth.uid(),
  created_by_name text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  cancelled_at   timestamptz,
  cancel_reason  text
);
create index if not exists kl_gate_eirs_box on public.kl_gate_eirs (container_id, gate_at desc);
create index if not exists kl_gate_eirs_estimate on public.kl_gate_eirs (estimate_id) where estimate_id is not null;

alter table public.kl_gate_eirs enable row level security;
-- Read: the company's staff who see M&R or record box moves. Writes only through the functions below.
create or replace function public.kl_gate_eir_writer() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.auth_role(), '') not in ('customer', 'agent', '')
     and (public.is_admin() or public.can_write_mnr() or public.can('kl.equipment.use')) $$;
create or replace function public.kl_gate_eir_reader() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.kl_gate_eir_writer() or (coalesce(public.auth_role(), '') not in ('customer', 'agent', '')
     and (public.can_read_mnr() or public.can('kl.equipment.view'))) $$;
revoke all on function public.kl_gate_eir_reader() from public, anon;
revoke all on function public.kl_gate_eir_writer() from public, anon;
grant execute on function public.kl_gate_eir_reader() to authenticated;
grant execute on function public.kl_gate_eir_writer() to authenticated;

drop policy if exists kl_gate_eirs_read on public.kl_gate_eirs;
create policy kl_gate_eirs_read on public.kl_gate_eirs for select to authenticated
  using (tenant_id = (select public.auth_tenant_id()) and public.kl_tenant(tenant_id) and (select public.kl_gate_eir_reader()));
revoke insert, update, delete on public.kl_gate_eirs from anon, authenticated;
grant select on public.kl_gate_eirs to authenticated;

-- Files given must be { path, name, type, size } and sit under this company's gate-eir folder for this box.
create or replace function public.kl_gate_eir_files_ok(p_files jsonb, p_prefix text) returns boolean
language sql immutable as $$
  select coalesce(bool_and(jsonb_typeof(f) = 'object' and coalesce(f->>'path', '') like p_prefix || '%' and position('..' in f->>'path') = 0), true)
    from jsonb_array_elements(case when jsonb_typeof(p_files) = 'array' then p_files else '[]'::jsonb end) f $$;

create or replace function public.kl_gate_eir_save(
  p_id uuid, p_container uuid, p_direction text, p_gate_at timestamptz, p_depot uuid default null, p_booking uuid default null,
  p_eir_no text default null, p_condition text default 'sound', p_seal text default null, p_remark text default null,
  p_photos jsonb default '[]'::jsonb, p_eir_file jsonb default null
) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); c record; b record; old public.kl_gate_eirs%rowtype; v_id uuid; v_prefix text;
        v_photos jsonb := coalesce(p_photos, '[]'::jsonb); v_key text; v_no text;
begin
  if not public.kl_tenant(v_ten) then raise exception 'Gate EIRs are a Kinetic feature' using errcode = '42501'; end if;
  if not public.kl_gate_eir_writer() then raise exception 'You do not have access to record gate EIRs.' using errcode = '42501'; end if;
  if p_direction not in ('in', 'out') then raise exception 'Gate in or gate out?'; end if;
  if p_condition not in ('sound', 'damaged') then raise exception 'Condition must be sound or damaged.'; end if;
  if p_gate_at is null then raise exception 'Give the gate date.'; end if;
  if p_gate_at > now() + interval '1 day' then raise exception 'The gate date cannot be in the future.'; end if;
  if jsonb_typeof(v_photos) <> 'array' then raise exception 'Photos must be a list.'; end if;
  if jsonb_array_length(v_photos) > 30 then raise exception 'Up to 30 photos on one EIR.'; end if;
  select id, tenant_id, container_no into c from public.containers where id = p_container;
  if not found or c.tenant_id <> v_ten then raise exception 'No such container'; end if;
  v_prefix := v_ten::text || '/gate-eir/' || c.id::text || '/';
  if not public.kl_gate_eir_files_ok(v_photos, v_prefix)
     or (p_eir_file is not null and not public.kl_gate_eir_files_ok(jsonb_build_array(p_eir_file), v_prefix)) then
    raise exception 'A file is not in this box''s folder.' using errcode = '42501';
  end if;
  if p_condition = 'damaged' and jsonb_array_length(v_photos) = 0 then
    raise exception 'A damaged box needs at least one photo, so Admin can see the damage when approving the repair.';
  end if;
  if p_depot is not null and not exists (select 1 from public.empty_depots d where d.id = p_depot) then raise exception 'No such depot'; end if;
  if p_booking is not null then
    select id, tenant_id, direction, module into b from public.bookings where id = p_booking;
    if not found or b.tenant_id <> v_ten then raise exception 'No such booking'; end if;
  end if;

  if p_id is null then
    insert into public.kl_gate_eirs (tenant_id, container_id, direction, gate_at, depot_id, booking_id, eir_no, condition, seal_no, remark,
                                     eir_file, photos, created_by_name)
    values (v_ten, c.id, p_direction, p_gate_at, p_depot, p_booking, nullif(trim(p_eir_no), ''), p_condition, nullif(trim(p_seal), ''),
            nullif(trim(p_remark), ''), p_eir_file, v_photos, public.kl_mnr_me())
    returning id into v_id;
  else
    select * into old from public.kl_gate_eirs where id = p_id and tenant_id = v_ten for update;
    if not found then raise exception 'No such EIR'; end if;
    if old.cancelled_at is not null then raise exception 'This EIR was cancelled.'; end if;
    if old.container_id <> c.id then raise exception 'An EIR stays on its own box.'; end if;
    if old.estimate_id is not null and p_condition = 'sound' then
      raise exception 'A repair estimate was opened from this EIR, so it stays damaged.';
    end if;
    update public.kl_gate_eirs set direction = p_direction, gate_at = p_gate_at, depot_id = p_depot, booking_id = p_booking,
           eir_no = nullif(trim(p_eir_no), ''), condition = p_condition, seal_no = nullif(trim(p_seal), ''), remark = nullif(trim(p_remark), ''),
           eir_file = p_eir_file, photos = v_photos, updated_at = now()
     where id = p_id returning id into v_id;
    -- keep the estimate's EIR no. and gate date in sync while it is still with M&R
    if old.estimate_id is not null then
      update public.mnr_estimates set eir_no = nullif(trim(p_eir_no), ''), gate_in_at = p_gate_at
       where id = old.estimate_id and stage in ('estimate_received', 'waiting_approval');
    end if;
  end if;

  -- In sync: fill the booking's own box date when it is still blank (never overwrite a date already there).
  if p_booking is not null then
   if b.module = 'nvocc' then
    v_key := case when p_direction = 'out' and coalesce(b.direction, 'Export') <> 'Import' then 'gate_out'
                  when p_direction = 'in' and b.direction = 'Import' then 'empty_return' end;
    if v_key is not null then
      v_no := upper(regexp_replace(c.container_no, '\s', '', 'g'));
      insert into public.container_activity_marks (tenant_id, booking_id, key, container_no, completed_at, marked_by)
      values (v_ten, p_booking, v_key, v_no, p_gate_at, public.kl_mnr_me() || ' (gate EIR)')
      on conflict (booking_id, key, container_no) do update set completed_at = excluded.completed_at, marked_by = excluded.marked_by
        where public.container_activity_marks.completed_at is null;
    end if;
   end if;
  end if;
  return v_id;
end $$;

create or replace function public.kl_gate_eir_cancel(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare e public.kl_gate_eirs%rowtype;
begin
  if not public.kl_tenant(public.auth_tenant_id()) or not public.kl_gate_eir_writer() then
    raise exception 'You do not have access to record gate EIRs.' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason.'; end if;
  select * into e from public.kl_gate_eirs where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found then raise exception 'No such EIR'; end if;
  if e.cancelled_at is not null then return; end if;
  if e.estimate_id is not null and exists (select 1 from public.mnr_estimates m where m.id = e.estimate_id and m.stage not in ('closed', 'rejected')) then
    raise exception 'A repair estimate is open from this EIR. Reject or close it first.';
  end if;
  update public.kl_gate_eirs set cancelled_at = now(), cancel_reason = trim(p_reason) where id = p_id;
end $$;

create or replace function public.kl_mnr_open_from_eir(
  p_eir uuid, p_damage text, p_charge_to text default 'customer', p_charge_name text default null, p_estimate_ref text default null
) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare e public.kl_gate_eirs%rowtype; v_est uuid;
begin
  select * into e from public.kl_gate_eirs where id = p_eir and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(e.tenant_id) then raise exception 'No such EIR'; end if;
  if e.cancelled_at is not null then raise exception 'This EIR was cancelled.'; end if;
  if e.direction <> 'in' or e.condition <> 'damaged' then raise exception 'A repair estimate opens from a damaged gate-in.'; end if;
  if e.estimate_id is not null and exists (select 1 from public.mnr_estimates m where m.id = e.estimate_id and m.stage not in ('closed', 'rejected')) then
    raise exception 'A repair estimate is already open from this EIR.';
  end if;
  -- kl_mnr_open checks access, that the box is back at a depot and has no other open job, and numbers the job MR-0001...
  v_est := public.kl_mnr_open(e.container_id, p_damage, e.depot_id, p_estimate_ref, e.eir_no, e.gate_at, p_charge_to, e.booking_id, p_charge_name);
  update public.kl_gate_eirs set estimate_id = v_est, updated_at = now() where id = e.id;
  return v_est;
end $$;

-- The EIRs behind an M&R job (for its card): any EIR linked to it, newest first. Same readers as M&R.
create or replace function public.kl_mnr_eirs(p_estimate uuid) returns setof public.kl_gate_eirs
language sql stable security definer set search_path to 'public' as $$
  select g.* from public.kl_gate_eirs g
   where g.estimate_id = p_estimate and g.tenant_id = public.auth_tenant_id() and public.kl_tenant(g.tenant_id)
     and (public.can_read_mnr() or public.kl_gate_eir_reader())
   order by g.gate_at desc $$;

revoke all on function public.kl_gate_eir_save(uuid, uuid, text, timestamptz, uuid, uuid, text, text, text, text, jsonb, jsonb) from public, anon;
revoke all on function public.kl_gate_eir_cancel(uuid, text) from public, anon;
revoke all on function public.kl_mnr_open_from_eir(uuid, text, text, text, text) from public, anon;
revoke all on function public.kl_mnr_eirs(uuid) from public, anon;
grant execute on function public.kl_gate_eir_save(uuid, uuid, text, timestamptz, uuid, uuid, text, text, text, text, jsonb, jsonb) to authenticated;
grant execute on function public.kl_gate_eir_cancel(uuid, text) to authenticated;
grant execute on function public.kl_mnr_open_from_eir(uuid, text, text, text, text) to authenticated;
grant execute on function public.kl_mnr_eirs(uuid) to authenticated;
