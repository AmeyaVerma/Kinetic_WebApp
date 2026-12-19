-- 1740 (Kinetic, 19 Dec 2026): the Kinetic wiring of the RKS finance changes 2, 4 and 6. NOT APPLIED. Written by the Kinetic
-- finance worker; apply separately. Undo: 1740_undo.sql. Proof: 1740_proof.sql (paste this file at its marker; it rolls back).
-- Three parts, each Kinetic-only in effect (RKS keeps every row, value and permission it has today):
--
-- A. Change 6 "Enquiries" at Kinetic (owner: "Admin only", same page and tables as RKS). enquiries.booking_id (SQL 1560) points at
--    ff_shipments, so a Kinetic NVOCC booking (public.bookings) made by "Convert to NVOCC booking" cannot be linked back: the enquiry
--    is marked Won but shows no booking, and Convert stays offered. This adds a second, optional link for NVOCC bookings under the
--    same rules as booking_id: set only on Won, and only to a booking of the enquiry's own company. RKS never sets it. Table rights
--    and the Admin-only policy are unchanged. The screens work before this is applied (they mark the enquiry Won without the link
--    and say so); once applied they link it.
-- B. Change 2 "TDS letter" at Kinetic: the customer's TDS letter on an NVOCC booking is a booking_documents row of type TDS_LETTER
--    (the type _tds_letter_in reads). Portal logins (customer and agent) read booking_documents of their bookings, so an agent on the
--    booking would see the customer's TDS letter. The portal read policy leaves TDS_LETTER rows out (staff reading is unchanged).
--    The same rule as RKS, where the letter is an internal slot that no portal lists.
-- C. Change 4 "Party ledger" at Kinetic: party_ledger names the booking of each line from ff_shipments only, so NVOCC invoices and
--    NVOCC purchase bills showed no booking number. Two lines change: the NVOCC booking number is used when there is no freight job.
--    Applied as text replacements on the live function (so any later RKS edit elsewhere in it is kept); refused if the expected
--    lines are not found. RKS lines have no booking_id, so RKS ledgers read exactly as before.
begin;

alter table public.enquiries add column if not exists nvocc_booking_id uuid references public.bookings(id) on delete set null;
create index if not exists enquiries_nvocc_booking_idx on public.enquiries (nvocc_booking_id);

-- A. same function as 1560 (live text checked 19 Dec, identical), plus the two nvocc_booking_id lines marked 1740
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

-- B. portal logins never read a TDS letter row (live policy text checked 19 Dec: portal_can_see_booking(booking_id))
drop policy if exists "portal reads its booking documents" on public.booking_documents;
create policy "portal reads its booking documents" on public.booking_documents for select
  using (public.portal_can_see_booking(booking_id) and doc_type <> 'TDS_LETTER');

-- C. party_ledger: the NVOCC booking number on NVOCC lines (two edits on the live text)
do $m$
declare d text := pg_get_functiondef('public.party_ledger(uuid)'::regprocedure); n text;
begin
  if position('-- 1740' in d) > 0 then return; end if;
  n := replace(d,
    E'           f.ref as booking\n      from public.invoices i\n      left join public.ff_shipments f on f.id = i.ff_shipment_id\n',
    E'           coalesce(f.ref, kb.booking_ref) as booking\n      from public.invoices i\n      left join public.ff_shipments f on f.id = i.ff_shipment_id\n      left join public.bookings kb on kb.id = i.booking_id and kb.tenant_id = v_t -- 1740: Kinetic NVOCC booking number\n');
  if n = d then raise exception '1740 C: party_ledger invoice lines not found as expected; nothing changed.'; end if;
  d := n;
  n := replace(d,
    E'b.status, f.ref as booking, m.matched_by\n      from public.vendor_bills b\n      join public.vendor_bill_parties(v_t) m on m.bill_id = b.id and m.party_id = p_party\n      left join public.ff_shipments f on f.id = b.ff_shipment_id\n',
    E'b.status, coalesce(f.ref, kb.booking_ref) as booking, m.matched_by\n      from public.vendor_bills b\n      join public.vendor_bill_parties(v_t) m on m.bill_id = b.id and m.party_id = p_party\n      left join public.ff_shipments f on f.id = b.ff_shipment_id\n      left join public.bookings kb on kb.id = b.booking_id and kb.tenant_id = v_t -- 1740: Kinetic NVOCC booking number\n');
  if n = d then raise exception '1740 C: party_ledger vendor bill lines not found as expected; nothing changed.'; end if;
  execute n;
end $m$;

commit;
