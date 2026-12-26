-- A second run stops here and changes nothing; 3521_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3521 and signature = '(done)') then raise exception '3521 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3521 (D1, D2, D3, F6, F24, F78, F122, F123, F145). One release rule for a Kinetic NVOCC booking, in _kl_release_rows, asked by every door: issuing or releasing a House BL, the surrender
-- steps, the DO desk, a DO made on the Documents tab, and the Lifecycle ticks "HBL released / issued / surrendered" and "DO released".
--  Money, for the House BL and for the DO. An Admin can pass it with a reason:
--   * who raises the ocean freight (D1): Export Prepaid and Import Collect here, Import Prepaid and Export Collect the agent;
--   * the freight invoice where it is raised here, and OUR local invoice on every booking, import and export, also where the agent collects the freight. Owner, 26 Dec: the House BL of an
--     import keeps waiting for the paid local invoice too, unless an Admin let it go earlier; on Export Collect a local invoice is always raised here, and one not made is shown as missing;
--   * every proforma, tax invoice and debit note made in the ERP on the booking is paid. The old imported invoices count as paid (D3), deleted ones do not count at all;
--   * a credit note that settles an invoice has an Admin's yes (F6);
--   * where the agent collects, his confirmation is marked: who, which day, a note, a file if there is one (kl_agent_collections).
--  Papers, for the DO. Nobody passes these; they are marked when the paper is here:
--   * the original House BL is back, or the House BL is surrendered, seaway or express (every House BL of the booking);
--   * the line's DO is received, or an Admin marked with a reason that this booking needs none.
--  An Admin's pass is for the BL or for the DO, and covers what was missing then: an invoice made later is asked for again. A pass from before 3521 covers everything, as it did.
-- RKS, Fedrex and Kinetic freight: nothing changes here (freight is 3522).

create table if not exists public.kl_agent_collections (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id) on delete cascade,
  booking_id uuid references public.bookings(id) on delete cascade, ff_shipment_id uuid references public.ff_shipments(id) on delete cascade,
  agent_name text, confirmed_on date not null, note text, file_path text, file_name text,
  created_by uuid, created_by_name text not null, created_at timestamptz not null default now(),
  undone_at timestamptz, undone_by uuid, undone_by_name text, undo_reason text,
  constraint kl_agent_collections_one check ((booking_id is null) <> (ff_shipment_id is null)));
comment on table public.kl_agent_collections is '3521: the agent told us he collected the freight and locals (Import Prepaid, Export Collect). One live row per booking; a row taken back stays';
create unique index if not exists kl_agent_collections_bk on public.kl_agent_collections (booking_id) where undone_at is null and booking_id is not null;
create unique index if not exists kl_agent_collections_ff on public.kl_agent_collections (ff_shipment_id) where undone_at is null and ff_shipment_id is not null;
create index if not exists kl_agent_collections_tenant on public.kl_agent_collections (tenant_id);
alter table public.kl_agent_collections enable row level security; -- no policy: read and written only through the functions below
revoke all on public.kl_agent_collections from public, anon, authenticated;
drop trigger if exists kl_agent_collections_audit on public.kl_agent_collections;
create trigger kl_agent_collections_audit after insert or update or delete on public.kl_agent_collections for each row execute function public.audit_row_change();
-- the paper checks and the delivery orders had no history
drop trigger if exists kl_do_checks_audit on public.kl_do_checks;
create trigger kl_do_checks_audit after insert or update or delete on public.kl_do_checks for each row execute function public.audit_row_change();
drop trigger if exists kl_delivery_orders_audit on public.kl_delivery_orders;
create trigger kl_delivery_orders_audit after insert or update or delete on public.kl_delivery_orders for each row execute function public.audit_row_change();

alter table public.kl_do_checks add column if not exists line_do_none_at timestamptz, add column if not exists line_do_none_by text, add column if not exists line_do_none_reason text;
alter table public.release_overrides add column if not exists what text, add column if not exists covers text[];
comment on column public.release_overrides.what is '3521: BL or DO; empty = both (older passes)';
comment on column public.release_overrides.covers is '3521: what was missing when an Admin passed it; empty = everything (older passes)';
do $p$ begin -- passes for one door that 3521_undo.sql set aside come back
  if to_regclass('public._release_overrides_3521') is not null then
    insert into public.release_overrides select k.* from public._release_overrides_3521 k where exists (select 1 from public.bookings b where b.id = k.booking_id) and not exists (select 1 from public.release_overrides o where o.id = k.id);
    drop table public._release_overrides_3521;
  end if;
end $p$;

-- who may mark the agent's confirmation: documents, the DO desk, whoever records payments, and Admins
create or replace function public._kl_may_agent_collect() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.kl_on() and (public.is_admin() or public.can_write_documents() or public.can('kl.do_desk.use') or public.can('acc.receipts.use')) $$;
revoke all on function public._kl_may_agent_collect() from public, anon;
grant execute on function public._kl_may_agent_collect() to authenticated; -- the storage rule below asks it

-- 'Prepaid' or 'Collect', from what is typed on the booking
create or replace function public._freight_terms(p text) returns text language sql immutable set search_path to 'public' as $$
  select case when p ~* 'collect' and p ~* 'prepaid' then null when p ~* 'collect' then 'Collect' when p ~* 'prepaid' then 'Prepaid' end $$;
revoke all on function public._freight_terms(text) from public, anon, authenticated;

