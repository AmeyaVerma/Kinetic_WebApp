-- 4074 (kr/146, siddharth, 30 and 31 Dec 2026). Kinetic NVOCC only.
-- "a HBL CAN BE EDITED, once finalised is pressed and confirmed by customer, it will need usd 250 amendment charges and admin approval" (A1, A2)
-- "SOB and BL date of issue will always be the same as pol ETD" (A5); a second BL for the same containers (A4, the BL part); a release marked by mistake (A19).
-- 1. kl_bl_corrections: a House BL that is issued, or whose draft the customer confirmed, is opened again only by a correction: a reason, an Admin's yes, USD 250.
--    An Original first needs all three originals back. The number stays; the copy that was out stays in the history and leaves the customer's portal.
--    The corrected BL goes to the customer again and is approved again, as any BL. The charge is owed until USD 250 per correction is on an invoice of the booking:
--    before that no House BL of the booking is issued or released and the booking does not close.
-- 2. An Admin cancels a House BL with a reason (the number is never used again), and takes back a release marked by mistake.
-- 3. The shipped on board date of a House BL is the ETD at the port of loading; a date typed on the BL no longer counts.
-- 4. A House BL is not issued while another live House BL of the booking has the same containers, unless they share them by weight.
-- BLs that are out already are not touched. After 4073. Undo: 4074_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $g$ begin
  if exists (select 1 from public._functions_before where migration = 4074) then raise exception '4074 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4073) then raise exception 'Run 4073 first. Nothing was changed.'; end if;
end $g$;
create function pg_temp.swap(s text, a text, b text) returns void language plpgsql as $f$
declare d text := pg_get_functiondef(s::regprocedure); begin
  if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception '4074: % has changed near: %. Nothing was changed.', s, left(a, 70); end if;
  insert into public._functions_before (migration, signature, body) values (4074, s, d) on conflict do nothing;
  execute replace(d, a, b);
end $f$;

create table public.kl_bl_corrections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id),
  bl_id uuid not null references public.bls(id) on delete cascade,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  kind text not null check (kind in ('correct', 'cancel', 'unrelease')),
  reason text not null check (length(btrim(reason)) >= 5),
  originals_back boolean not null default false,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  charge_usd numeric not null default 0,
  asked_by uuid, asked_by_name text, asked_at timestamptz not null default now(),
  decided_by_name text, decided_at timestamptz, reject_reason text,
  was jsonb -- the BL, its signature and its surrender as they were
);
create unique index kl_bl_corrections_one_open on public.kl_bl_corrections (bl_id) where status = 'Pending';
create index kl_bl_corrections_booking on public.kl_bl_corrections (booking_id);
create index kl_bl_corrections_tenant on public.kl_bl_corrections (tenant_id);
alter table public.kl_bl_corrections enable row level security;
revoke all on public.kl_bl_corrections from public, anon, authenticated; -- read and written by the functions below only
create trigger kl_bl_corrections_audit after insert or delete or update on public.kl_bl_corrections for each row execute function public.audit_row_change();

