-- 2460  Kinetic Line: BL release control and surrendered BL tracker (Siddharth, 21 Dec 2026).
-- His ask: no Original BL or telex release until the freight and local charges are paid, plus a tracker for surrendered BLs.
--
-- What was there: the release rule of main (0147) holds a BL only while an ERP Tax Invoice is UNPAID. A booking with no invoice at
-- all passed, so on Kinetic (62 NVOCC bookings, no customer invoice on any of them) every BL could go out unpaid. Signing an
-- Original or stamping a Surrender BL (the sign-document function) also asked only that rule, and did not need the BL issued.
--
-- 1. kl_bl_release_problem(booking): the Kinetic rule, null when the BL may go out.
--      * An Admin release with a reason (release_overrides, the existing "Ask Admin to release" flow, 1006) opens it.
--      * Any unpaid Tax Invoice on the booking holds it (names the invoices, no amounts).
--      * Every NVOCC booking (export, import and cross trade; Siddharth 21 Dec 8:51 PM: "Imports too") also needs a Tax Invoice
--        raised: no invoice = not paid. The import DO now follows the same rule (part 4, his call 21 Dec 9:11 PM).
--    Other companies (RKS, Fedrex): returns main's release_blocked_reason unchanged.
-- 2. Where it bites (Kinetic House BLs only):
--      * kl_guard_bl_paid (new trigger on bls): a non-Draft House BL cannot be Issued or Released, or switched to another type
--        while issued, until the rule is clear. Draft BLs are never held.
--      * kl_guard_bl_release, kl_release_problem, kl_request_release: now ask the Kinetic rule instead of main's.
--      * bl_sign_problem(booking, bl number): asked by the signing panel and the sign-document function. On Kinetic the BL must
--        be issued first, then the rule above. Elsewhere: main's rule, as before.
-- 3. Surrender tracker: kl_bl_surrenders (one row per surrendered House BL) with the steps
--        originals collected back (only for a BL issued as Original) -> surrender sent to the POD agent -> agent confirmed.
--    kl_set_surrender_step() writes a step (paid rule checked before a BL is marked surrendered or sent); kl_surrender_board()
--    lists every surrendered Kinetic House BL with its state. Read only through these; audit_row_change logs each change.
--
-- Kinetic only. No change for RKS or Fedrex. DRAFT, NOT RUN on Supabase. Undo: 2460_undo.sql. Check: 2460_proof.sql.