-- which charges an invoice bills: 'freight', 'local', or both. Kinetic often bills them on one invoice.
-- A document fee, or an invoice made in the ERP with nothing but detention, demurrage, damage or repair on it, is not the local invoice: it has to be paid, but the local invoice is still asked
create or replace function public._kl_invoice_kinds(p_inv uuid) returns text[] language sql stable security definer set search_path to 'public' as $$
  select array(select distinct k from unnest(array[public._invoice_bill_type(p_inv),
    case when exists (select 1 from public.invoice_lines l where l.invoice_id = p_inv and l.particulars ~* '(ocean|sea) ?freight' and l.particulars !~* 'certificate') then 'freight' end,
    case when exists (select 1 from public.invoice_lines l where l.invoice_id = p_inv
      and l.particulars ~* '(terminal handling|\mTHC\M|delivery order|\mDO (fee|charge|issu)|\mB/?L\M|\mseal|local charge|documentation|administration)') then 'local' end]) k
     where k is not null and not (k = 'local' and exists (select 1 from public.invoices i where i.id = p_inv and i.made_in_erp and (i.document_request_id is not null
       or coalesce((select bool_and(l.particulars ~* '(detention|demurrage|damage|repair|document fee)') from public.invoice_lines l where l.invoice_id = p_inv), false))))) $$;
revoke all on function public._kl_invoice_kinds(uuid) from public, anon, authenticated;

-- everything a release asks of one booking. part: money (an Admin can pass it) or paper (nobody can). for_bl, for_do: which door asks it. ok = it is there; pass_bl, pass_do = an Admin let it go
create or replace function public._kl_release_rows(p_booking uuid)
 returns table (ord int, key text, part text, for_bl boolean, for_do boolean, ok boolean, pass_bl boolean, pass_do boolean, label text, detail text, ref text)
 language sql stable security definer set search_path to 'public' as $$
  with b as materialized (
    select x.id, x.tenant_id, x.direction, x.direction = 'Import' imp, public._freight_terms(x.freight_terms) terms, coalesce(x.is_test, false) tst,
           public._freight_terms(x.freight_terms) = case when x.direction = 'Import' then 'Prepaid' else 'Collect' end agent
      from public.bookings x where x.id = p_booking),
  inv as materialized (
    select i.id, i.doc_kind, i.made_in_erp, coalesce(i.erp_ref, i.invoice_no, 'an invoice') no, i.created_at, public._kl_invoice_kinds(i.id) kinds, not i.made_in_erp or coalesce(i.grand_total, i.total_inr, 0) > 0 worth, -- an invoice of 0 is not made yet
           coalesce(i.status, '') = 'Paid' or coalesce(i.zoho_status, '') = 'Paid' or i.paid_at is not null or public._invoice_balance(i.id) <= 0.005 paid
      from public.invoices i, b
     where i.booking_id = b.id and i.tenant_id = b.tenant_id and i.type = 'AR' and i.deleted_at is null and coalesce(i.is_test, false) = b.tst
       and coalesce(i.status, '') not in ('Cancelled', 'Void') and i.cancelled_at is null
       and (i.made_in_erp and i.doc_kind in ('Proforma', 'Tax Invoice', 'Debit Note') or not i.made_in_erp and i.doc_kind = 'Tax Invoice')),
  k as (select distinct unnest(kinds) kind from inv where doc_kind <> 'Debit Note' and worth),
  o as materialized (select o.what, o.covers from public.release_overrides o, b where o.booking_id = b.id and o.tenant_id = b.tenant_id),
  hbl as (select l.status in ('Issued', 'Released') and (l.bl_type in ('Surrender', 'Seaway', 'Express') or exists (select 1 from public.kl_bl_surrenders s where s.bl_id = l.id and s.obl_returned_at is not null)) fine
            from public.bls l, b where l.booking_id = b.id and l.role = 'House' and l.status <> 'Cancelled'),
  c as (select c.* from public.kl_do_checks c, b where c.booking_id = b.id),
  r as (
    select 1 ord, 'terms' key, 'money' part, true for_bl, true for_do, false ok, 'Prepaid or Collect' label, 'The booking does not say Prepaid or Collect.' detail, null::text ref, '{}'::text[] kinds from b where b.terms is null
    union all
    select 2, 'freight', 'money', true, true, exists (select 1 from k where kind = 'freight'), 'Freight invoice', case when exists (select 1 from k where kind = 'freight') then 'Made.' else 'The freight invoice is not made yet. It has to be made and paid.' end, null, '{}' from b where b.terms is not null and not b.agent
    union all
    select 3, 'local', 'money', true, true, exists (select 1 from k where kind = 'local'), 'Local invoice', case when exists (select 1 from k where kind = 'local') then 'Made.' else 'The local invoice is not made yet. It has to be made and paid.' end, null, '{}' from b
    union all
    select 4, 'inv:' || i.id, 'money', true, true, i.paid, i.doc_kind || ' ' || i.no, case when i.paid then 'Paid.' else 'Payment is pending on ' || i.no || '.' end, i.no,
           array(select z from unnest(i.kinds) z where not exists (select 1 from inv e where e.made_in_erp and e.worth and z = any (e.kinds) and (e.created_at, e.id) < (i.created_at, i.id))) from inv i where i.made_in_erp
    union all
    select 5, 'note:' || n.id, 'money', true, true, false, 'Credit note ' || coalesce(n.erp_ref, n.invoice_no, ''), 'An Admin has to say yes to credit note ' || coalesce(n.erp_ref, n.invoice_no, '') || ' first.', null, '{}'
      from inv i join public.invoices n on n.against_invoice_id = i.id where i.made_in_erp and i.doc_kind = 'Tax Invoice' and public._rks_note_open(n.id) and public._rks_credit_holds(i.id)
    union all
    select 6, 'agent', 'money', true, true, a.id is not null, 'Agent has collected', case when a.id is not null then concat_ws(' ', 'Confirmed for', to_char(a.confirmed_on, 'DD Mon YYYY'), 'by', a.created_by_name) || '.'
             else 'The agent collects this freight. The agent''s confirmation of collection is not marked yet.' end, null, '{}'
      from b left join public.kl_agent_collections a on a.booking_id = b.id and a.undone_at is null where b.agent
    union all
    select 7, 'hbl', 'paper', false, true, x.fine, 'Original House BL back', case when x.fine then 'Back, surrendered, seaway or express.' else 'The original House BL is not back, and it is not surrendered, seaway or express.' end, null, '{}'
      from b cross join lateral (select exists (select 1 from c where hbl_surrendered_at is not null)
        or exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_obl_received' and m.completed_at is not null) or coalesce((select bool_and(fine) from hbl), false) fine) x where b.imp
    union all
    select 8, 'line_do', 'paper', false, true, x.got or x.non, 'Line''s DO', case when x.got then 'Received.' when x.non then 'Not needed: ' || x.why || ' (' || x.who || ').' else 'The line''s DO has not been received yet.' end, null, '{}'
      from b cross join lateral (select exists (select 1 from c where line_do_received_at is not null) got, exists (select 1 from c where line_do_none_at is not null) non, (select line_do_none_reason from c) why, (select line_do_none_by from c) who) x where b.imp)
  select r.ord, r.key, r.part, r.for_bl, r.for_do, r.ok,
         not r.ok and r.part = 'money' and exists (select 1 from o where coalesce(o.what, 'BL') = 'BL' and (o.covers is null or r.key = any (o.covers) or r.kinds && o.covers)),
         not r.ok and r.part = 'money' and exists (select 1 from o where coalesce(o.what, 'DO') = 'DO' and (o.covers is null or r.key = any (o.covers) or r.kinds && o.covers)),
         r.label, r.detail, r.ref
    from r $$;
comment on function public._kl_release_rows(uuid) is '3521: the one release rule of a Kinetic NVOCC booking. A pass for "freight" or "local" (not made yet) also covers the first invoice of that kind made afterwards, no later one';
revoke all on function public._kl_release_rows(uuid) from public, anon, authenticated;

-- one sentence per thing missing, then who can pass it. null = it may go out. p_door: BL or DO
create or replace function public._kl_release_text(p_booking uuid, p_door text) returns text language sql stable security definer set search_path to 'public' as $$
  with m as materialized (select r.* from public._kl_release_rows(p_booking) r where not r.ok and case when p_door = 'DO' then r.for_do and not r.pass_do else r.for_bl and not r.pass_bl end)
  select case when count(*) = 0 then null else case when p_door = 'DO' then 'The DO' else 'The House BL' end || ' cannot go out yet. '
      || concat_ws(' ', string_agg(detail, ' ' order by ord, key) filter (where ref is null and part = 'money' and ord < 4),
           'Payment is pending on ' || string_agg(ref, ', ' order by ref) || '.',
           string_agg(detail, ' ' order by ord, key) filter (where ref is null and part = 'money' and ord > 4),
           case when count(*) filter (where part = 'money') > 0 then 'Ask Admin: only an Admin can pass ' || case when count(*) filter (where part = 'money') = 1 then 'this' else 'these' end || ', with a reason.' end,
           string_agg(detail, ' ' order by ord, key) filter (where part = 'paper'),
           case when count(*) filter (where part = 'paper') > 0 then 'A missing paper cannot be passed: mark it on the DO desk when it is here.' end) end from m $$;
revoke all on function public._kl_release_text(uuid, text) from public, anon, authenticated;

create or replace function public._kl_is_nvocc(p_booking uuid) returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.bookings b where b.id = p_booking and b.module = 'nvocc' and b.tenant_id = public.auth_tenant_id() and public.kl_tenant(b.tenant_id)) $$;
revoke all on function public._kl_is_nvocc(uuid) from public, anon, authenticated;