-- every container on it has its number, seal and weight. A draft confirmed before that is still being filled in, so it is not final yet
create function public._kl_bl_complete(p_bl uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  with l as (select x.booking_id, x.current_fields f, b.container_details d, b.container_nos n, b.seal_no from public.bls x join public.bookings b on b.id = x.booking_id where x.id = p_bl),
  typed as (select e.j from l, lateral jsonb_array_elements(l.f -> 'bl_edits' -> 'boxes') e(j) where jsonb_typeof(l.f -> 'bl_edits' -> 'boxes') = 'array'),
  own as (select e.j from l, lateral jsonb_array_elements(case when jsonb_typeof(l.d) = 'array' then l.d else '[]' end) e(j) where btrim(coalesce(e.j ->> 'containerNo', '')) <> ''),
  r as (select j ->> 'no' no, j ->> 'seal' seal, j ->> 'gross' gross from typed union all select j ->> 'containerNo', j ->> 'sealNo', j ->> 'grossWeight' from own where not exists (select 1 from l where jsonb_typeof(l.f -> 'bl_edits' -> 'boxes') = 'array'))
  select count(*) > 0 and bool_and(btrim(coalesce(no, '')) <> '' and btrim(coalesce(seal, '')) <> '' and coalesce(gross, '') ~ '[1-9]') from r $f$;

-- when the customer confirmed a draft: stays when they ask for something afterwards or the draft is taken back
alter table public.kl_portal_docs add column confirmed_at timestamptz;
update public.kl_portal_docs set confirmed_at = coalesce(decided_at, sent_at) where slot = 'HBL_DRAFT' and status = 'Approved' and withdrawn_at is null and public._kl_bl_complete(bl_id);
create function public.tg_kl_draft_confirmed() returns trigger language plpgsql set search_path = '' as $f$
begin
  if new.slot = 'HBL_DRAFT' and new.status = 'Approved' and (tg_op = 'INSERT' or old.status is distinct from 'Approved') then new.confirmed_at := case when public._kl_bl_complete(new.bl_id) then now() end; end if;
  return new;
end $f$;
create trigger kl_draft_confirmed before insert or update of status on public.kl_portal_docs for each row execute function public.tg_kl_draft_confirmed();

-- 1. is it final? Issued or released, or confirmed by the customer after the last correction
create function public._kl_bl_final(p_bl uuid) returns boolean language sql stable security definer set search_path = '' as $f$
  select l.status in ('Issued', 'Released') or l.status = 'Draft' and exists (select 1 from public.kl_portal_docs d where d.bl_id = l.id and d.slot = 'HBL_DRAFT'
           and d.confirmed_at > coalesce((select max(c.decided_at) from public.kl_bl_corrections c where c.bl_id = l.id and c.kind = 'correct' and c.status = 'Approved'), '-infinity'))
    from public.bls l where l.id = p_bl and l.role = 'House' and public.kl_tenant(l.tenant_id) $f$;
create function public._kl_bl_final_text() returns text language sql immutable set search_path = '' as $f$
  select 'The customer has confirmed this BL. For a change, press Correct this BL: it needs an Admin''s approval and the USD 250 amendment charge.' $f$;

create function public._is_bl_amend_line(p text) returns boolean language sql immutable set search_path = '' as $f$
  select coalesce(p, '') ~* 'amendment' and coalesce(p, '') !~* '\m(m\.?bl|master|shipping bill|sb|igm|be)\M' $f$;
create function public._kl_bl_fee_charged(p_booking uuid, p_not uuid default null) returns numeric language sql stable security definer set search_path = '' as $f$
  select coalesce(sum(l.qty * l.rate - coalesce(l.discount, 0)), 0) from public.invoices i join public.invoice_lines l on l.invoice_id = i.id
   where i.booking_id = p_booking and i.ff_shipment_id is null and i.id is distinct from p_not and i.type = 'AR' and i.deleted_at is null and i.cancelled_at is null and coalesce(i.status, '') not in ('Cancelled', 'Void')
     and coalesce(i.doc_kind, 'Proforma') in ('Proforma', 'Tax Invoice', 'Debit Note') and l.currency = 'USD' and public._is_bl_amend_line(l.particulars) $f$;
-- what is still on no invoice, in USD
create function public._kl_bl_fee_left(p_booking uuid, p_not uuid default null) returns numeric language sql stable security definer set search_path = '' as $f$
  select case when n > 0 then greatest(n - public._kl_bl_fee_charged(p_booking, p_not), 0) else 0 end
    from (select coalesce(sum(c.charge_usd), 0) n from public.kl_bl_corrections c where c.booking_id = p_booking and c.kind = 'correct' and c.status = 'Approved') x $f$;
create function public.kl_bl_fee_state(p_booking uuid, p_invoice uuid default null) returns jsonb language sql stable security definer set search_path = '' as $f$
  select jsonb_build_object('left', public._kl_bl_fee_left(b.id, p_invoice)) from public.bookings b
   where b.id = p_booking and b.tenant_id = public.auth_tenant_id() and public.kl_tenant(b.tenant_id) and not public._portal_fenced() $f$;

create function public._kl_bl_move_problem(l public.bls, p_originals boolean, p_what text) returns text language sql stable security definer set search_path = '' as $f$
  select case when exists (select 1 from public.kl_delivery_orders d where d.booking_id = l.booking_id and d.voided_at is null) then 'The DO is already out on this BL, so it cannot be ' || p_what || '. An Admin voids the DO first.'
              when l.status in ('Issued', 'Released') and l.bl_type = 'Original' and not coalesce(p_originals, false) then 'All 3 originals of ' || l.bl_number || ' have to be back first. Tick it when they are.'
              when exists (select 1 from public.bl_amendments a where a.bl_id = l.id and a.status in ('Pending', 'Approved')) then 'An amendment of this BL is not finished yet. Finish it under Amendments first.' end $f$;

-- opens the BL again as a draft, under the same number
create function public._kl_bl_open_again(p_id uuid) returns void language plpgsql security definer set search_path = '' as $f$
declare c public.kl_bl_corrections%rowtype; l public.bls%rowtype; v_me text; v text;
begin
  select * into c from public.kl_bl_corrections where id = p_id and status = 'Pending' for update;
  if not found then raise exception 'This correction is decided already.' using errcode = 'restrict_violation'; end if;
  select * into l from public.bls where id = c.bl_id for update;
  if l.status = 'Cancelled' then raise exception 'This BL is cancelled.' using errcode = 'restrict_violation'; end if;
  v := public._kl_bl_move_problem(l, c.originals_back, 'corrected');
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email) into v_me from public.profiles where id = auth.uid();
  update public.kl_bl_corrections set status = 'Approved', decided_by_name = v_me, decided_at = now(),
         was = jsonb_build_object('bl', to_jsonb(l), 'sign', (select jsonb_agg(to_jsonb(s)) from public.kl_bl_signoffs s where s.bl_id = l.id), 'surrender', (select to_jsonb(s) from public.kl_bl_surrenders s where s.bl_id = l.id)) where id = c.id;
  update public.kl_portal_docs set withdrawn_at = now(), withdrawn_by_name = v_me, status = case when status = 'Waiting' then 'Withdrawn' else status end where bl_id = l.id and slot in ('HBL', 'HBL_DRAFT') and withdrawn_at is null;
  if l.status <> 'Draft' then
    perform set_config('app.kl_bl_correct', l.id::text, true);
    update public.bls set status = 'Draft', lifecycle = 'Draft', issued_at = null where id = l.id;
    perform set_config('app.kl_bl_correct', '', true);
    delete from public.kl_bl_surrenders where bl_id = l.id;
    perform public._kl_bl_untick(l.booking_id, array['lc_hbl_issued', 'lc_hbl_released', 'lc_hbl_surrendered']);
  else perform public._kl_bl_mark(l.id, 'Draft'); end if;
  perform public._kl_bl_unapprove(l.id, 'The BL is being corrected.');
