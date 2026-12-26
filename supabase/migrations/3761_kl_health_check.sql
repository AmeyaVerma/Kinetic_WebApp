-- A second run stops here and changes nothing; 3761_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3761 and signature = '(done)') then raise exception '3761 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3761 (health check, 26 Dec): Kinetic, and one point of the office expenses.
--  1. The agent SOA counted only the containers already allocated, and without any it took the whole quantity as the first type. Until every box of the booking is allocated it now counts the
--     boxes as booked, type by type.
--  2. The step "Agent SOA for the month" showed as done when one of two agents was settled. It is done when none is open, and the text names the agent whose account is open.
--  3. A booking asked for in the portal lost "hazardous" and the HS code when it was approved, and the approver saw neither. The booking is made hazardous, and the request shows everything.
--     Without a weight, which the form leaves open, it could not be approved at all; the weight is then 0, to be filled in on the booking.
--  4. An agent's booking request had no customer, so it could never be approved. The shipper he typed is looked up in Parties; when it is not there, the message says what to add.
--  5. The terminal or CFS typed when a DO is issued prints on the DO.
--  6. When the statement is finalised, what the agent sent about it (confirmed, disputed) no longer waits in Approvals.
--  7. Booking papers may be Word files and up to 15 MB, as the page says.
--  8. Office expenses: "Comes back every month" ticked on a saved bill made a second monthly expense of the same name.
-- several changes of one function at once: old, new, old, new, ... Each old text must stand there exactly once.
create or replace function pg_temp.swaps(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); b text := d; n int; i int := 1;
begin
  while i < cardinality(p) loop
    n := (length(d) - length(replace(d, p[i], ''))) / length(p[i]);
    if n <> 1 then raise exception '%: % does not read as expected (part %, found % times). Nothing was changed.', p_mig, p_fn, (i + 1) / 2, n; end if;
    d := replace(d, p[i], p[i + 1]); i := i + 2;
  end loop;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, b) on conflict do nothing;
  execute d;
end $s$;

insert into public._functions_before (migration, signature, body) select 3761, 'public._kl_soa_boxes(uuid)', pg_get_functiondef('public._kl_soa_boxes(uuid)'::regprocedure) on conflict do nothing;
create or replace function public._kl_soa_boxes(p_booking uuid, out n20 int, out n40 int) returns record language plpgsql stable security definer set search_path to 'public' as $$
declare q int; t text; b20 int; b40 int;
begin
  select count(*) filter (where left(x.z, 2) = '20')::int, count(*) filter (where left(x.z, 2) <> '20')::int into n20, n40 from public.booking_containers bc
    join public.bookings b on b.id = bc.booking_id cross join lateral (select coalesce(nullif(bc.size_group, ''), nullif(trim(b.container_type), '')) z) x
   where bc.booking_id = p_booking and coalesce(bc.release_reason, '') not in ('swapped', 'unallocated', 'removed_from_booking');
  -- 3761: as booked: the rows with a type, and what the quantity has more than the rows in the booking's own type
  select coalesce(b.container_qty, 0), ltrim(coalesce(nullif(trim(b.container_type), ''), b.size_of_container, '')), d.a, d.b into q, t, b20, b40 from public.bookings b
    cross join lateral (select count(*) filter (where z like '20%')::int a, count(*) filter (where z not like '20%')::int b from (select ltrim(coalesce(e ->> 'containerType', '')) z
       from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]'::jsonb end) e) y where z <> '') d where b.id = p_booking;
  q := greatest(coalesce(q, 0) - coalesce(b20, 0) - coalesce(b40, 0), 0);
  if t like '20%' then b20 := b20 + q; elsif t like '4%' then b40 := b40 + q; end if;
  if coalesce(n20, 0) + coalesce(n40, 0) < coalesce(b20, 0) + coalesce(b40, 0) then n20 := b20; n40 := b40; end if;
  n20 := coalesce(n20, 0); n40 := coalesce(n40, 0);
end $$;

select pg_temp.swaps(3761, 'public.kl_booking_glance(uuid)',
  $a$where t.status = 'settled' having count(*) > 0$a$, $a$where t.status = 'settled' having count(*) > 0 and not exists (select 1 from unnest(c.blockers) w where w like 'the agent''s account for %')$a$);
select pg_temp.swaps(3761, 'public._kl_close_state(uuid)',
  $a$      if not v = any (blockers) then$a$, $a$      v := v || coalesce(' (' || (select x.name from public.agents x where x.id = k.a) || ')', ''); -- 3761
      if not v = any (blockers) then$a$);

select pg_temp.swaps(3761, 'public.approve_booking_request(uuid, text)',
  $a$  v_p := coalesce(v_req.payload, '{}'::jsonb);
$a$, $a$  v_p := coalesce(v_req.payload, '{}'::jsonb);
  if v_req.party_id is null and v_req.agent_id is not null then -- 3761: an agent asks for a shipper he names
    select case when count(*) = 1 then (array_agg(x.id))[1] end into v_req.party_id from public.parties x where x.tenant_id = v_req.tenant_id
       and regexp_replace(lower(v_p->>'customerName'), '[^a-z0-9]', '', 'g') in (regexp_replace(lower(x.display_name), '[^a-z0-9]', '', 'g'), regexp_replace(lower(x.legal_name), '[^a-z0-9]', '', 'g'));
    if v_req.party_id is null then
      raise exception 'The agent asks for the shipper "%", and there is not exactly one party with that name. Add it in Parties, or correct the name there, and approve again.', coalesce(nullif(trim(v_p->>'customerName'), ''), 'not given')
        using errcode = 'restrict_violation';
    end if;
    update public.booking_requests set party_id = v_req.party_id where id = v_req.id;
  end if;
$a$,
  $a$nullif(v_p->>'grossWeightKg', '')::numeric,$a$, $a$coalesce(nullif(v_p->>'grossWeightKg', '')::numeric, 0),$a$, -- the form does not ask for it, a booking does
  $a$customer_reference,
    cancelled, workflow_status$a$, $a$customer_reference,
    hazmat_status, hs_code, cancelled, workflow_status$a$,
  $a$v_p->>'customerReference',
    false, 'Booked'$a$, $a$v_p->>'customerReference',
    case when v_p->>'hazardous' = 'true' then 'Haz' else 'Non-Haz' end, nullif(trim(v_p->>'hsCode'), ''), false, 'Booked'$a$);
select pg_temp.swaps(3761, 'public.kl_portal_request_booking(jsonb)',
  $a$          'Booking request from the '$a$, $a$          case when v_p->>'hazardous' = 'true' then 'HAZARDOUS CARGO. ' else '' end || 'Booking request from the '$a$,
  $a$jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind)$a$, $a$jsonb_strip_nulls(jsonb_build_object('bookingRequestId', v_id, 'kl_portal', true, 'portal_kind', v_kind,
            'customer', coalesce((select x.display_name from public.parties x where x.id = public.portal_party_id()), nullif(v_p->>'customerName', '')), 'from_agent', (select x.name from public.agents x where x.id = public.portal_agent_id()),
            'hazardous_cargo', case when v_p->>'hazardous' = 'true' then 'Yes' else 'No' end, 'cargo', v_p->>'commodity', 'containers', concat_ws(' x ', v_p->>'containerQty', v_p->>'containerType'), 'ports', (v_p->>'pol') || ' to ' || (v_p->>'pod'),
            'direction', v_p->>'direction', 'service', v_p->>'service', 'cargo_ready_on', nullif(v_p->>'readyDate', ''), 'gross_weight_in_kg', nullif(v_p->>'grossWeightKg', ''), 'hs_code_given', nullif(v_p->>'hsCode', ''),
            'clean_container', case when v_p->>'cleanBox' = 'true' then 'Yes' end, 'place_of_stuffing', nullif(v_p->>'placeOfStuffing', ''), 'shipper', nullif(v_p->>'shipper', ''), 'consignee', nullif(v_p->>'consignee', ''),
            'notify_party', nullif(v_p->>'notifyParty', ''), 'customer_reference', nullif(v_p->>'customerReference', '')))$a$);