-- the House BL
create or replace function public.kl_bl_release_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or coalesce(b.module, '') <> 'nvocc' then return public.release_blocked_reason(p_booking, null); end if;
  if b.tenant_id is distinct from public.auth_tenant_id() or public._portal_fenced() then return 'Booking not found.'; end if; -- a portal login asks kl_customer_booking, never this
  return public._kl_release_text(p_booking, 'BL');
end $$;

-- the DO, for the DO desk
create or replace function public.kl_do_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.id, x.tenant_id, x.module, x.direction, x.cancelled, x.voided into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id is distinct from public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module is distinct from 'nvocc' or public._portal_fenced() then return 'Booking not found.'; end if;
  if b.direction is distinct from 'Import' then return 'A delivery order is for import bookings.'; end if;
  if coalesce(b.cancelled, false) or coalesce(b.voided, false) then return 'The booking is cancelled.'; end if;
  return public._kl_release_text(p_booking, 'DO');
end $$;

-- the DO made on the Documents tab: the same rule, papers too (it used to look at payment only)
create or replace function public.kl_do_payment_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare b record;
begin
  select x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() then return 'Booking not found.'; end if; -- <> on purpose, as before: a server job without a company is not refused at RKS and Fedrex
  if not public.kl_tenant(b.tenant_id) or b.module is distinct from 'nvocc' then return null; end if;
  return public.kl_do_problem(p_booking);
end $$;

-- what the customer reads on the portal: no invoice numbers of other parties, no word on our agent or the line
create or replace function public._kl_do_problem_portal(p_booking uuid) returns text language sql stable security definer set search_path to 'public' as $$
  with m as (select r.* from public._kl_release_rows(p_booking) r where not r.ok and r.for_do and not r.pass_do)
  select case when count(*) = 0 then null else concat_ws(' ', case when bool_or(key like 'inv:%') then 'Charges on this booking are still to be paid.' end, case when bool_or(key = 'hbl') then 'Hand in the original House BL, or have it surrendered.' end,
    case when bool_or(key not like 'inv:%' and key <> 'hbl') then 'Our own papers for this booking are still being completed.' end) end from m $$;
revoke all on function public._kl_do_problem_portal(uuid) from public, anon, authenticated;

-- the Lifecycle ticks ask the same rule. Issuing the DO or releasing the BL ticks its step, so the three places always agree
create or replace function public._kl_tick_by_itself(p_booking uuid, p_key text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) select b.tenant_id, b.id, p_key, now(), coalesce(v_me, 'By system') from public.bookings b where b.id = p_booking
    on conflict (booking_id, key) do update set completed_at = now(), completed_by = excluded.completed_by where booking_milestones.completed_at is null;
end $$;
revoke all on function public._kl_tick_by_itself(uuid, text) from public, anon, authenticated;

