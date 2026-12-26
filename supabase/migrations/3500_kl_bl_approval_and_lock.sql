-- A second run stops here and changes nothing; 3500_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3500 and signature = '(done)') then raise exception '3500 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* Kinetic BL maker (kbl), decision D4. Kinetic only: every trigger returns at once for any other company.
   1. An Admin approves every Original, Surrender, Seaway and Express BL (and the old RFS type, so it is not a way round) before it is issued.
      The approval belongs to the BL exactly as it stood: a change to anything that prints needs a new one. An Admin who issues it approves it by doing so.
   2. Only a Draft BL may go out without a shipped on board date; a date still to come is refused too.
   3. An issued BL stays locked, also once cancelled: its text, its type, its booking, its date of issue and its containers do not change and it is not deleted. Changes go through an amendment. The number itself is already kept by the BL register.
   Reuses the never-applied 3170, with the date rule, the lock and a fingerprint that leaves out what does not print (gate and pick-up dates, the container split). */
create table if not exists public.kl_bl_signoffs (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id) on delete cascade, bl_id uuid not null references public.bls(id) on delete cascade,
  stamp text not null, bl_type text not null, approved_by uuid, approved_by_name text, approved_at timestamptz not null default now(), approval_id uuid);
create index if not exists kl_bl_signoffs_bl on public.kl_bl_signoffs (bl_id, stamp);
alter table public.kl_bl_signoffs enable row level security;
revoke all on public.kl_bl_signoffs from public, anon, authenticated;

create or replace function public._kl_bl_needs_sign(p_type text) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(p_type, 'Draft') <> 'Draft' $$;
revoke all on function public._kl_bl_needs_sign(text) from public, anon;
grant execute on function public._kl_bl_needs_sign(text) to authenticated;

