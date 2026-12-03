-- C7: per-container dates on the Container activities tab of an RKS booking.
-- One row per (booking, container, step). A row is either a date (done_on) or a skip (skipped = true). Un-marking deletes the row.
-- container_no '' means "the whole booking" and is used only while a booking has no containers listed yet.
-- A step counts as done for the booking only when every listed container has a row (date or skip); that is worked out in the app, not stored.
-- Every insert, update and delete is audited by audit_row_change (container, step, date, who).
create table if not exists public.ff_container_activity_marks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default public.auth_tenant_id() references public.tenants(id),
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  container_no text not null default '',
  step_key text not null,
  done_on date,
  skipped boolean not null default false,
  marked_by uuid default auth.uid(),
  marked_by_name text,
  marked_at timestamptz not null default now(),
  constraint ffcam_date_or_skip check ((skipped and done_on is null) or (not skipped and done_on is not null)),
  constraint ffcam_unique unique (ff_shipment_id, container_no, step_key)
);
create index if not exists ffcam_shipment_idx on public.ff_container_activity_marks (ff_shipment_id);
alter table public.ff_container_activity_marks enable row level security;
drop policy if exists "read ff container activity marks" on public.ff_container_activity_marks;
create policy "read ff container activity marks" on public.ff_container_activity_marks for select
  using (tenant_id = public.auth_tenant_id() and (select public.can_read_ff()));
drop policy if exists "write ff container activity marks" on public.ff_container_activity_marks;
create policy "write ff container activity marks" on public.ff_container_activity_marks for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('admin','ops','sales','documentation'));
drop trigger if exists ff_container_activity_marks_audit on public.ff_container_activity_marks;
create trigger ff_container_activity_marks_audit after insert or update or delete on public.ff_container_activity_marks
  for each row execute function public.audit_row_change();

-- when a container is removed from a booking, its marks go with it (the step is re-checked in the app)
create or replace function public.drop_marks_of_removed_container() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  delete from public.ff_container_activity_marks where ff_shipment_id = old.ff_shipment_id and container_no = old.container_no;
  return old;
end $$;
drop trigger if exists ff_containers_drop_marks on public.ff_containers;
create trigger ff_containers_drop_marks after delete on public.ff_containers for each row execute function public.drop_marks_of_removed_container();