create or replace function public.tg_kl_release_ticks() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.completed_at is null or (tg_op = 'UPDATE' and old.completed_at is not null and old.key = new.key and old.booking_id = new.booking_id) or auth.uid() is null or not public._kl_is_nvocc(new.booking_id) then return new; end if;
  v := case when new.key = 'lc_do_released' then public.kl_do_problem(new.booking_id) else public.kl_bl_release_problem(new.booking_id) end;
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.tg_kl_release_ticks() from public, anon, authenticated;
drop trigger if exists a3_kl_release_ticks on public.booking_milestones;
create trigger a3_kl_release_ticks before insert or update of completed_at, key, booking_id on public.booking_milestones for each row
  when (new.key in ('lc_do_released', 'lc_hbl_released', 'lc_hbl_issued', 'lc_hbl_surrendered')) execute function public.tg_kl_release_ticks();

-- while a DO is out its step stays ticked (cancel the DO on the DO desk, which unticks it), and the "Original BL back" step it went out on is an Admin's to take away
create or replace function public.tg_kl_release_unticks() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if old.completed_at is not null and (tg_op = 'DELETE' or new.completed_at is null) and auth.uid() is not null and pg_trigger_depth() = 1 and public._kl_is_nvocc(old.booking_id)
     and exists (select 1 from public.kl_delivery_orders d where d.booking_id = old.booking_id and d.voided_at is null) then
    if old.key = 'lc_do_released' then raise exception 'The DO is out. To take this step back, an Admin cancels the DO on the DO desk.' using errcode = 'restrict_violation'; end if;
    if not public.is_admin() then raise exception 'The DO has already gone out on this step. Only an Admin can take it away now.' using errcode = 'insufficient_privilege'; end if;
  end if;
  return coalesce(new, old);
end $$;
revoke all on function public.tg_kl_release_unticks() from public, anon, authenticated;
drop trigger if exists a3_kl_release_unticks on public.booking_milestones;
create trigger a3_kl_release_unticks before update of completed_at or delete on public.booking_milestones for each row
  when (old.key in ('lc_do_released', 'lc_obl_received')) execute function public.tg_kl_release_unticks();

create or replace function public.tg_kl_bl_ticks_step() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_dir text;
begin
  if not public._kl_is_nvocc(new.booking_id) then return null; end if;
  select direction into v_dir from public.bookings where id = new.booking_id;
  -- a booking with several House BLs is released only when the last one is
  if exists (select 1 from public.bls l where l.booking_id = new.booking_id and l.role = 'House' and l.status not in ('Cancelled', 'Released') and (v_dir <> 'Import' or l.status <> 'Issued')) then return null; end if;
  if v_dir = 'Import' then perform public._kl_tick_by_itself(new.booking_id, 'lc_hbl_issued');
  elsif new.status = 'Released' then perform public._kl_tick_by_itself(new.booking_id, 'lc_hbl_released'); end if;
  return null;
end $$;
revoke all on function public.tg_kl_bl_ticks_step() from public, anon, authenticated;
drop trigger if exists zz_kl_bl_ticks_step on public.bls;
create trigger zz_kl_bl_ticks_step after insert or update of status on public.bls for each row
  when (new.role = 'House' and new.bl_type not in ('Draft', 'RFS') and new.status in ('Issued', 'Released')) execute function public.tg_kl_bl_ticks_step();

create or replace function public.tg_kl_do_ticks_step() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public._kl_is_nvocc(new.booking_id) then perform public._kl_tick_by_itself(new.booking_id, 'lc_do_released'); end if;
  return null;
end $$;
revoke all on function public.tg_kl_do_ticks_step() from public, anon, authenticated;
drop trigger if exists zz_kl_do_ticks_step on public.kl_delivery_orders;
create trigger zz_kl_do_ticks_step after insert on public.kl_delivery_orders for each row execute function public.tg_kl_do_ticks_step();
drop trigger if exists zz_kl_do_ticks_step on public.document_versions;
create trigger zz_kl_do_ticks_step after insert on public.document_versions for each row when (new.doc_type = 'do') execute function public.tg_kl_do_ticks_step();

