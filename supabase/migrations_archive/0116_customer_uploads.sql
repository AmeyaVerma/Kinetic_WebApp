-- Customer uploads on a booking (spec v2): commercial invoice, packing list,
-- shipping instruction, KYC. "Each upload keeps its type, version and uploader,
-- and staff accept or reject it with a reason. These are separate from the
-- documents Kinetic releases to them."
--
-- The file goes in the private booking-documents bucket under
-- <booking id>/customer/. A portal account may ADD a file there for a booking
-- it can see, and nothing else: it cannot read, replace or delete any file in
-- the bucket. Staff already read the whole booking folder, so they see it.
-- Uploading again does not overwrite: it becomes the next version.

create table if not exists public.customer_uploads (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null default public.default_tenant_id() references public.tenants(id),
  booking_id    uuid not null references public.bookings(id) on delete cascade,
  uploader_user uuid not null,
  uploader_name text,
  doc_type      text not null check (doc_type in
                  ('commercial_invoice', 'packing_list', 'shipping_instruction', 'kyc', 'other')),
  version       integer not null default 1,
  file_path     text not null,
  file_name     text not null,
  status        text not null default 'Submitted' check (status in ('Submitted', 'Accepted', 'Rejected')),
  reject_reason text,
  decided_by    text,
  decided_at    timestamptz,
  created_at    timestamptz not null default now()
);

create index if not exists customer_uploads_booking_idx on public.customer_uploads (booking_id, doc_type, version);

alter table public.customer_uploads enable row level security;

drop policy if exists "portal adds uploads" on public.customer_uploads;
create policy "portal adds uploads" on public.customer_uploads for insert to authenticated
  with check (
    uploader_user = auth.uid() and status = 'Submitted'
    and public.portal_kind() is not null and public.portal_can_see_booking(booking_id)
    and file_path like booking_id::text || '/customer/%'
  );

drop policy if exists "portal reads own uploads" on public.customer_uploads;
create policy "portal reads own uploads" on public.customer_uploads for select to authenticated
  using (uploader_user = auth.uid());

drop policy if exists "staff read uploads" on public.customer_uploads;
create policy "staff read uploads" on public.customer_uploads for select to authenticated
  using (tenant_id = public.auth_tenant_id() and public.is_staff());

-- Version and uploader name are set by the database.
create or replace function public.customer_uploads_before_insert()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
begin
  new.uploader_name := coalesce((select name from public.profiles where id = new.uploader_user), 'User');
  select coalesce(max(version), 0) + 1 into new.version
    from public.customer_uploads where booking_id = new.booking_id and doc_type = new.doc_type;
  return new;
end
$fn$;
drop trigger if exists customer_uploads_before on public.customer_uploads;
create trigger customer_uploads_before
before insert on public.customer_uploads
for each row execute function public.customer_uploads_before_insert();

-- Add-only access to the bucket, for the booking's own customer folder.
drop policy if exists "portal adds customer files" on storage.objects;
create policy "portal adds customer files" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-documents'
    and (storage.foldername(name))[2] = 'customer'
    and public.portal_kind() is not null
    and exists (
      select 1 from public.bookings b
       where b.id::text = (storage.foldername(name))[1] and public.portal_can_see_booking(b.id)
    )
  );

-- Staff accept or reject.
create or replace function public.decide_customer_upload(p_id uuid, p_accept boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_me text;
begin
  if not public.can_write_nvocc() then
    raise exception 'You cannot decide an upload.' using errcode = 'insufficient_privilege';
  end if;
  if not p_accept and coalesce(trim(p_reason), '') = '' then
    raise exception 'A rejection needs a reason, which the customer sees.' using errcode = 'restrict_violation';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.customer_uploads
     set status = case when p_accept then 'Accepted' else 'Rejected' end,
         reject_reason = case when p_accept then null else trim(p_reason) end,
         decided_by = coalesce(v_me, 'staff'), decided_at = now()
   where id = p_id and tenant_id = public.auth_tenant_id() and status = 'Submitted';
  if not found then
    raise exception 'That upload is not waiting for a decision.' using errcode = 'restrict_violation';
  end if;
end
$fn$;

-- Tell staff when one arrives, and the customer when it is decided.
create or replace function public.notify_customer_upload()
returns trigger
language plpgsql security definer set search_path to 'public'
as $fn$
declare
  v_ref text;
begin
  select booking_ref into v_ref from public.bookings where id = new.booking_id;
  if tg_op = 'INSERT' then
    perform public.notify_decision_makers(
      new.tenant_id, 'staff.customer_upload', 'New document from a customer',
      new.uploader_name || ' uploaded ' || replace(new.doc_type, '_', ' ') || ' (v' || new.version || ') on ' || coalesce(v_ref, 'a booking') || '.',
      'customer_upload', new.id::text);
  elsif new.status is distinct from old.status then
    perform public.enqueue_notification(
      new.tenant_id, 'customer_upload.' || lower(new.status), new.uploader_user,
      'Your ' || replace(new.doc_type, '_', ' ') || ' for ' || coalesce(v_ref, 'your booking'),
      'Your ' || replace(new.doc_type, '_', ' ') || ' (v' || new.version || ') was ' || lower(new.status)
        || coalesce(': ' || new.reject_reason, '.'),
      'customer_upload', new.id::text);
  end if;
  return new;
end
$fn$;
drop trigger if exists customer_uploads_notify on public.customer_uploads;
create trigger customer_uploads_notify
after insert or update on public.customer_uploads
for each row execute function public.notify_customer_upload();
