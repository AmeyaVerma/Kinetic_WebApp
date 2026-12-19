-- 1740 (Kinetic, change 6 "Enquiries" for Kinetic, 19 Dec 2026; owner: "Admin only", same page and tables as RKS).
-- NOT APPLIED. Written by the Kinetic finance worker; apply separately.
--
-- enquiries.booking_id (SQL 1560) points at ff_shipments, so a Kinetic NVOCC booking (public.bookings) made by "Convert to NVOCC
-- booking" cannot be linked back: the enquiry is marked Won but shows no booking, and Convert stays offered. This adds a second,
-- optional link for NVOCC bookings and keeps it under the same rules as booking_id: set only on Won, and only to a booking of the
-- enquiry's own company. Nothing else changes; RKS never sets the new column. Table rights and the Admin-only policy are unchanged.
-- The screens work before this is applied (they mark the enquiry Won without the link and say so); once applied they link it.
-- Undo: 1740_undo.sql. Proof: 1740_proof.sql (read only).
begin;

alter table public.enquiries add column if not exists nvocc_booking_id uuid references public.bookings(id) on delete set null;
create index if not exists enquiries_nvocc_booking_idx on public.enquiries (nvocc_booking_id);

-- same function as 1560 (live text checked 19 Dec), plus the two nvocc_booking_id lines marked 1740
create or replace function public.enquiries_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('enquiry_no:' || new.tenant_id::text));
    select coalesce(max(nullif(substring(e.enquiry_no from '(\d+)$'), '')::int), 0) + 1 into v_n
      from public.enquiries e where e.tenant_id = new.tenant_id;
    new.enquiry_no := 'ENQ-' || lpad(v_n::text, 4, '0');
    new.created_at := now();
    new.created_by := auth.uid();
  else
    new.enquiry_no := old.enquiry_no;
    new.tenant_id := old.tenant_id;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.customer_name := btrim(new.customer_name);
  new.shipper_name := nullif(btrim(coalesce(new.shipper_name, '')), '');
  new.pol := nullif(btrim(coalesce(new.pol, '')), '');
  new.pod := nullif(btrim(coalesce(new.pod, '')), '');
  new.fpod := nullif(btrim(coalesce(new.fpod, '')), '');
  new.agent_name := nullif(btrim(coalesce(new.agent_name, '')), '');
  new.comments := nullif(btrim(coalesce(new.comments, '')), '');
  if new.status <> 'Lost' then
    new.loss_reason := null; new.wanted_rate := null; new.loss_note := null;
  else
    new.loss_note := nullif(btrim(coalesce(new.loss_note, '')), '');
    if new.loss_reason <> 'rate' then new.wanted_rate := null; end if;
  end if;
  if new.status <> 'Won' then new.booking_id := null; new.nvocc_booking_id := null; end if; -- 1740: the NVOCC link too
  -- 1740: an NVOCC booking can be linked only when it belongs to the enquiry's company
  if new.nvocc_booking_id is not null and not exists (select 1 from public.bookings b where b.id = new.nvocc_booking_id and b.tenant_id = new.tenant_id) then
    raise exception 'That NVOCC booking is not in this company.' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.decided_at := case when new.status = 'Open' then null else now() end;
    if new.status = 'Open' then new.decided_by_name := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.enquiries_before_write() from public, anon, authenticated;

commit;