-- ---------------------------------------------------------------------------
-- 1. The rule
-- ---------------------------------------------------------------------------
create or replace function public.kl_bl_release_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record; n integer; v_refs text;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then
    return public.release_blocked_reason(p_booking, null);
  end if;
  if b.tenant_id is distinct from public.auth_tenant_id() then return 'Booking not found.'; end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then return null; end if;

  select count(*), string_agg(coalesce(u.erp_ref, u.zoho_invoice_number, 'invoice'), ', ') into n, v_refs
    from public.unpaid_release_invoices(p_booking, null) u;
  if n > 0 then
    return n || case when n = 1 then ' tax invoice is' else ' tax invoices are' end || ' not paid yet (' || v_refs || '). '
        || 'The Original or telex release BL goes out once paid. Only an Admin can release it earlier, with a reason.';
  end if;

  if not exists (
       select 1 from public.invoices i
        where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Tax Invoice'
          and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Draft') and i.deleted_at is null and not coalesce(i.is_test, false)) then
    return 'No tax invoice yet for the freight and local charges. Raise it and get it paid; the Original or telex release BL goes out after that. '
        || 'Only an Admin can release it earlier, with a reason.';
  end if;
  return null;
end $$;
revoke all on function public.kl_bl_release_problem(uuid) from public, anon;
grant execute on function public.kl_bl_release_problem(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2a. Issue / release / type change of a Kinetic House BL
-- ---------------------------------------------------------------------------
create or replace function public.kl_guard_bl_paid() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.role = 'House' and coalesce(new.bl_type, 'Draft') <> 'Draft' and new.status in ('Issued', 'Released')
     and (tg_op = 'INSERT' or old.status is distinct from new.status or old.bl_type is distinct from new.bl_type)
     and public.kl_tenant(new.tenant_id) then
    v := public.kl_bl_release_problem(new.booking_id);
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;
revoke all on function public.kl_guard_bl_paid() from public, anon, authenticated;
drop trigger if exists kl_guard_bl_paid on public.bls;
create trigger kl_guard_bl_paid before insert or update of status, bl_type on public.bls
  for each row execute function public.kl_guard_bl_paid();

create or replace function public.kl_guard_bl_release() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.status = 'Released' and old.status is distinct from 'Released' and new.role = 'House' and public.kl_tenant(new.tenant_id) then
    if old.status <> 'Issued' then raise exception 'Issue the BL before releasing it.' using errcode = 'restrict_violation'; end if;
    v := public.kl_bl_release_problem(new.booking_id);  -- 2460: the Kinetic rule (was release_blocked_reason)
    if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  end if;
  return new;
end $$;

create or replace function public.kl_release_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.can_read_nvocc() then return 'Booking not found.'; end if;
  return public.kl_bl_release_problem(p_booking);  -- 2460 (was release_blocked_reason)
end $$;

create or replace function public.kl_request_release(p_booking uuid, p_reason text) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare b record; v_id uuid; v_me text;
begin
  if not (public.is_admin() or public.can('kl.do_desk.use') or public.can_write_documents()) then
    raise exception 'You do not have access to ask for a release. Ask an Admin to tick DO desk.' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give the reason for releasing before payment.'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then
    raise exception 'Booking not found.';
  end if;
  -- 2460: asked of the Kinetic rule, so a booking with no tax invoice yet can be asked for too
  if public.kl_bl_release_problem(p_booking) is null then raise exception 'Nothing is holding the release of %.', b.booking_ref; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'A release request for % is already waiting for an Admin.', b.booking_ref;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'do_release', p_booking::text, p_booking, b.booking_ref,
          'Release BL and DO before payment on ' || b.booking_ref || ': ' || trim(p_reason), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('reason', trim(p_reason), 'what', 'BL and DO'))
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 2b. Signing an Original / stamping a Surrender BL
-- ---------------------------------------------------------------------------
create or replace function public.bl_sign_problem(p_booking uuid, p_bl_number text) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  -- not an NVOCC booking row (another company's job): main's rule, exactly as the signing function asked before 2460
  if not found then return public.release_blocked_reason(p_booking, null); end if;
  if not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then
    return public.release_blocked_reason(p_booking, null);  -- RKS, Fedrex, Kinetic freight jobs: as before
  end if;
  if b.tenant_id is distinct from public.auth_tenant_id() then return 'Booking not found.'; end if;
  if not exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House' and l.status in ('Issued', 'Released')
                   and l.bl_number = trim(coalesce(p_bl_number, ''))) then
    return 'Issue the BL before signing it or stamping it surrendered.';
  end if;
  return public.kl_bl_release_problem(p_booking);
end $$;
revoke all on function public.bl_sign_problem(uuid, text) from public, anon;
grant execute on function public.bl_sign_problem(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Surrender tracker
-- ---------------------------------------------------------------------------
create table if not exists public.kl_bl_surrenders (
  bl_id            uuid primary key references public.bls(id) on delete cascade,
  tenant_id        uuid not null,
  booking_id       uuid not null references public.bookings(id) on delete cascade,
  obl_returned_at  timestamptz,   -- an Original BL: all originals collected back from the shipper and surrendered
  obl_returned_by  text,
  sent_at          timestamptz,   -- surrender (telex release) sent to the POD agent
  sent_by          text,
  sent_note        text,
  confirmed_at     timestamptz,   -- the POD agent confirmed they hold the surrender and can deliver
  confirmed_by     text,
  confirmed_note   text,
  updated_at       timestamptz not null default now()
);
create index if not exists kl_bl_surrenders_booking on public.kl_bl_surrenders (booking_id);
alter table public.kl_bl_surrenders enable row level security;
drop policy if exists "kl bl surrenders read" on public.kl_bl_surrenders;
create policy "kl bl surrenders read" on public.kl_bl_surrenders for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.can_read_nvocc()));
grant select on public.kl_bl_surrenders to authenticated;
revoke insert, update, delete on public.kl_bl_surrenders from anon, authenticated;
drop trigger if exists kl_bl_surrenders_audit on public.kl_bl_surrenders;
create trigger kl_bl_surrenders_audit after insert or update or delete on public.kl_bl_surrenders
  for each row execute function public.audit_row_change();

