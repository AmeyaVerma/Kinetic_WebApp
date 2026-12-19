-- Undo 1740: A. drops the NVOCC link column (the links typed are lost; the enquiries stay Won) and puts back the 1560 trigger function;
-- B. puts back the portal read policy without the TDS_LETTER rule; C. takes the two 1740 edits back out of party_ledger.
begin;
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
  if new.status <> 'Won' then new.booking_id := null; end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    new.decided_at := case when new.status = 'Open' then null else now() end;
    if new.status = 'Open' then new.decided_by_name := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.enquiries_before_write() from public, anon, authenticated;
drop index if exists public.enquiries_nvocc_booking_idx;
alter table public.enquiries drop column if exists nvocc_booking_id;

drop policy if exists "portal reads its booking documents" on public.booking_documents;
create policy "portal reads its booking documents" on public.booking_documents for select using (public.portal_can_see_booking(booking_id));

do $m$
declare d text := pg_get_functiondef('public.party_ledger(uuid)'::regprocedure); n text;
begin
  if position('-- 1740' in d) = 0 then return; end if;
  n := replace(d, 'coalesce(f.ref, kb.booking_ref) as booking', 'f.ref as booking');
  n := replace(n, E'      left join public.bookings kb on kb.id = i.booking_id and kb.tenant_id = v_t -- 1740: Kinetic NVOCC booking number\n', '');
  n := replace(n, E'      left join public.bookings kb on kb.id = b.booking_id and kb.tenant_id = v_t -- 1740: Kinetic NVOCC booking number\n', '');
  if position('-- 1740' in n) > 0 or position('kb.' in n) > 0 then raise exception '1740 undo: party_ledger was changed since; take the 1740 lines out by hand.'; end if;
  execute n;
end $m$;
commit;