-- the agent's confirmation, on an NVOCC booking or a freight one
create or replace function public.kl_agent_collected(p_booking uuid, p_ff uuid, p_on date, p_note text default null, p_path text default null, p_file text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_ref text; v_dir text; v_terms text; v_agent text; v_id uuid; v_me text; v_path text := nullif(trim(coalesce(p_path, '')), '');
begin
  if not public._kl_may_agent_collect() then raise exception 'You do not have access to mark this. Ask Documents, Accounts or an Admin.' using errcode = 'insufficient_privilege'; end if;
  if (p_booking is null) = (p_ff is null) then raise exception 'Give a booking.' using errcode = 'restrict_violation'; end if;
  if p_booking is not null then
    select b.booking_ref, b.direction, public._freight_terms(b.freight_terms), coalesce((select a.name from public.agents a where a.id = b.pod_agent_id and b.direction = 'Export'),
           (select a.name from public.agents a where a.id = public.try_uuid(case when b.direction = 'Import' then b.origin_agent_id else b.destination_agent_id end))) into v_ref, v_dir, v_terms, v_agent
      from public.bookings b where b.id = p_booking and b.tenant_id = v_t and b.module = 'nvocc';
  else
    select f.ref, f.booking_type, public._freight_terms(f.hbl_freight_terms), nullif(trim(coalesce(f.agent_name, case when f.booking_type = 'Import' then f.origin_agent_name else f.destination_agent_name end, '')), '') into v_ref, v_dir, v_terms, v_agent
      from public.ff_shipments f where f.id = p_ff and f.tenant_id = v_t and f.deleted_at is null;
  end if;
  if v_ref is null then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if v_terms is distinct from (case when v_dir = 'Import' then 'Prepaid' else 'Collect' end) then
    raise exception 'The agent does not collect on %: it is % %. Its freight is raised here.', v_ref, coalesce(v_dir, 'a booking'), coalesce(v_terms, 'without Prepaid or Collect') using errcode = 'restrict_violation'; end if;
  if p_on is null then raise exception 'Give the day the agent confirmed it.' using errcode = 'restrict_violation'; end if;
  if p_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'The day the agent confirmed it cannot be in the future.' using errcode = 'restrict_violation'; end if;
  if v_path is not null and not (split_part(v_path, '/', 2) = 'agent-collection' and case when p_booking is not null then split_part(v_path, '/', 1) = p_booking::text else split_part(v_path, '/', 1) = v_t::text and split_part(v_path, '/', 3) = p_ff::text end) then
    raise exception 'The file is not in this booking''s folder.' using errcode = 'restrict_violation'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_release:' || coalesce(p_booking, p_ff)::text, 0)); -- two people at once: the second reads that it is marked
  if exists (select 1 from public.kl_agent_collections a where a.undone_at is null and (a.booking_id = p_booking or a.ff_shipment_id = p_ff)) then raise exception 'This is already marked. Take it back first to change it.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_agent_collections (tenant_id, booking_id, ff_shipment_id, agent_name, confirmed_on, note, file_path, file_name, created_by, created_by_name)
  values (v_t, p_booking, p_ff, v_agent, p_on, nullif(left(trim(coalesce(p_note, '')), 500), ''), v_path, nullif(trim(coalesce(p_file, '')), ''), auth.uid(), coalesce(v_me, 'Staff')) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_agent_collected(uuid, uuid, date, text, text, text) from public, anon;
grant execute on function public.kl_agent_collected(uuid, uuid, date, text, text, text) to authenticated;

create or replace function public.kl_agent_collected_undo(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.kl_agent_collections%rowtype; v_me text; v_out boolean;
begin
  select * into a from public.kl_agent_collections where id = p_id and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_on() then raise exception 'That confirmation does not exist.' using errcode = 'no_data_found'; end if;
  if a.undone_at is not null then raise exception 'It is already taken back.' using errcode = 'restrict_violation'; end if;
  if not (public.is_admin() or (a.created_by = auth.uid() and public._kl_may_agent_collect())) then raise exception 'Only % or an Admin can take this back.', a.created_by_name using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Write why you take it back.' using errcode = 'restrict_violation'; end if;
  v_out := exists (select 1 from public.kl_delivery_orders d where d.booking_id = a.booking_id and d.voided_at is null) or exists (select 1 from public.bls l where l.booking_id = a.booking_id and l.role = 'House' and l.status in ('Issued', 'Released') and l.bl_type <> 'Draft')
        or (a.ff_shipment_id is not null and public._ff_tick_date(a.ff_shipment_id, 'imp_do_release_cha') is not null);
  if v_out and not public.is_admin() then raise exception 'The BL or DO has already gone out on this confirmation. Only an Admin can take it back now.' using errcode = 'insufficient_privilege'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.kl_agent_collections set undone_at = now(), undone_by = auth.uid(), undone_by_name = coalesce(v_me, 'Staff'), undo_reason = left(trim(p_reason), 500) where id = a.id;
end $$;
revoke all on function public.kl_agent_collected_undo(uuid, text) from public, anon;
grant execute on function public.kl_agent_collected_undo(uuid, text) to authenticated;

-- the confirmations of one booking, newest first, taken back ones too
create or replace function public.kl_agent_collection_list(p_booking uuid, p_ff uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'agent', a.agent_name, 'on', a.confirmed_on, 'note', a.note, 'path', a.file_path, 'file', a.file_name, 'by', a.created_by_name, 'at', a.created_at,
      'undone_at', a.undone_at, 'undone_by', a.undone_by_name, 'undo_reason', a.undo_reason, 'may_undo', a.undone_at is null and (public.is_admin() or a.created_by = auth.uid())) order by a.created_at desc), '[]'::jsonb)
    from public.kl_agent_collections a where a.tenant_id = public.auth_tenant_id() and public.is_staff() and (a.booking_id = p_booking and public.can_read_nvocc() or a.ff_shipment_id = p_ff and public.can_read_ff()) $$;
revoke all on function public.kl_agent_collection_list(uuid, uuid) from public, anon;
grant execute on function public.kl_agent_collection_list(uuid, uuid) to authenticated;

drop policy if exists "agent collection files insert" on storage.objects;
create policy "agent collection files insert" on storage.objects for insert to authenticated with check (
  (storage.foldername(name))[2] = 'agent-collection' and (select public._kl_may_agent_collect())
  and (bucket_id = 'booking-documents' and exists (select 1 from public.bookings b where b.id::text = (storage.foldername(objects.name))[1] and b.tenant_id = (select public.auth_tenant_id()))
    or bucket_id = 'ff-doc-files' and (storage.foldername(name))[1] = (select public.auth_tenant_id())::text));

-- an Admin's pass, for the BL, the DO, or both. It keeps what was missing at that moment
create or replace function public._kl_missing_money(p_booking uuid, p_door text) returns table (key text, detail text) language sql stable security definer set search_path to 'public' as $$
  select r.key, r.detail from public._kl_release_rows(p_booking) r where r.part = 'money' and not r.ok and case when p_door = 'DO' then r.for_do and not r.pass_do else r.for_bl and not r.pass_bl end order by r.ord, r.key $$;
revoke all on function public._kl_missing_money(uuid, text) from public, anon, authenticated;