/* a fingerprint of everything that prints on the BL: its type, what was typed on it, and what it takes from the booking and the parties */
create or replace function public._kl_bl_stamp(p_booking uuid, p_type text, p_fields jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select md5(concat_ws('|', p_type, coalesce(p_fields -> 'bl_edits', '{}')::text,
    (select jsonb_build_object('a', b.shipper, 'b', b.consignee, 'c', b.notify_party, 'd', b.vessel_name, 'e', b.voyage_no, 'f', b.pol, 'g', b.pod, 'h', b.final_place_of_discharge, 'i', b.port_of_receipt, 'j', b.pre_carriage_by, 'k', b.freight_terms,
        'm', (select jsonb_agg(jsonb_build_array(c ->> 'containerNo', c ->> 'containerType', c ->> 'sealNo', c ->> 'grossWeight', c ->> 'netWeight', c ->> 'noOfPkgs') order by n)
                from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]' end) with ordinality x(c, n)),
        'n', b.container_nos, 'o', b.container_type, 'p', b.container_qty, 'q', b.cargo_description, 'r', b.commodity, 's', b.packages, 't', b.package_type, 'u', b.gross_weight_kg, 'v', b.net_weight_kg, 'w', b.measurement_m3, 'x', b.pod_agent_id,
        'y', b.shipped_on_board, 'z', b.free_days_dest, 'aa', b.transhipment, 'ab', b.vessel_legs, 'ae', b.consignee_to_order, 'af', b.notify_same_as_consignee,
        'ah', (select jsonb_build_array(a.name, (select jsonb_agg(jsonb_build_array(r.address_raw, r.city, r.country) order by r.id) from public.agent_branches r where r.agent_id = a.id)) from public.agents a where a.id = b.pod_agent_id),
        'ag', (select jsonb_agg(p.address_raw order by p.id) from public.parties p where p.tenant_id = b.tenant_id and (lower(p.legal_name) in (lower(trim(b.shipper)), lower(trim(b.consignee)), lower(trim(b.notify_party)))
                 or lower(p.display_name) in (lower(trim(b.shipper)), lower(trim(b.consignee)), lower(trim(b.notify_party))))))::text from public.bookings b where b.id = p_booking),
    (select string_agg(concat_ws(':', h.hs_code, h.cargo_description), ';' order by h.sort_order, h.id) from public.booking_hs_lines h where h.booking_id = p_booking))) $$;
revoke all on function public._kl_bl_stamp(uuid, text, jsonb) from public, anon, authenticated;

/* the shipped on board date that prints: the one typed on this BL, else the booking's */
create or replace function public._kl_bl_sob(p_booking uuid, p_fields jsonb) returns date language sql stable security definer set search_path to 'public' as $$
  select case when p_fields -> 'bl_edits' ? 'shippedOnBoard' then nullif(p_fields -> 'bl_edits' ->> 'shippedOnBoard', '')::date else (select b.shipped_on_board from public.bookings b where b.id = p_booking) end $$;
revoke all on function public._kl_bl_sob(uuid, jsonb) from public, anon, authenticated;
create or replace function public._kl_bl_sob_problem(p_booking uuid, p_fields jsonb) returns text language sql stable security definer set search_path to 'public' as $$
  select case when d is null then 'Fill the shipped on board date first. Only a Draft BL goes out without it.'
              when d > (now() at time zone 'Asia/Kolkata')::date then 'The shipped on board date (' || to_char(d, 'DD Mon YYYY') || ') is still to come. A BL is issued once the cargo is on board.' end
    from (select public._kl_bl_sob(p_booking, p_fields) d) x $$;
revoke all on function public._kl_bl_sob_problem(uuid, jsonb) from public, anon, authenticated;

create or replace function public.tg_kl_bl_sign_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare v_stamp text; v_name text; v text; v_ap uuid;
begin
  if not public._kl_bl_needs_sign(new.bl_type) or new.status not in ('Issued', 'Released') or not public.kl_tenant(new.tenant_id) then return new; end if;
  if tg_op = 'UPDATE' and old.status in ('Issued', 'Released') and old.bl_type is not distinct from new.bl_type then return new; end if;
  v := public._kl_bl_sob_problem(new.booking_id, new.current_fields);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  v_stamp := public._kl_bl_stamp(new.booking_id, new.bl_type, new.current_fields);
  if exists (select 1 from public.kl_bl_signoffs s where s.bl_id = new.id and s.stamp = v_stamp) then return new; end if;
  if not public.is_admin() then
    raise exception 'This % BL carries our signature, so an Admin approves it before it is issued.%', new.bl_type,
      case when exists (select 1 from public.kl_bl_signoffs s where s.bl_id = new.id) then ' It was changed after the approval. Send it again.' else ' Send it for approval first.' end using errcode = 'restrict_violation';
  end if;
  if tg_op = 'UPDATE' then
    select id into v_ap from public.approvals where entity_type = 'bl_draft_to_real' and entity_id = new.id::text and tenant_id = new.tenant_id and status = 'Pending';
    if v_ap is not null then -- it was waiting: the Admin's issue answers the request
      update public.approvals set status = 'Rejected', reject_reason = 'Not needed: an Admin issued the BL.' where id = v_ap and payload ->> 'stamp' is distinct from v_stamp;
      update public.approvals set status = 'Approved' where id = v_ap and payload ->> 'stamp' = v_stamp;
      if exists (select 1 from public.kl_bl_signoffs s where s.bl_id = new.id and s.stamp = v_stamp) then return new; end if;
    end if;
    select name into v_name from public.profiles where id = auth.uid();
    insert into public.kl_bl_signoffs (tenant_id, bl_id, stamp, bl_type, approved_by, approved_by_name) values (new.tenant_id, new.id, v_stamp, new.bl_type, auth.uid(), v_name);
  end if;
  return new;
end $$;
revoke all on function public.tg_kl_bl_sign_guard() from public, anon, authenticated;
create or replace trigger zy_kl_bl_sign_guard before insert or update of status, bl_type on public.bls for each row execute function public.tg_kl_bl_sign_guard();

/* staff send a BL to the Admins; sending again after a change replaces what was waiting */
create or replace function public.kl_bl_send_for_approval(p_bl uuid, p_note text default null) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_ref text; v_party text; v_me text; v_id uuid; v_stamp text; v_sum text; v text; v_pay jsonb;
begin
  if not public.can_write_documents() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = p_bl and tenant_id = public.auth_tenant_id() for update;
  if not found or not public.kl_tenant(l.tenant_id) then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if not public._kl_bl_needs_sign(l.bl_type) then raise exception 'A % BL needs no approval.', l.bl_type; end if;
  if l.status <> 'Draft' then raise exception 'This BL is already %.', lower(l.status); end if;
  v := public._kl_bl_sob_problem(l.booking_id, l.current_fields);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  v_stamp := public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields);
  if exists (select 1 from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = v_stamp) then raise exception 'This BL is already approved. Issue it.'; end if;
  select b.booking_ref, b.booking_party_name into v_ref, v_party from public.bookings b where b.id = l.booking_id; select name into v_me from public.profiles where id = auth.uid();
  v_sum := format('%s BL %s for our signature, %s%s%s', l.bl_type, coalesce(l.bl_number, 'without a number'), v_ref, coalesce(', ' || v_party, ''), case when nullif(trim(coalesce(p_note, '')), '') is not null then ': ' || trim(p_note) else '' end);
  v_pay := jsonb_build_object('stamp', v_stamp, 'bl_type', l.bl_type, 'bl_number', l.bl_number, 'bl_id', l.id);
  select id into v_id from public.approvals where entity_type = 'bl_draft_to_real' and entity_id = l.id::text and status = 'Pending' and tenant_id = l.tenant_id for update;
  if found then
    if (select payload ->> 'stamp' from public.approvals where id = v_id) = v_stamp then raise exception 'This BL is already waiting for an Admin.'; end if;
    update public.approvals set payload = v_pay, summary = v_sum, requested_at = now(), requested_by = coalesce(v_me, 'Staff'), requested_by_user = auth.uid() where id = v_id;
    return v_id;
  end if;
  insert into public.approvals (tenant_id, entity_type, entity_id, booking_id, entity_ref, summary, requested_by, status, payload)
  values (l.tenant_id, 'bl_draft_to_real', l.id::text, l.booking_id, v_ref, v_sum, coalesce(v_me, 'Staff'), 'Pending', v_pay) returning id into v_id;
  return v_id;
