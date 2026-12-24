/* Kinetic documents (Siddharth, 24 Dec). NOT APPLIED until he has seen the previews.
   1. "make it ask the Admin for approval for Original, surrender, seaway and express BLs as they need our signature": such a BL is issued only once an Admin has approved it as it stands. A change to
      anything that prints after the approval needs a new one. An Admin who issues it approves it by doing so. Draft and RFS BLs are not affected.
   2. "Block the DO on this tab until every invoice is paid, with an admin release and reason, the same as the DO desk": a Delivery Order cannot be generated from the booking before that either. */
create table if not exists public.kl_bl_signoffs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id) on delete cascade, bl_id uuid not null references public.bls(id) on delete cascade,
  stamp text not null, bl_type text not null, approved_by uuid, approved_by_name text, approved_at timestamptz not null default now(), approval_id uuid);
create index if not exists kl_bl_signoffs_bl on public.kl_bl_signoffs (bl_id, stamp);
alter table public.kl_bl_signoffs enable row level security;
revoke all on public.kl_bl_signoffs from public, anon, authenticated;

create or replace function public._kl_bl_needs_sign(p_type text) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(p_type, '') in ('Original', 'Surrender', 'Seaway', 'Express') $$;

/* a fingerprint of everything that prints on the BL: its type, its own edits, its boxes and the booking's fields */
create or replace function public._kl_bl_stamp(p_bl uuid, p_booking uuid, p_type text, p_fields jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select md5(concat_ws('|', p_type, coalesce(p_fields, '{}')::text,
    (select jsonb_build_object('a', b.shipper, 'b', b.consignee, 'c', b.notify_party, 'd', b.vessel_name, 'e', b.voyage_no, 'f', b.pol, 'g', b.pod, 'h', b.final_place_of_discharge, 'i', b.port_of_receipt, 'j', b.pre_carriage_by, 'k', b.freight_terms, 'l', b.freight_payable_at,
        'm', b.container_details, 'n', b.container_nos, 'o', b.container_type, 'p', b.container_qty, 'q', b.cargo_description, 'r', b.commodity, 's', b.packages, 't', b.package_type, 'u', b.gross_weight_kg, 'v', b.net_weight_kg, 'w', b.measurement_m3, 'x', b.pod_agent_id,
        'y', b.shipped_on_board, 'z', b.free_days_dest, 'aa', b.transhipment, 'ab', b.vessel_legs, 'ac', b.hs_code, 'ad', b.other_particulars, 'ae', b.consignee_to_order, 'af', b.notify_same_as_consignee)::text from public.bookings b where b.id = p_booking),
    (select string_agg(concat_ws(':', h.hs_code, h.cargo_description, h.packages, h.gross_weight_kg), ';' order by h.sort_order, h.id) from public.booking_hs_lines h where h.booking_id = p_booking),
    (select string_agg((to_jsonb(c) - 'id' - 'created_at' - 'created_by')::text, ';' order by c.id) from public.bl_containers c where c.bl_id = p_bl))) $$;
revoke all on function public._kl_bl_stamp(uuid, uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.tg_kl_bl_sign_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_stamp text; v_name text;
begin
  if not public._kl_bl_needs_sign(new.bl_type) or new.status not in ('Issued', 'Released') or not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('Issued', 'Released') and old.bl_type is not distinct from new.bl_type then return new; end if;
  v_stamp := public._kl_bl_stamp(new.id, new.booking_id, new.bl_type, new.current_fields);
  if exists (select 1 from public.kl_bl_signoffs s where s.bl_id = new.id and s.stamp = v_stamp) then return new; end if;
  if not public.is_admin() then
    raise exception 'This % BL carries our signature, so an Admin approves it before it is issued.%', new.bl_type,
      case when exists (select 1 from public.kl_bl_signoffs s where s.bl_id = new.id) then ' It was changed after the approval. Send it again.' else ' Send it for approval first.' end using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' then
    select name into v_name from public.profiles where id = auth.uid();
    insert into public.kl_bl_signoffs (tenant_id, bl_id, stamp, bl_type, approved_by, approved_by_name) values (new.tenant_id, new.id, v_stamp, new.bl_type, auth.uid(), v_name);
  end if;
  return new;
end $$;
revoke all on function public.tg_kl_bl_sign_guard() from public, anon, authenticated;
create or replace trigger zy_kl_bl_sign_guard before insert or update of status, bl_type on public.bls for each row execute function public.tg_kl_bl_sign_guard();

/* staff send a BL to the Admins; sending again after a change replaces what was waiting */
create or replace function public.kl_bl_send_for_approval(p_bl uuid, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_ref text; v_party text; v_me text; v_id uuid; v_stamp text; v_sum text;
begin
  if not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id();
  if not found or not public.kl_tenant(l.tenant_id) then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if not public._kl_bl_needs_sign(l.bl_type) then raise exception 'A % BL needs no approval.', l.bl_type; end if;
  if l.status <> 'Draft' then raise exception 'This BL is already %.', lower(l.status); end if;
  v_stamp := public._kl_bl_stamp(l.id, l.booking_id, l.bl_type, l.current_fields);
  if exists (select 1 from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = v_stamp) then raise exception 'This BL is already approved. Issue it.'; end if;
  select b.booking_ref, b.booking_party_name into v_ref, v_party from public.bookings b where b.id = l.booking_id; select name into v_me from public.profiles where id = auth.uid();
  v_sum := format('%s BL %s for our signature, %s%s%s', l.bl_type, coalesce(l.bl_number, 'without a number'), v_ref, coalesce(', ' || v_party, ''), case when nullif(trim(coalesce(p_note, '')), '') is not null then ': ' || trim(p_note) else '' end);
  select id into v_id from public.approvals where entity_type = 'bl_draft_to_real' and entity_id = l.id::text and status = 'Pending' and tenant_id = l.tenant_id for update;
  if found then
    if (select payload ->> 'stamp' from public.approvals where id = v_id) = v_stamp then raise exception 'This BL is already waiting for an Admin.'; end if;
    update public.approvals set payload = jsonb_build_object('stamp', v_stamp, 'bl_type', l.bl_type, 'bl_number', l.bl_number), summary = v_sum, requested_at = now(), requested_by = coalesce(v_me, 'Staff'), requested_by_user = auth.uid() where id = v_id;
    return v_id;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (l.tenant_id, 'bl_draft_to_real', l.id::text, l.booking_id, v_ref, v_sum, coalesce(v_me, 'Staff'), 'Pending', jsonb_build_object('stamp', v_stamp, 'bl_type', l.bl_type, 'bl_number', l.bl_number)) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_bl_send_for_approval(uuid, text) from public, anon; grant execute on function public.kl_bl_send_for_approval(uuid, text) to authenticated;

/* the decision, wherever it is taken (the booking or the Approvals page): Admins only, and only on the BL as it was sent */
create or replace function public.tg_kl_bl_sign_decided() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_stamp text; v_name text;
begin
  if new.entity_type <> 'bl_draft_to_real' or old.status <> 'Pending' or new.status <> 'Approved' or not public.kl_tenant(new.tenant_id) then return new; end if;
  if not public.is_admin() then raise exception 'Only an Admin approves a BL that carries our signature.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = new.entity_id::uuid and tenant_id = new.tenant_id; if not found then raise exception 'That BL does not exist any more.'; end if;
  v_stamp := public._kl_bl_stamp(l.id, l.booking_id, l.bl_type, l.current_fields);
  if v_stamp is distinct from new.payload ->> 'stamp' then raise exception 'This BL was changed after it was sent. It has to be sent for approval again.' using errcode = 'restrict_violation'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  insert into public.kl_bl_signoffs (tenant_id, bl_id, stamp, bl_type, approved_by, approved_by_name, approval_id) values (l.tenant_id, l.id, v_stamp, l.bl_type, auth.uid(), v_name, new.id);
  return new;
end $$;
revoke all on function public.tg_kl_bl_sign_decided() from public, anon, authenticated;
create or replace trigger kl_bl_sign_decided after update of status on public.approvals for each row execute function public.tg_kl_bl_sign_decided();

/* where each BL of a booking stands: none, waiting, approved, changed (after an approval or after it was sent), rejected */
create or replace function public.kl_bl_sign_states(p_booking uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.can_read_nvocc() then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('bl_id', l.id, 'approval_id', w.id, 'asked_by', w.requested_by, 'asked_at', w.requested_at,
      'by', coalesce(g.approved_by_name, r.decided_by), 'at', coalesce(g.approved_at, r.decided_at), 'reason', case when g.id is null and w.id is null then r.reject_reason end,
      'state', case when g.id is not null then 'approved' when w.id is not null and w.payload ->> 'stamp' = x.stamp then 'waiting' when w.id is not null then 'changed' when r.id is not null then 'rejected'
                    when exists (select 1 from public.kl_bl_signoffs o where o.bl_id = l.id) then 'changed' else 'none' end)), '[]')
    from public.bls l cross join lateral (select public._kl_bl_stamp(l.id, l.booking_id, l.bl_type, l.current_fields) stamp) x
    left join lateral (select * from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = x.stamp order by s.approved_at desc limit 1) g on true
    left join lateral (select * from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.tenant_id = l.tenant_id and a.status = 'Pending' limit 1) w on true
    left join lateral (select * from public.approvals a where a.entity_type = 'bl_draft_to_real' and a.entity_id = l.id::text and a.tenant_id = l.tenant_id and a.status = 'Rejected' and a.payload ->> 'stamp' = x.stamp order by a.decided_at desc limit 1) r on true
   where l.booking_id = p_booking and l.tenant_id = public.auth_tenant_id() and public._kl_bl_needs_sign(l.bl_type));
end $$;
revoke all on function public.kl_bl_sign_states(uuid) from public, anon; grant execute on function public.kl_bl_sign_states(uuid) to authenticated;

/* 2. the DO's payment rule in one place: the DO desk's own (kl_do_problem), without its paperwork checks */
create or replace function public.kl_do_payment_problem(p_booking uuid) returns text language plpgsql stable security definer set search_path to 'public' as $$
declare b record; v text; n int; v_refs text;
begin
  select x.id, x.tenant_id, x.module into b from public.bookings x where x.id = p_booking;
  if not found or b.tenant_id <> public.auth_tenant_id() then return 'Booking not found.'; end if;
  if not public.kl_tenant(b.tenant_id) or b.module <> 'nvocc' then return null; end if;
  v := public.kl_bl_release_problem(p_booking);
  if v is not null then return replace(replace(v, 'The Original or telex release BL goes out', 'The DO goes out'), 'the Original or telex release BL goes out', 'the DO goes out'); end if;
  if exists (select 1 from public.release_overrides o where o.booking_id = p_booking and o.tenant_id = b.tenant_id) then return null; end if;
  select count(*), string_agg(coalesce(i.erp_ref, i.invoice_no, 'proforma'), ', ') into n, v_refs from public.invoices i where i.booking_id = p_booking and i.tenant_id = b.tenant_id and i.type = 'AR' and i.made_in_erp and i.doc_kind in ('Proforma', 'Debit Note')
     and coalesce(i.status, '') not in ('Cancelled', 'Void', 'Paid') and i.paid_at is null and coalesce(i.zoho_status, '') <> 'Paid' and i.deleted_at is null and not coalesce(i.is_test, false);
  if n > 0 then return n || case when n = 1 then ' invoice is' else ' invoices are' end || ' not paid yet (' || v_refs || '). The DO goes out once every invoice on the booking is paid. Only an Admin can release it earlier, with a reason.'; end if;
  return null;
end $$;
revoke all on function public.kl_do_payment_problem(uuid) from public, anon; grant execute on function public.kl_do_payment_problem(uuid) to authenticated;

create or replace function public.tg_kl_do_doc_paid() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v text;
begin
  if new.doc_type <> 'do' then return new; end if;
  v := public.kl_do_payment_problem(new.booking_id);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.tg_kl_do_doc_paid() from public, anon, authenticated;
create or replace trigger ac_kl_do_doc_paid before insert on public.document_versions for each row execute function public.tg_kl_do_doc_paid();

/* the request type in the access list, as "Release before payment" is; without it even an Admin was refused. Admins hold every key; the trigger above keeps the approval itself to Admins. */
insert into public.access_catalogue (key, kind, page, label, sort, company, requires) values
  ('appr.type.bl_draft_to_real.view', 'view', 'Approvals', 'Approval type: BL for our signature: see', 4129, 'kinetic', null),
  ('appr.type.bl_draft_to_real.use', 'use', 'Approvals', 'Approval type: BL for our signature: do', 4130, 'kinetic', 'appr.type.bl_draft_to_real.view') on conflict (key) do nothing;

/* staff can also ask for a release when only the DO is held (a proforma or debit note unpaid): it used to answer "Nothing is holding the release" */
do $x$ declare d text := pg_get_functiondef('public.kl_request_release(uuid, text)'::regprocedure); a text := 'if public.kl_bl_release_problem(p_booking) is null then'; begin
  if position(a in d) = 0 then raise exception '3170: kl_request_release is not as expected'; end if;
  execute replace(d, a, 'if public.kl_bl_release_problem(p_booking) is null and public.kl_do_payment_problem(p_booking) is null then'); end $x$;