create or replace function public.kl_release_pass(p_booking uuid, p_reason text, p_what text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_me text; v_door text; v_keys text[]; v_dir text; v_n int := 0;
begin
  if not public.is_admin() then raise exception 'Only an Admin can pass the release rule.' using errcode = 'insufficient_privilege'; end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Write the reason in 10 letters or more.' using errcode = 'restrict_violation'; end if;
  if not public._kl_is_nvocc(p_booking) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if coalesce(p_what, 'BL') not in ('BL', 'DO') then raise exception 'Choose the House BL or the DO.' using errcode = 'restrict_violation'; end if;
  select direction into v_dir from public.bookings where id = p_booking;
  select name into v_me from public.profiles where id = auth.uid();
  foreach v_door in array array['BL', 'DO'] loop
    if coalesce(p_what, v_door) <> v_door or (v_door = 'DO' and v_dir <> 'Import') then continue; end if;
    v_keys := array(select key from public._kl_missing_money(p_booking, v_door));
    if cardinality(v_keys) = 0 then continue; end if;
    insert into public.release_overrides (tenant_id, booking_id, reason, approved_by, what, covers) values (public.auth_tenant_id(), p_booking, trim(p_reason), coalesce(v_me, 'Admin'), v_door, v_keys);
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'There is nothing here an Admin has to pass. A missing paper cannot be passed.' using errcode = 'restrict_violation'; end if;
end $$;
revoke all on function public.kl_release_pass(uuid, text, text) from public, anon;
grant execute on function public.kl_release_pass(uuid, text, text) to authenticated;

drop function if exists public.kl_request_release(uuid, text);
create or replace function public.kl_request_release(p_booking uuid, p_reason text, p_what text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare b record; v_id uuid; v_me text; v_bl text[]; v_do text[]; v_name text;
begin
  if not (public.is_admin() or public.can('kl.do_desk.use') or public.can_write_documents()) then
    raise exception 'You do not have access to ask for a release. Ask an Admin to tick DO desk.' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Write the reason in 10 letters or more.' using errcode = 'restrict_violation'; end if;
  if coalesce(p_what, 'BL') not in ('BL', 'DO') then raise exception 'Choose the House BL or the DO.' using errcode = 'restrict_violation'; end if;
  select x.id, x.tenant_id, x.booking_ref, x.module, x.direction into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id is distinct from public.auth_tenant_id() or not public.kl_tenant(b.tenant_id) or b.module is distinct from 'nvocc' then raise exception 'Booking not found.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('kl_release:' || p_booking::text, 0));
  if coalesce(p_what, 'BL') = 'BL' then v_bl := array(select key from public._kl_missing_money(p_booking, 'BL')); end if;
  if coalesce(p_what, 'DO') = 'DO' and b.direction = 'Import' then v_do := array(select key from public._kl_missing_money(p_booking, 'DO')); end if;
  v_name := case when coalesce(cardinality(v_bl), 0) > 0 and coalesce(cardinality(v_do), 0) > 0 then 'BL and DO' when coalesce(cardinality(v_bl), 0) > 0 then 'BL' when coalesce(cardinality(v_do), 0) > 0 then 'DO' end;
  if v_name is null then raise exception 'There is nothing an Admin has to pass on %.', b.booking_ref using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = p_booking and a.status = 'Pending') then
    raise exception 'A release request for % is already waiting for an Admin.', b.booking_ref;
  end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (b.tenant_id, 'do_release', p_booking::text, p_booking, b.booking_ref,
          'Release ' || v_name || ' before payment on ' || b.booking_ref || ': ' || trim(p_reason) || ' Missing now: '
            || (select string_agg(distinct m.detail, ' ') from (select * from public._kl_missing_money(p_booking, 'BL') where v_bl is not null union select * from public._kl_missing_money(p_booking, 'DO') where v_do is not null) m), coalesce(v_me, 'Staff'), 'Pending',
          jsonb_build_object('reason', trim(p_reason), 'what', v_name, 'covers_bl', to_jsonb(v_bl), 'covers_do', to_jsonb(v_do)))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_request_release(uuid, text, text) from public, anon;
grant execute on function public.kl_request_release(uuid, text, text) to authenticated, service_role;

create or replace function public.kl_apply_release_approval() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_door text; v_by text := coalesce(new.decided_by, 'Admin'); v_why text := coalesce(new.payload ->> 'reason', new.summary);
begin
  if new.entity_type = 'do_release' and new.booking_id is not null and new.status = 'Approved' and old.status is distinct from 'Approved' and public.kl_tenant(new.tenant_id) then
    if auth.uid() is not null and not public.is_admin() then raise exception 'Only an Admin can pass the release rule.' using errcode = 'insufficient_privilege'; end if; -- 3521
    if not (new.payload ? 'covers_bl' or new.payload ? 'covers_do') then -- asked before 3521
      insert into public.release_overrides (tenant_id, booking_id, reason, approved_by) values (new.tenant_id, new.booking_id, v_why, v_by);
    else
      foreach v_door in array array['BL', 'DO'] loop
        if jsonb_typeof(new.payload -> ('covers_' || lower(v_door))) = 'array' and jsonb_array_length(new.payload -> ('covers_' || lower(v_door))) > 0 then
          insert into public.release_overrides (tenant_id, booking_id, reason, approved_by, what, covers)
          values (new.tenant_id, new.booking_id, v_why, v_by, v_door, array(select jsonb_array_elements_text(new.payload -> ('covers_' || lower(v_door)))));
        end if;
      end loop;
    end if;
  end if;
  return new;
end $$;

-- what a release request asks, and what it covers, is written by kl_request_release only: nobody changes it after an Admin has read it. Not security definer on purpose, as guard_invoice_paid
create or replace function public.tg_kl_release_ask_fixed() returns trigger language plpgsql set search_path to 'public' as $$
begin
  if current_user in ('authenticated', 'anon') and public.kl_tenant(new.tenant_id) and (tg_op = 'INSERT' or (new.payload, new.summary, new.booking_id, new.entity_type) is distinct from (old.payload, old.summary, old.booking_id, old.entity_type)) then
    raise exception 'A release is asked on the release card of the booking. What was asked cannot be changed.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
revoke all on function public.tg_kl_release_ask_fixed() from public, anon, authenticated;
drop trigger if exists ab_kl_release_ask_fixed on public.approvals;
create trigger ab_kl_release_ask_fixed before insert or update of payload, summary, booking_id, entity_type on public.approvals for each row when (new.entity_type = 'do_release') execute function public.tg_kl_release_ask_fixed();

-- this booking needs no DO from the line (its own slot or box). An Admin says so, with a reason
create or replace function public.kl_line_do_not_needed(p_booking uuid, p_on boolean, p_reason text default null) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_me text;
begin
  if not public.is_admin() then raise exception 'Only an Admin can say that the line''s DO is not needed.' using errcode = 'insufficient_privilege'; end if;
  if not public._kl_is_nvocc(p_booking) then raise exception 'Booking not found.' using errcode = 'no_data_found'; end if;
  if p_on and length(trim(coalesce(p_reason, ''))) < 10 then raise exception 'Write the reason in 10 letters or more.' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  insert into public.kl_do_checks (booking_id, tenant_id, updated_by) values (p_booking, public.auth_tenant_id(), v_me) on conflict (booking_id) do nothing;
  update public.kl_do_checks set line_do_none_at = case when p_on then now() end, line_do_none_by = case when p_on then coalesce(v_me, 'Admin') end, line_do_none_reason = case when p_on then left(trim(p_reason), 300) end, updated_by = v_me, updated_at = now() where booking_id = p_booking;
end $$;
revoke all on function public.kl_line_do_not_needed(uuid, boolean, text) from public, anon;
grant execute on function public.kl_line_do_not_needed(uuid, boolean, text) to authenticated;

-- everything the Release card shows. No amounts
create or replace function public.kl_release_state(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare b public.bookings%rowtype; v_terms text; v_adm boolean := public.is_admin(); v_ask boolean;
begin
  if not public._kl_is_nvocc(p_booking) or not public.can_read_nvocc() or public._portal_fenced() then return null; end if;
  select * into b from public.bookings where id = p_booking; v_terms := public._freight_terms(b.freight_terms);
  v_ask := v_adm or public.can('kl.do_desk.use') or public.can_write_documents();
  return jsonb_build_object('direction', b.direction, 'terms', v_terms, 'agent_collects', coalesce(v_terms = case when b.direction = 'Import' then 'Prepaid' else 'Collect' end, false),
    'rows', (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'part', r.part, 'bl', r.for_bl, 'do', r.for_do and b.direction = 'Import', 'ok', r.ok, 'pass_bl', r.pass_bl, 'pass_do', r.pass_do, 'label', r.label, 'detail', r.detail) order by r.ord, r.key), '[]') from public._kl_release_rows(p_booking) r),
    'bl_problem', public._kl_release_text(p_booking, 'BL'), 'do_problem', case when b.direction = 'Import' then public.kl_do_problem(p_booking) end,
    'confirmations', public.kl_agent_collection_list(p_booking, null),
    'passes', (select coalesce(jsonb_agg(jsonb_build_object('what', coalesce(o.what, 'BL and DO'), 'reason', o.reason, 'by', o.approved_by, 'at', o.approved_at) order by o.approved_at desc), '[]') from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id),
    'do_out', exists (select 1 from public.kl_delivery_orders d where d.booking_id = b.id and d.voided_at is null), 'may_confirm', public._kl_may_agent_collect(), 'may_ask', v_ask, 'may_pass', v_adm);