end $$;
revoke all on function public.kl_bl_send_for_approval(uuid, text) from public, anon; grant execute on function public.kl_bl_send_for_approval(uuid, text) to authenticated;

/* the decision, wherever it is taken (the BL or the Approvals page): Admins only, and only on the BL as it was sent */
create or replace function public.tg_kl_bl_sign_decided() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_stamp text; v_name text;
begin
  if new.entity_type <> 'bl_draft_to_real' or old.status <> 'Pending' or new.status <> 'Approved' or not public.kl_tenant(new.tenant_id) then return new; end if;
  if not public.is_admin() then raise exception 'Only an Admin approves a BL that carries our signature.' using errcode = 'insufficient_privilege'; end if;
  select * into l from public.bls where id = new.entity_id::uuid and tenant_id = new.tenant_id; if not found then raise exception 'That BL does not exist any more.'; end if;
  v_stamp := public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields);
  if v_stamp is distinct from new.payload ->> 'stamp' then raise exception 'This BL was changed after it was sent. It has to be sent for approval again.' using errcode = 'restrict_violation'; end if;
  select name into v_name from public.profiles where id = auth.uid();
  insert into public.kl_bl_signoffs (tenant_id, bl_id, stamp, bl_type, approved_by, approved_by_name, approval_id) values (l.tenant_id, l.id, v_stamp, l.bl_type, auth.uid(), v_name, new.id);
  return new;
end $$;
revoke all on function public.tg_kl_bl_sign_decided() from public, anon, authenticated;
create or replace trigger kl_bl_sign_decided after update of status on public.approvals for each row execute function public.tg_kl_bl_sign_decided();

/* an issued BL stays as it was issued */
create or replace function public.tg_kl_bl_lock() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.kl_tenant(old.tenant_id) then return case when tg_op = 'DELETE' then old else new end; end if;
  if old.status not in ('Issued', 'Released') and not (old.status = 'Cancelled' and old.issued_at is not null) then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if pg_trigger_depth() > 1 then return old; end if; -- the whole booking is being removed
    raise exception 'BL % is issued, so it is kept.', old.bl_number using errcode = 'restrict_violation';
  end if;
  if new.current_fields is distinct from old.current_fields or new.bl_type is distinct from old.bl_type or new.booking_id is distinct from old.booking_id
     or new.role is distinct from old.role or (old.issued_at is not null and new.issued_at is distinct from old.issued_at) then
    raise exception 'BL % is issued, so it no longer changes. Use an amendment.', old.bl_number using errcode = 'restrict_violation';
  end if;
  if new.status = 'Draft' then raise exception 'BL % was issued. It does not go back to a draft.', old.bl_number using errcode = 'restrict_violation'; end if;
  return new;
end $$;
revoke all on function public.tg_kl_bl_lock() from public, anon, authenticated;
create or replace trigger aa_kl_bl_lock before update or delete on public.bls for each row execute function public.tg_kl_bl_lock();

create or replace function public.tg_kl_bl_containers_lock() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare l record;
begin
  if pg_trigger_depth() > 1 then return case when tg_op = 'DELETE' then old else new end; end if;
  for l in select b.bl_number, b.tenant_id, b.status, b.issued_at from public.bls b where b.id in (case when tg_op <> 'INSERT' then old.bl_id end, case when tg_op <> 'DELETE' then new.bl_id end) loop
    if (l.status in ('Issued', 'Released') or (l.status = 'Cancelled' and l.issued_at is not null)) and public.kl_tenant(l.tenant_id) then
      raise exception 'BL % is issued, so its containers no longer change.', l.bl_number using errcode = 'restrict_violation';
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke all on function public.tg_kl_bl_containers_lock() from public, anon, authenticated;
create or replace trigger aa_kl_bl_containers_lock before insert or update or delete on public.bl_containers for each row execute function public.tg_kl_bl_containers_lock();

/* the request type in the access list, as "Release before payment" is. Admins hold every key; the trigger above keeps the approval itself to Admins. */
insert into public.access_catalogue (key, kind, page, label, sort, company, requires) values
  ('appr.type.bl_draft_to_real.view', 'view', 'Approvals', 'Approval type: BL for our signature: see', 4129, 'kinetic', null),
  ('appr.type.bl_draft_to_real.use', 'use', 'Approvals', 'Approval type: BL for our signature: do', 4130, 'kinetic', 'appr.type.bl_draft_to_real.view') on conflict (key) do update set retired = false;

insert into public._functions_before (migration, signature, body) values (3500, '(done)', 'select 1');