select pg_temp.swaps(3761, 'public.kl_issue_do(uuid, text, date, text, uuid)',
  $a$do_to = trim(p_deliver_to)$a$, $a$do_to = concat_ws('. Deliver to: ', nullif(trim(p_to_terminal), ''), trim(p_deliver_to))$a$);

create or replace function public.tg_kl_soa_asks_close() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update public.approvals set status = 'Approved', decided_at = now() where tenant_id = new.tenant_id and entity_type = 'portal_soa_confirm' and entity_id = new.id::text and status = 'Pending';
  update public.approvals set status = 'Rejected', decided_at = now(), reject_reason = 'Closed: the statement is finalised' where tenant_id = new.tenant_id and entity_type = 'portal_soa_dispute' and status = 'Pending'
     and entity_id in (select l.id::text from public.kl_settlement_lines l where l.settlement_id = new.id);
  return null;
end $$;
revoke all on function public.tg_kl_soa_asks_close() from public, anon, authenticated;
drop trigger if exists zz_kl_soa_asks_close on public.kl_settlements;
create trigger zz_kl_soa_asks_close after update of status on public.kl_settlements for each row when (new.status in ('finalised', 'settled') and old.status is distinct from new.status) execute function public.tg_kl_soa_asks_close();

update storage.buckets set file_size_limit = 15728640, allowed_mime_types = array_append(allowed_mime_types, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
 where id = 'booking-documents' and not 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' = any (allowed_mime_types);

select pg_temp.swaps(3761, 'public.office_bill_save(jsonb)',
  $a$  else
    if b.item_id is null and v_rep then
      insert$a$, $a$  else
    if b.item_id is null and v_rep then -- 3761: one that already comes back is not made to come back twice, as for a new bill
      select x.id into b.item_id from public.office_expense_items x where x.tenant_id = v_t and x.last_month is null and public._office_same(x.name) = public._office_same(b.name) limit 1;
      if b.item_id is not null and exists (select 1 from public.office_expense_bills x where x.item_id = b.item_id and x.month = b.month and x.removed_at is null) then b.item_id := null; v_rep := false; end if;
    end if;
    if b.item_id is null and v_rep then
      insert$a$);

-- 35: the head of the Admins' booking page said "2 × 20GP" for one 20GP and one 40HC
select pg_temp.swaps(3761, 'public.kl_booking_glance_md(uuid)', $a$'qty', coalesce(b.container_qty, 0),$a$, $a$'qty', coalesce(b.container_qty, 0),
    'boxes', (select string_agg(z.n || ' × ' || z.t, ' + ' order by z.o) from (select btrim(e.v ->> 'containerType') t, count(*) n, min(e.o) o
                from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]'::jsonb end) with ordinality e(v, o) where btrim(coalesce(e.v ->> 'containerType', '')) <> '' group by 1) z),$a$);

insert into public._functions_before (migration, signature, body) values (3761, '(done)', 'select 1');
notify pgrst, 'reload schema';