end $$;
revoke all on function public.kl_release_state(uuid) from public, anon;
grant execute on function public.kl_release_state(uuid) to authenticated;
do $x$
declare e text[]; d text;
begin
  foreach e slice 1 in array array[
    array['public.release_blocked_reason(uuid,uuid)', $a$  if exists (select 1 from public.release_overrides o where o.tenant_id$a$, $b$  if p_booking is not null and p_ff is null and public._kl_is_nvocc(p_booking) then -- 3521: the unpaid tax invoices no Admin has passed
    return (select 'Payment is pending on ' || string_agg(coalesce(u.erp_ref, u.zoho_invoice_number, 'an invoice'), ', ' order by u.erp_ref) || '. Ask Admin: only an Admin can pass this, with a reason.' from public.unpaid_release_invoices(p_booking, null) u
             where not exists (select 1 from public._kl_release_rows(p_booking) r where r.key = 'inv:' || u.id and (r.pass_bl or r.pass_do)));
  end if;
  if exists (select 1 from public.release_overrides o where o.tenant_id$b$],
    array['public.override_release(uuid,uuid,text)', $a$  if (p_booking is null) = (p_ff is null) then$a$, $b$  if p_booking is not null and public._kl_is_nvocc(p_booking) then perform public.kl_release_pass(p_booking, p_reason); return; end if; -- 3521
  if (p_booking is null) = (p_ff is null) then$b$],
    array['public.kl_issue_do(uuid,text,date,text,uuid)', $a$exists (select 1 from public.release_overrides o where o.booking_id = p_booking));$a$, $b$exists (select 1 from public._kl_release_rows(p_booking) x where x.for_do and not x.ok and x.pass_do)); -- 3521$b$],
    array['public.kl_void_do(uuid,text)', $a$do_valid_upto = null where id = r.booking_id and do_number = r.do_no;$a$, $b$do_valid_upto = null where id = r.booking_id and do_number = r.do_no;
  update public.booking_milestones set completed_at = null, completed_by = null where booking_id = r.booking_id and key = 'lc_do_released'; -- 3521: the step it ticked$b$],
    array['public.kl_set_do_check(uuid,text,boolean)', $a$  select name into v_me from public.profiles where id = auth.uid();
$a$, $b$  if not p_done and p_check <> 'ooc' and not public.is_admin() and exists (select 1 from public.kl_delivery_orders d where d.booking_id = p_booking and d.voided_at is null) then -- 3521
    raise exception 'The DO has already gone out on this mark. Only an Admin can take it away now.' using errcode = 'insufficient_privilege';
  end if;
  select name into v_me from public.profiles where id = auth.uid();
$b$],
    array['public.document_release_blocked_reason(uuid)', $a$where o.booking_id = v_req.booking_id);$a$, $b$where o.booking_id = v_req.booking_id)
    and (not public._kl_is_nvocc(v_req.booking_id) or exists (select 1 from public.invoices i join public._kl_release_rows(v_req.booking_id) r on r.key = 'inv:' || i.id where i.document_request_id = v_req.id and (r.pass_bl or r.pass_do))); -- 3521: a pass covers what it names$b$],
    array['public.kl_customer_booking(uuid)', $a$then public.kl_do_problem(b.id) end$a$, $b$then public._kl_do_problem_portal(b.id) end$b$]
  ] loop
    d := pg_get_functiondef(e[1]::regprocedure);
    if length(d) - length(replace(d, e[2], '')) <> length(e[2]) then raise exception '3521: % is not as expected near: %', e[1], left(e[2], 60); end if;
    execute replace(d, e[2], e[3]);
  end loop;