end $f$;
create function public._kl_bl_untick(p_booking uuid, p_keys text[]) returns void language sql security definer set search_path = '' as $f$
  update public.booking_milestones set completed_at = null, completed_by = null where booking_id = p_booking and key = any (p_keys) and completed_at is not null $f$;

create function public.kl_bl_correct_ask(p_bl uuid, p_reason text, p_originals boolean default false) returns text language plpgsql security definer set search_path = '' as $f$
declare l public.bls%rowtype; v_id uuid := gen_random_uuid(); v_me text; v_ref text; v text;
begin
  if not public.can_write_documents() or public._portal_fenced() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(l.tenant_id) or l.role <> 'House' then raise exception 'That House BL does not exist.' using errcode = 'no_data_found'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Type what has to be corrected.' using errcode = 'check_violation'; end if;
  if l.status = 'Cancelled' then raise exception 'This BL is cancelled.' using errcode = 'restrict_violation'; end if;
  if not public._kl_bl_final(l.id) then raise exception 'The customer has not confirmed this BL yet, so it can still be changed as it is.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.kl_bl_corrections c where c.bl_id = l.id and c.status = 'Pending') then raise exception 'A correction of this BL is already waiting for an Admin.' using errcode = 'restrict_violation'; end if;
  v := public._kl_bl_move_problem(l, p_originals, 'corrected');
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  select booking_ref into v_ref from public.bookings where id = l.booking_id;
  insert into public.kl_bl_corrections (id, tenant_id, bl_id, booking_id, kind, reason, originals_back, charge_usd, asked_by, asked_by_name)
  values (v_id, l.tenant_id, l.id, l.booking_id, 'correct', btrim(p_reason), coalesce(p_originals, false), 250, auth.uid(), v_me);
  if public.is_admin() then perform public._kl_bl_open_again(v_id); return 'open'; end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (l.tenant_id, 'amendment_request', v_id::text, l.booking_id, v_ref, 'Correct House BL ' || l.bl_number || ' on ' || v_ref || ': ' || btrim(p_reason), v_me, 'Pending',
          jsonb_build_object('blId', l.id, 'to_correct', btrim(p_reason), 'charge', 'USD 250 BL amendment charge') || case when l.bl_type = 'Original' and l.status <> 'Draft' then jsonb_build_object('originals', 'All 3 are back, ticked by ' || v_me) else '{}' end);
  return 'waiting';