create or replace function public.kl_set_surrender_step(p_bl uuid, p_step text, p_done boolean, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare l record; s record; v text; v_me text;
begin
  if not (public.is_admin() or public.can_write_documents() or public.can('kl.do_desk.use')) then
    raise exception 'You do not have access to the surrender tracker.' using errcode = '42501';
  end if;
  if p_step not in ('obl_returned', 'sent', 'confirmed') then raise exception 'Unknown step %.', p_step; end if;
  select x.id, x.tenant_id, x.booking_id, x.role, x.status, x.bl_type, x.bl_number into l from public.bls x where x.id = p_bl;
  if not found or l.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(l.tenant_id) or l.role <> 'House' then
    raise exception 'BL not found.';
  end if;
  if l.status not in ('Issued', 'Released') then raise exception 'Issue the BL first.'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  select * into s from public.kl_bl_surrenders where bl_id = p_bl;

  if p_done then
    if p_step = 'obl_returned' and l.bl_type <> 'Original' then raise exception 'Only a BL issued as Original has originals to collect back.'; end if;
    if p_step in ('obl_returned', 'sent') then
      -- surrendering, and telling the agent to deliver, is a release: the paid rule applies
      v := public.kl_bl_release_problem(l.booking_id);
      if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
    end if;
    if p_step = 'sent' and l.bl_type <> 'Surrender' and s.obl_returned_at is null then
      raise exception 'Collect the originals back first (3/3), or issue the BL as Surrender.';
    end if;
    if p_step = 'confirmed' and s.sent_at is null then raise exception 'Send the surrender to the POD agent first.'; end if;
    insert into public.kl_bl_surrenders (bl_id, tenant_id, booking_id) values (p_bl, l.tenant_id, l.booking_id) on conflict (bl_id) do nothing;
    update public.kl_bl_surrenders set
      obl_returned_at = case when p_step = 'obl_returned' then coalesce(obl_returned_at, now()) else obl_returned_at end,
      obl_returned_by = case when p_step = 'obl_returned' then coalesce(obl_returned_by, v_me) else obl_returned_by end,
      sent_at         = case when p_step = 'sent' then coalesce(sent_at, now()) else sent_at end,
      sent_by         = case when p_step = 'sent' then coalesce(sent_by, v_me) else sent_by end,
      sent_note       = case when p_step = 'sent' then coalesce(nullif(trim(p_note), ''), sent_note) else sent_note end,
      confirmed_at    = case when p_step = 'confirmed' then coalesce(confirmed_at, now()) else confirmed_at end,
      confirmed_by    = case when p_step = 'confirmed' then coalesce(confirmed_by, v_me) else confirmed_by end,
      confirmed_note  = case when p_step = 'confirmed' then coalesce(nullif(trim(p_note), ''), confirmed_note) else confirmed_note end,
      updated_at = now()
    where bl_id = p_bl;
  else
    -- Taking a step back also takes back the steps after it
    if s.bl_id is null then return; end if;
    update public.kl_bl_surrenders set
      obl_returned_at = case when p_step = 'obl_returned' then null else obl_returned_at end,
      obl_returned_by = case when p_step = 'obl_returned' then null else obl_returned_by end,
      sent_at  = case when p_step in ('obl_returned', 'sent') then null else sent_at end,
      sent_by  = case when p_step in ('obl_returned', 'sent') then null else sent_by end,
      sent_note = case when p_step in ('obl_returned', 'sent') then null else sent_note end,
      confirmed_at = null, confirmed_by = null, confirmed_note = null,
      updated_at = now()
    where bl_id = p_bl;
  end if;
end $$;
revoke all on function public.kl_set_surrender_step(uuid, text, boolean, text) from public, anon;
grant execute on function public.kl_set_surrender_step(uuid, text, boolean, text) to authenticated;

-- Every surrendered Kinetic House BL: issued as Surrender (telex release), or an Original whose originals came back.
-- Also every issued Original, so the tracker can offer "originals collected back"; state 'Original out' marks those.
create or replace function public.kl_surrender_board()
returns table (bl_id uuid, bl_number text, bl_type text, bl_status text, issued_at timestamptz, booking_id uuid, booking_ref text,
               direction text, customer text, pol text, pod text, vessel text, etd timestamptz, eta timestamptz, pod_agent text,
               surrendered_at timestamptz, how text, obl_returned_by text, sent_at timestamptz, sent_by text, sent_note text,
               confirmed_at timestamptz, confirmed_by text, confirmed_note text, do_no text, problem text, state text)
language plpgsql stable security definer set search_path to 'public' as $$
declare r record;
begin
  if not (public.kl_on() and public.can_read_nvocc()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  for r in
    select l.id, l.bl_number, l.bl_type, l.status, l.issued_at, l.booking_id, b.booking_ref, b.direction, b.booking_party_name, b.shipper,
           b.consignee, b.pol, b.pod, b.vessel_name, b.voyage_no, b.etd, b.eta, b.pod_agent_id, a.name as agent_name,
           s.obl_returned_at, s.obl_returned_by, s.sent_at, s.sent_by, s.sent_note, s.confirmed_at, s.confirmed_by, s.confirmed_note
      from public.bls l
      join public.bookings b on b.id = l.booking_id
      left join public.agents a on a.id = b.pod_agent_id
      left join public.kl_bl_surrenders s on s.bl_id = l.id
     where l.tenant_id = public.auth_tenant_id() and l.role = 'House' and l.status in ('Issued', 'Released')
       and l.bl_type in ('Surrender', 'Original') and b.module = 'nvocc'
       and coalesce(b.cancelled, false) = false and coalesce(b.voided, false) = false
  loop
    bl_id := r.id; bl_number := r.bl_number; bl_type := r.bl_type; bl_status := r.status; issued_at := r.issued_at;
    booking_id := r.booking_id; booking_ref := r.booking_ref; direction := r.direction;
    customer := case when r.direction = 'Import' then coalesce(nullif(trim(r.consignee), ''), r.booking_party_name)
                     else coalesce(nullif(trim(r.booking_party_name), ''), r.shipper) end;
    pol := r.pol; pod := r.pod; etd := r.etd; eta := r.eta;
    vessel := nullif(trim(coalesce(r.vessel_name, '') || ' ' || coalesce(r.voyage_no, '')), '');
    pod_agent := r.agent_name;
    surrendered_at := case when r.bl_type = 'Surrender' then r.issued_at else r.obl_returned_at end;
    how := case when r.bl_type = 'Surrender' then 'Telex release' else 'Originals collected back' end;
    obl_returned_by := r.obl_returned_by;
    sent_at := r.sent_at; sent_by := r.sent_by; sent_note := r.sent_note;
    confirmed_at := r.confirmed_at; confirmed_by := r.confirmed_by; confirmed_note := r.confirmed_note;
    select d.do_no into do_no from public.kl_delivery_orders d where d.booking_id = r.booking_id and d.voided_at is null limit 1;
    if not found then do_no := null; end if;
    problem := public.kl_bl_release_problem(r.booking_id);
    state := case
      when surrendered_at is null then 'Original out'
      when r.sent_at is null and problem is not null then 'Waits payment'
      when r.pod_agent_id is null and r.direction = 'Import' then case when do_no is not null then 'Done' else 'DO pending' end
      when r.sent_at is null then 'Send to agent'
      when r.confirmed_at is null then 'Waiting for agent'
      else 'Done' end;
    return next;
  end loop;
end $$;
revoke all on function public.kl_surrender_board() from public, anon;
grant execute on function public.kl_surrender_board() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Import DO waits for payment too (Siddharth 21 Dec, 9:11 PM call: "import DO should wait until all the invoices for that
--    booking are paid for ... unless an admin approves it"). Same rule as the BL above (a tax invoice raised, none unpaid, or an
--    Admin release with a reason), plus no unpaid draft (Proforma) made in the ERP. Admin can still cancel a DO (kl_void_do).
--    Was: release_blocked_reason only, so a DO could go out with no invoice raised. Everything else as live (1006).
-- ---------------------------------------------------------------------------
create or replace function public.kl_do_problem(p_booking uuid) returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare b record; c record; v text; n integer;
begin
  select x.id, x.tenant_id, x.module, x.direction, x.cancelled, x.voided into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return 'Booking not found.'; end if;
  if b.direction <> 'Import' then return 'A delivery order is for import bookings.'; end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then return 'The booking is cancelled.'; end if;
  v := public.kl_bl_release_problem(p_booking);  -- 2460 (was release_blocked_reason)
  if v is not null then return replace(v, 'The Original or telex release BL goes out', 'The DO goes out'); end if;
  if not exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then
    select count(*) into n from public.invoices i
     where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind = 'Proforma'
       and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid'
       and i.deleted_at is null and not coalesce(i.is_test, false);
    if n > 0 then
      return n || case when n = 1 then ' draft invoice is' else ' draft invoices are' end || ' not paid yet. The DO goes out once every invoice on the booking is paid. Only an Admin can release it earlier, with a reason.';
    end if;
  end if;
  select * into c from public.kl_do_checks where booking_id = p_booking;
  if not (c.hbl_surrendered_at is not null or exists (select 1 from public.bls l where l.booking_id = p_booking and l.role = 'House'
            and l.status <> 'Cancelled' and (l.status = 'Released' or l.bl_type in ('Seaway', 'Surrender', 'RFS')))) then
    return 'The HBL is not released, surrendered or seaway yet.';
  end if;
  if c.line_do_received_at is null then return 'The line''s DO has not been received yet.'; end if;
  return null;
end $$;