end $x$;

-- the DO desk: the same rows, and what is missing in words
drop function if exists public.kl_do_board();
CREATE OR REPLACE FUNCTION public.kl_do_board()
 RETURNS TABLE(booking_id uuid, booking_ref text, hbl_no text, consignee text, vessel text, eta timestamp with time zone, arrived_at date, invoice_state text, unpaid_total numeric, unpaid_currency text, free_till date, over_days integer, do_id uuid, do_no text, do_issued_at timestamp with time zone, do_valid_till date, deliver_to text, hbl_ok boolean, line_do_received boolean, ooc boolean, override_release boolean, release_pending boolean, problem text, state text, missing jsonb, agent_collects boolean, line_do_none text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_amounts boolean := public.kl_sees_amounts(); r record; k record; v_unpaid int; v_tax int; v_pf int; v_rows jsonb;
begin
  if not (public.kl_on() and public.can_read_nvocc() and (public.is_admin() or public.can('kl.do_desk.use'))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select b.id, b.booking_ref, b.hbl_no, b.consignee, b.vessel_name, b.voyage_no, b.eta from public.bookings b
     where b.tenant_id = public.auth_tenant_id() and b.module = 'nvocc' and b.direction = 'Import'
       and coalesce(b.cancelled, false) = false and coalesce(b.voided, false) = false
  loop
    booking_id := r.id; booking_ref := r.booking_ref; consignee := r.consignee; eta := r.eta;
    vessel := nullif(trim(coalesce(r.vessel_name, '') || ' ' || coalesce(r.voyage_no, '')), '');
    hbl_no := coalesce((select l.bl_number from public.bls l where l.booking_id = r.id and l.role = 'House' and l.status <> 'Cancelled' order by l.created_at desc limit 1), r.hbl_no);
    select public.kl_local_date(min(e.event_at)) into arrived_at from public.container_events e
     where e.booking_id = r.id and e.event = 'discharge' and e.cancelled_at is null;
    -- 3521: from the one release rule, so the desk, the Documents tab and the Lifecycle say the same
    select coalesce(jsonb_agg(jsonb_build_object('key', x.key, 'part', x.part, 'ok', x.ok, 'passed', x.pass_do, 'label', x.label, 'detail', x.detail) order by x.ord, x.key), '[]') into v_rows from public._kl_release_rows(r.id) x where x.for_do;
    missing := v_rows; agent_collects := exists (select 1 from jsonb_array_elements(v_rows) x where x ->> 'key' = 'agent');
    select count(*) into v_unpaid from public.unpaid_release_invoices(r.id, null);
    select count(*) filter (where i.doc_kind = 'Tax Invoice'), count(*) filter (where i.doc_kind = 'Proforma' and i.made_in_erp and public._invoice_balance(i.id) > 0.005) into v_tax, v_pf
      from public.invoices i where i.booking_id = r.id and i.type = 'AR' and coalesce(i.status, '') <> 'Cancelled' and i.deleted_at is null;
    invoice_state := case when v_unpaid > 0 then 'Unpaid' when v_pf > 0 then 'Proforma' when v_tax > 0 or exists (select 1 from jsonb_array_elements(v_rows) x where x ->> 'key' like 'inv:%') then 'Paid' else 'No invoice' end;
    if v_amounts and v_unpaid > 0 then
      select sum(u.total), min(u.currency) into unpaid_total, unpaid_currency from public.unpaid_release_invoices(r.id, null) u;
    else unpaid_total := null; unpaid_currency := null; end if;
    free_till := null; over_days := 0;
    for k in select * from public.kl_box_clock(r.id) loop
      if k.first_charge_date is not null then free_till := least(coalesce(free_till, k.first_charge_date - 1), k.first_charge_date - 1); end if;
      over_days := greatest(over_days, coalesce(k.chargeable_days, 0));
    end loop;
    select d.id, d.do_no, d.issued_at, d.valid_till, d.deliver_to into do_id, do_no, do_issued_at, do_valid_till, deliver_to
      from public.kl_delivery_orders d where d.booking_id = r.id and d.voided_at is null;
    if not found then do_id := null; do_no := null; do_issued_at := null; do_valid_till := null; deliver_to := null; end if;
    hbl_ok := exists (select 1 from jsonb_array_elements(v_rows) x where x ->> 'key' = 'hbl' and (x ->> 'ok')::boolean);
    line_do_none := (select c.line_do_none_reason from public.kl_do_checks c where c.booking_id = r.id and c.line_do_none_at is not null);
    line_do_received := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.line_do_received_at is not null);
    ooc := exists (select 1 from public.kl_do_checks c where c.booking_id = r.id and c.ooc_at is not null);
    override_release := exists (select 1 from public.release_overrides o where o.booking_id = r.id and coalesce(o.what, 'DO') = 'DO');
    release_pending := exists (select 1 from public.approvals a where a.entity_type = 'do_release' and a.booking_id = r.id and a.status = 'Pending');
    problem := public.kl_do_problem(r.id);
    state := case when do_id is not null then 'Issued'
                  when arrived_at is null and (r.eta is null or r.eta > now()) then 'Arriving'
                  when problem is null then 'Ready to issue'
                  when exists (select 1 from jsonb_array_elements(v_rows) x where x ->> 'part' = 'money' and not (x ->> 'ok')::boolean and not (x ->> 'passed')::boolean) then 'Waiting payment'
                  else 'Waiting documents' end;
    return next;
  end loop;
end $function$;
revoke all on function public.kl_do_board() from public, anon;
grant execute on function public.kl_do_board() to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3521, '(done)', 'select 1');