end $f$;

create function public.tg_kl_bl_correction_decided() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if new.entity_type <> 'amendment_request' or old.status <> 'Pending' or new.status = old.status then return null; end if;
  if not exists (select 1 from public.kl_bl_corrections c where c.id = public.try_uuid(new.entity_id) and c.tenant_id = new.tenant_id and c.status = 'Pending') then return null; end if;
  if new.status = 'Approved' then
    if not public.is_admin() then raise exception 'Only an Admin approves a correction of a House BL.' using errcode = 'insufficient_privilege'; end if;
    perform public._kl_bl_open_again(new.entity_id::uuid);
  else update public.kl_bl_corrections set status = 'Rejected', decided_by_name = new.decided_by, decided_at = now(), reject_reason = new.reject_reason where id = new.entity_id::uuid; end if;
  return null;
end $f$;
create trigger kl_bl_correction_decided after update of status on public.approvals for each row execute function public.tg_kl_bl_correction_decided();

-- 2. cancelled, or a release taken back: an Admin, with a reason
create function public.kl_bl_undo(p_bl uuid, p_kind text, p_reason text, p_originals boolean default false) returns void language plpgsql security definer set search_path = '' as $f$
declare l public.bls%rowtype; v_me text; v text;
begin
  if not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin does this.' using errcode = 'insufficient_privilege'; end if;
  if p_kind is null or p_kind not in ('cancel', 'unrelease') then raise exception 'Nothing to do.' using errcode = 'check_violation'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(l.tenant_id) or l.role <> 'House' then raise exception 'That House BL does not exist.' using errcode = 'no_data_found'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 5 then raise exception 'Type the reason.' using errcode = 'check_violation'; end if;
  if l.status = 'Cancelled' then raise exception 'This BL is cancelled already.' using errcode = 'restrict_violation'; end if;
  if p_kind = 'unrelease' and l.status <> 'Released' then raise exception 'This BL is not marked as released.' using errcode = 'restrict_violation'; end if;
  if exists (select 1 from public.kl_bl_corrections c where c.bl_id = l.id and c.status = 'Pending') then raise exception 'A correction of this BL is waiting. Decide it in Approvals first.' using errcode = 'restrict_violation'; end if;
  v := public._kl_bl_move_problem(l, p_originals or p_kind = 'unrelease', case p_kind when 'cancel' then 'cancelled' else 'taken back' end);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email) into v_me from public.profiles where id = auth.uid();
  insert into public.kl_bl_corrections (tenant_id, bl_id, booking_id, kind, reason, originals_back, status, asked_by, asked_by_name, decided_by_name, decided_at, was)
  values (l.tenant_id, l.id, l.booking_id, p_kind, btrim(p_reason), coalesce(p_originals, false), 'Approved', auth.uid(), v_me, v_me, now(), jsonb_build_object('bl', to_jsonb(l)));
  if p_kind = 'cancel' then
    perform public._kl_bl_unapprove(l.id, 'The BL was cancelled.');
    update public.bls set status = 'Cancelled', cancelled_at = now(), cancel_reason = btrim(p_reason) where id = l.id;
    if not exists (select 1 from public.bls x where x.booking_id = l.booking_id and x.role = 'House' and x.status in ('Issued', 'Released')) then
      perform public._kl_bl_untick(l.booking_id, array['lc_hbl_issued', 'lc_hbl_released', 'lc_hbl_surrendered']); end if;
  else
    update public.bls set status = 'Issued', lifecycle = 'Issued' where id = l.id;
    perform public._kl_bl_untick(l.booking_id, array['lc_hbl_released']);
  end if;
end $f$;

-- what the BL maker shows
create function public.kl_bl_final_state(p_bl uuid) returns jsonb language sql stable security definer set search_path = '' as $f$
  select jsonb_build_object('final', public._kl_bl_final(l.id), 'left', public._kl_bl_fee_left(l.booking_id), 'open', l.status = 'Draft' and exists (select 1 from public.kl_bl_corrections c where c.bl_id = l.id and c.kind = 'correct' and c.status = 'Approved'),
           'list', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'reason', c.reason, 'status', c.status, 'by', c.asked_by_name, 'at', c.asked_at, 'decided_by', c.decided_by_name, 'decided_at', c.decided_at, 'reject_reason', c.reject_reason, 'usd', c.charge_usd) order by c.asked_at desc)
                               from public.kl_bl_corrections c where c.bl_id = l.id), '[]'))
    from public.bls l where l.id = p_bl and l.tenant_id = public.auth_tenant_id() and l.role = 'House' and public.kl_tenant(l.tenant_id) and (public.can_read_nvocc() or public.can_write_documents()) and not public._portal_fenced() $f$;

-- 4. the containers a House BL prints, and those another live one has too. Shared by weight (together no more than the container) is not twice
create function public._kl_bl_boxes(p_booking uuid, p_fields jsonb) returns table (no text, gross numeric) language sql stable security definer set search_path = '' as $f$
  with e as (select case when jsonb_typeof(p_fields -> 'bl_edits' -> 'boxes') = 'array' then p_fields -> 'bl_edits' -> 'boxes' end j), b as (select x.container_details d, x.container_nos n from public.bookings x where x.id = p_booking),
  d as (select jsonb_array_elements(case when jsonb_typeof(b.d) = 'array' then b.d else '[]' end) j from b),
  r as (select x.j ->> 'no' no, x.j ->> 'gross' g from e, lateral jsonb_array_elements(e.j) x(j) where e.j is not null
        union all select d.j ->> 'containerNo', d.j ->> 'grossWeight' from e, d where e.j is null
        union all select u, null from e, b, unnest(b.n) u where e.j is null and not exists (select 1 from d where btrim(coalesce(d.j ->> 'containerNo', '')) <> ''))
  select regexp_replace(upper(r.no), '[^A-Z0-9]', '', 'g'), nullif(substring(regexp_replace(coalesce(r.g, ''), '[^0-9.]', '', 'g') from '^\d*\.?\d+'), '')::numeric from r where regexp_replace(upper(coalesce(r.no, '')), '[^A-Z0-9]', '', 'g') <> '' $f$;
create function public._kl_bl_twice(p_bl uuid, p_booking uuid, p_fields jsonb) returns text language sql stable security definer set search_path = '' as $f$
  with mine as (select * from public._kl_bl_boxes(p_booking, p_fields)),
  other as (select l.bl_number, x.no, x.gross from public.bls l cross join lateral public._kl_bl_boxes(l.booking_id, l.current_fields) x where l.booking_id = p_booking and l.role = 'House' and l.status <> 'Cancelled' and l.id <> p_bl),
  whole as (select no, max(gross) g from public._kl_bl_boxes(p_booking, '{}') group by no),
  sums as (select a.no, sum(a.gross) s, bool_or(coalesce(a.gross, 0) <= 0) blank from (select no, gross from mine union all select no, gross from other) a group by a.no),
  hit as (select distinct o.bl_number, m.no from mine m join other o on o.no = m.no left join whole w on w.no = m.no join sums s on s.no = m.no where s.blank or w.g is null or w.g <= 0 or s.s > w.g * 1.005)
  select case when count(*) > 0 then string_agg(distinct no, ', ') || case when count(distinct no) = 1 then ' is' else ' are' end || ' also on ' || string_agg(distinct bl_number, ', ')
           || '. Under More, Container split, tick the containers of each BL and press Print only these on this BL, or have an Admin cancel the BL that is not used.' end from hit $f$;

revoke all on function public._kl_bl_complete(uuid), public._kl_bl_final(uuid), public._kl_bl_final_text(), public._is_bl_amend_line(text), public._kl_bl_fee_charged(uuid, uuid), public._kl_bl_fee_left(uuid, uuid), public.kl_bl_fee_state(uuid, uuid), public._kl_bl_move_problem(public.bls, boolean, text), public._kl_bl_open_again(uuid), public._kl_bl_untick(uuid, text[]),
  public.kl_bl_correct_ask(uuid, text, boolean), public.kl_bl_undo(uuid, text, text, boolean), public.kl_bl_final_state(uuid), public._kl_bl_boxes(uuid, jsonb), public._kl_bl_twice(uuid, uuid, jsonb), public.tg_kl_draft_confirmed(), public.tg_kl_bl_correction_decided() from public, anon, authenticated;
grant execute on function public.kl_bl_fee_state(uuid, uuid), public.kl_bl_correct_ask(uuid, text, boolean), public.kl_bl_undo(uuid, text, text, boolean), public.kl_bl_final_state(uuid) to authenticated;

-- the doors
select pg_temp.swap('public.tg_kl_bl_lock()', 'if old.status not in (''Issued'', ''Released'')', 'if tg_op = ''UPDATE'' and current_setting(''app.kl_bl_correct'', true) = old.id::text and new.status = ''Draft'' then return new; end if; -- 4074: an approved correction
  if tg_op = ''DELETE'' and pg_trigger_depth() <= 1 and old.status = ''Draft'' and public._kl_bl_final(old.id) then raise exception ''The customer has confirmed BL %, so it is kept. An Admin can cancel it with a reason.'', old.bl_number using errcode = ''restrict_violation''; end if;
  if old.status not in (''Issued'', ''Released'')');
select pg_temp.swap('public.tg_kl_bl_lock()', 'so it no longer changes. Use an amendment.', 'so it no longer changes. Use Correct this BL.');
select pg_temp.swap('public.kl_bl_save(uuid,jsonb,jsonb)', 'so it no longer changes. Use an amendment.', 'so it no longer changes. Use Correct this BL.');
select pg_temp.swap('public.kl_bl_save(uuid,jsonb,jsonb)', 'v := nullif(v, ''null''); b :=', 'v := nullif(v, ''null'');
    if k = ''shippedOnBoard'' and v is not null and l.role = ''House'' then raise exception ''The shipped on board date is the ETD at the port of loading. Change the ETD on the booking.'' using errcode = ''restrict_violation''; end if; -- 4074
    b :=');
select pg_temp.swap('public.kl_bl_save(uuid,jsonb,jsonb)', 'if e is distinct from coalesce(l.current_fields -> ''bl_edits'', ''{}'') then update', 'if public._kl_draft_text(l.booking_id, v_new) is distinct from public._kl_draft_text(l.booking_id, l.current_fields) and public._kl_bl_final(l.id) then raise exception ''%'', public._kl_bl_final_text() using errcode = ''restrict_violation''; end if; -- 4074
  if e is distinct from coalesce(l.current_fields -> ''bl_edits'', ''{}'') then update');
select pg_temp.swap('public.kl_portal_doc_send(uuid,uuid,text,uuid,text,text)', 'if p_slot = ''HBL'' and l.status not in', 'if p_slot = ''HBL_DRAFT'' and public._kl_bl_final(l.id) then raise exception ''%'', public._kl_bl_final_text() using errcode = ''restrict_violation''; end if; -- 4074
    if p_slot = ''HBL'' and l.status not in');
select pg_temp.swap('public.kl_bl_draft_mail_tick(uuid,boolean)', 'if d.status = ''Approved'' and d.text_stamp is not distinct from v_now then return; end if;', 'if d.status = ''Approved'' and d.text_stamp is not distinct from v_now then return; end if;
    if public._kl_bl_final(l.id) then raise exception ''%'', public._kl_bl_final_text() using errcode = ''restrict_violation''; end if; -- 4074');
select pg_temp.swap('public.kl_bl_draft_mail_tick(uuid,boolean)', 'update public.kl_portal_docs set status = ''Waiting'', decided_at = null,', 'if not public.is_admin() then raise exception ''Only an Admin takes the customer''''s confirmation off again.'' using errcode = ''insufficient_privilege''; end if; -- 4074
    update public.kl_portal_docs set status = ''Waiting'', confirmed_at = null, decided_at = null,');
select pg_temp.swap('public.tg_kl_portal_party_changed()', 'update public.kl_portal_docs set withdrawn_at = now(),', 'update public.kl_portal_docs set withdrawn_at = now(), confirmed_at = null,');
select pg_temp.swap('public._kl_bl_customer_text(uuid,uuid,jsonb)', 'The BL was changed after the customer approved it. Send a new draft.', 'The BL no longer says what the customer confirmed. Put the booking back as it was, or press Correct this BL.');
select pg_temp.swap('public.request_bl_amendment(uuid,text,uuid,text)', 'if v_bl.status not in (''Issued'', ''Released'') then', 'if v_bl.role = ''House'' and public.kl_tenant(v_bl.tenant_id) then raise exception ''A House BL is changed with Correct this BL: an Admin approves it and USD 250 is charged.'' using errcode = ''restrict_violation''; end if; -- 4074
  if v_bl.status not in (''Issued'', ''Released'') then');
-- a release taken back is not an issue: the checks of the issue are not asked again
select pg_temp.swap('public.kl_guard_bl_paid()', 'or old.status is distinct from new.status or', 'or (old.status is distinct from new.status and not (old.status = ''Released'' and new.status = ''Issued'')) or');
select pg_temp.swap('public.guard_bl_issue_gates()', 'old.status is distinct from ''Issued'')', 'old.status not in (''Issued'', ''Released''))');
select pg_temp.swap('public.kl_haz_gate_bl()', 'or old.status is distinct from new.status))', 'or old.status is distinct from new.status and old.status <> ''Released''))');
select pg_temp.swap('public.kl_guard_kyc_doc()', 'new.status = ''Issued'' and old.status is distinct from ''Issued'')', 'new.status = ''Issued'' and old.status not in (''Issued'', ''Released''))');
select pg_temp.swap('public.guard_bl_issue_allocation()', 'if new.status = ''Issued'' and old.status is distinct from ''Issued'' and new.role = ''House'' then', 'if new.status = ''Issued'' and old.status not in (''Issued'', ''Released'') and new.role = ''House'' then
    if public.kl_tenant(new.tenant_id) and public._kl_bl_twice(new.id, new.booking_id, new.current_fields) is not null then -- 4074
      raise exception ''%'', public._kl_bl_twice(new.id, new.booking_id, new.current_fields) using errcode = ''restrict_violation''; end if;');
-- the charge
select pg_temp.swap('public._kl_release_rows(uuid)', '    union all
    select 4, ''inv:'' || i.id,', '    union all -- 4074: USD 250 for every correction of a finalised House BL
    select 3, ''blfee'', ''money'', true, false, false, ''BL amendment charge'', ''The BL amendment charge of USD '' || trim_scale(z.usd) || '' is on no invoice yet.'', null, ''{}'' from b cross join lateral (select public._kl_bl_fee_left(b.id) usd) z where z.usd > 0
    union all
    select 4, ''inv:'' || i.id,');
select pg_temp.swap('public._kl_close_state(uuid)', 'if public._cert_owed(null, p_booking) then', 'if public._kl_bl_fee_left(p_booking) > 0 then blockers := blockers || ''the BL amendment charge is on no invoice''::text; end if; -- 4074
  if public._cert_owed(null, p_booking) then');
-- 3. shipped on board = ETD at the port of loading
insert into public._functions_before (migration, signature, body) values (4074, 'public._kl_bl_sob(uuid,jsonb)', pg_get_functiondef('public._kl_bl_sob(uuid,jsonb)'::regprocedure));
create or replace function public._kl_bl_sob(p_booking uuid, p_fields jsonb) returns date language sql stable security definer set search_path to 'public' as $f$ select (b.etd at time zone 'UTC')::date from public.bookings b where b.id = p_booking $f$;
select pg_temp.swap('public._kl_bl_sob_problem(uuid,jsonb)', 'Fill the shipped on board date first. Only a Draft BL goes out without it.', 'Fill the ETD at the port of loading on the booking first: it is the shipped on board date and the date of issue.');
select pg_temp.swap('public._kl_bl_sob_problem(uuid,jsonb)', 'The shipped on board date (', 'The ETD at the port of loading (');
select pg_temp.swap('public._kl_bl_stamp(uuid,text,jsonb)', '''y'', b.shipped_on_board,', '''y'', (b.etd at time zone ''UTC'')::date,');
-- once filled on a booking, the shipped on board date follows the ETD
create function public.tg_kl_sob_is_etd() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if new.module = 'nvocc' and new.shipped_on_board is not null and new.etd is not null and public.kl_tenant(new.tenant_id) then new.shipped_on_board := (new.etd at time zone 'UTC')::date; end if;
  return new;
end $f$;
revoke all on function public.tg_kl_sob_is_etd() from public, anon, authenticated;
create trigger ae_kl_sob_is_etd before insert or update of etd, shipped_on_board on public.bookings for each row execute function public.tg_kl_sob_is_etd();

insert into public._functions_before (migration, signature, body) values (4074, '(done)', 'select 1');
notify pgrst, 'reload schema';
