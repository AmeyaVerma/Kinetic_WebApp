-- A second run stops here and changes nothing; 3822_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3822 and signature = '(done)') then raise exception '3822 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3822 (docs/KINETIC_PORTAL_RULES.md, rule 4, 26 Dec 2026): papers from a Kinetic customer, NVOCC and freight. After 3821.
-- The shipping instruction is a form. Staff check it, and every uploaded paper, before anything goes on the booking. RKS keeps its own way.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
insert into public._functions_before (migration, signature, body)
select 3822, 'public.' || p.oid::regprocedure::text, pg_get_functiondef(p.oid) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('staff_doc_asks', 'portal_my_doc_asks') on conflict do nothing;

-- a file that came from the customer stays between them and us: an agent neither sees it nor hears of it
alter table public.booking_documents add column if not exists from_customer boolean not null default false;
comment on column public.booking_documents.from_customer is '3822: sent by the customer on the portal and accepted by staff; never shown to an agent';
select pg_temp.swap(3822, 'public.portal_my_documents()', $a$     and not public._portal_doc_hidden(d.doc_type)$a$, $b$     and not public._portal_doc_hidden(d.doc_type) and not d.from_customer /* 3822 */$b$);
select pg_temp.swap(3822, 'public.portal_booking_document_file(uuid)', $a$     and not public._portal_doc_hidden(d.doc_type)$a$, $b$     and not public._portal_doc_hidden(d.doc_type) and not d.from_customer /* 3822 */$b$);
select pg_temp.swap(3822, 'public.tg_portal_booking_document()', $a$  if v_type is null or new.storage_path is null then return new; end if;$a$, $b$  if v_type is null or new.storage_path is null or new.from_customer then return new; end if; /* 3822 */$b$);

-- staff and customers write the name of this paper in more than one way
create or replace function public._kl_is_si(p_doc text) returns boolean language sql immutable set search_path to 'public' as $$ select coalesce(p_doc ~* '(shipping instruction|^si\M)', false) $$;

create or replace function public.kl_portal_send_si(p_ref text, p_form jsonb, p_id uuid) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); s jsonb; k record; v text; f jsonb := '{}'; v_id uuid; c_doc constant text := 'Shipping instructions (SI)'; r record; u uuid; v_ref text;
begin
  if public.rks_portal_party() is null or not public._kl_portal_on(v_t) then raise exception 'Portal logins only.' using errcode = 'insufficient_privilege'; end if;
  if not public.portal_role_can('requests') then raise exception 'Your login cannot send requests. Ask your company Admin.' using errcode = 'insufficient_privilege'; end if;
  s := public.rks_portal_shipment(btrim(p_ref));
  if s is null then raise exception 'That shipment was not found.' using errcode = 'no_data_found'; end if;
  v_ref := s ->> 'ref';
  if coalesce((s ->> 'lc_closed')::boolean, false) or coalesce(s ->> 'workflow_status', '') = 'Cancelled' then raise exception 'This booking is closed.' using errcode = 'restrict_violation'; end if;
  if (case when s ->> 'kind' = 'nvocc' then public._kl_bl_issued((s ->> 'id')::uuid) else public._portal_hbl_issued((s ->> 'id')::uuid) end) then raise exception 'The BL is issued. Send us a message for a change.' using errcode = 'restrict_violation'; end if;
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Fill in the form.' using errcode = 'check_violation'; end if;
  -- only these fields are kept, all as text
  for k in select * from (values ('shipper', 'Shipper', 500, true, null), ('consignee', 'Consignee', 500, true, null), ('notify_party', 'Notify party', 500, false, null), ('cargo_description', 'Cargo', 2000, true, null), ('hs_code', 'HS code', 40, false, null),
      ('packages', 'Packages', 12, true, 'whole'), ('package_type', 'Package type', 60, false, null), ('gross_weight_kg', 'Gross weight', 15, true, 'number'), ('net_weight_kg', 'Net weight', 15, false, 'number'), ('measurement_m3', 'Measurement', 15, false, 'number'),
      ('marks', 'Marks and numbers', 500, false, null), ('note', 'Note', 500, false, null)) x(key, label, most, need, num) loop
    v := nullif(btrim(p_form ->> k.key), '');
    if v is null then
      if k.need then raise exception 'Fill in: %.', k.label using errcode = 'check_violation'; end if;
      continue;
    end if;
    if k.num is not null then v := replace(v, ',', ''); end if;
    if length(v) > k.most then raise exception '% is too long: % letters at most.', k.label, k.most using errcode = 'check_violation'; end if;
    if k.num = 'whole' and v !~ '^[0-9]{1,9}$' then raise exception '% must be a whole number.', k.label using errcode = 'check_violation'; end if;
    if k.num = 'number' and v !~ '^[0-9]{1,10}(\.[0-9]{1,4})?$' then raise exception '% must be a number.', k.label using errcode = 'check_violation'; end if;
    if k.num is not null and v::numeric <= 0 then raise exception '% must be more than 0.', k.label using errcode = 'check_violation'; end if;
    f := f || jsonb_build_object(k.key, v);
  end loop;
  if (f ->> 'net_weight_kg')::numeric > (f ->> 'gross_weight_kg')::numeric then raise exception 'Net weight cannot be more than gross weight.' using errcode = 'check_violation'; end if;
  v_id := public.portal_new_thread(v_ref, left(c_doc || ' for ' || v_ref, 120), 'Sent the shipping instructions.', '[]', p_id);
  -- one SI waits per booking: a new one takes the place of the one before, also of one that was not accepted
  for r in update public.portal_doc_asks a set status = 'Cancelled', closed_at = now(), closed_by = auth.uid()
            where a.tenant_id = v_t and a.portal_kind = 'customer' and a.party_id = public.rks_portal_party() and public._kl_is_si(a.doc_type) and a.status in ('Sent', 'Open') and coalesce(a.booking_id, a.ff_shipment_id) = (s ->> 'id')::uuid returning a.thread_id loop
    update public.portal_threads set status = 'Closed', updated_at = now() where id = r.thread_id;
  end loop;
  insert into public.portal_doc_asks (tenant_id, thread_id, portal_kind, party_id, ff_shipment_id, booking_id, doc_type, status, asked_by, asked_by_name, answered_at, form)
  select t.tenant_id, t.id, 'customer', t.party_id, t.ff_shipment_id, t.booking_id, c_doc, 'Sent', auth.uid(), 'Customer', now(), f from public.portal_threads t where t.id = v_id;
  -- the message told the people who answer the portal; documentation staff check the SI
  for u in select a from public._portal_alert(v_t, 'rb.documents.approve_file.use') a except select a from public._portal_alert(v_t, 'cust.portal.view') a loop
    perform public.notify_user(v_t, u, 'approval_waiting', 'Portal request: ' || c_doc || ' for ' || v_ref, 'Sent the shipping instructions.', '/portal-requests');
  end loop;
  return v_id;
end $$;

-- the booking's values of the fields an SI can fill, so staff see old and new
create or replace function public._kl_si_now(p_booking uuid, p_ff uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select case when p_booking is not null then (select jsonb_build_object('shipper', b.shipper, 'consignee', b.consignee, 'notify_party', b.notify_party, 'cargo_description', b.cargo_description, 'hs_code', b.hs_code, 'packages', b.packages, 'package_type', b.package_type,
              'gross_weight_kg', b.gross_weight_kg, 'net_weight_kg', b.net_weight_kg, 'measurement_m3', b.measurement_m3) from public.bookings b where b.id = p_booking)
              else (select jsonb_build_object('shipper', s.shipper, 'consignee', s.consignee, 'notify_party', s.notify_party, 'cargo_description', s.commodity, 'hs_code', s.hs_code, 'packages', s.packages, 'package_type', s.package_type,
              'gross_weight_kg', s.gross_weight_kg, 'net_weight_kg', s.net_weight_kg) from public.ff_shipments s where s.id = p_ff) end $$;

create or replace function public.kl_paper_accept(p_ask uuid, p_fields text[] default null, p_files jsonb default '[]') returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.portal_doc_asks%rowtype; v_t uuid := public.auth_tenant_id(); v_me text; f jsonb; v_type text; v_step text; v_take jsonb; v_n int;
begin
  if public._portal_fenced() or not (public.can_write_documents() or (cardinality(coalesce(p_fields, '{}')) = 0 and public.can('kl.portal_requests.use'))) then raise exception 'You do not have access to documents. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  if not public._kl_portal_on(v_t) then raise exception 'The customer portal is not switched on yet.' using errcode = 'restrict_violation'; end if;
  select * into a from public.portal_doc_asks x where x.id = p_ask and x.tenant_id = v_t for update;
  if not found or a.status <> 'Sent' then raise exception 'There is nothing to accept here.' using errcode = 'restrict_violation'; end if;
  if a.form is not null and p_fields is null then raise exception 'Open it and tick what goes on the booking.' using errcode = 'restrict_violation'; end if;
  if p_files is null or p_files = 'null'::jsonb then p_files := '[]'; end if;
  if jsonb_typeof(p_files) <> 'array' then raise exception 'Files must be a list.' using errcode = 'invalid_parameter_value'; end if;
  select coalesce(nullif(btrim(name), ''), email, 'Staff') into v_me from public.profiles where id = auth.uid();
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_take from jsonb_each(coalesce(a.form, '{}')) e where e.key = any (coalesce(p_fields, '{}'));
  if v_take <> '{}' and a.booking_id is not null then
    if public._kl_bl_issued(a.booking_id) then raise exception 'The BL is issued, so the SI does not change the booking. Use a BL amendment.' using errcode = 'restrict_violation'; end if;
    update public.bookings b set shipper = coalesce(v_take ->> 'shipper', b.shipper), consignee = coalesce(v_take ->> 'consignee', b.consignee), notify_party = coalesce(v_take ->> 'notify_party', b.notify_party),
           -- the BL prints these two marks before the names, so they follow what is taken over
           consignee_to_order = case when v_take ? 'consignee' then (v_take ->> 'consignee') ~* '^\s*to\s+(the\s+)?order\s*$' else b.consignee_to_order end,
           notify_same_as_consignee = case when v_take ? 'notify_party' then false else b.notify_same_as_consignee end,
           cargo_description = coalesce(v_take ->> 'cargo_description', b.cargo_description), hs_code = coalesce(v_take ->> 'hs_code', b.hs_code), packages = coalesce((v_take ->> 'packages')::int, b.packages), package_type = coalesce(v_take ->> 'package_type', b.package_type),
           gross_weight_kg = coalesce((v_take ->> 'gross_weight_kg')::numeric, b.gross_weight_kg), net_weight_kg = coalesce((v_take ->> 'net_weight_kg')::numeric, b.net_weight_kg), measurement_m3 = coalesce((v_take ->> 'measurement_m3')::numeric, b.measurement_m3)
     where b.id = a.booking_id and b.tenant_id = v_t;
  elsif v_take <> '{}' and a.ff_shipment_id is not null then
    if public._portal_hbl_issued(a.ff_shipment_id) then raise exception 'The BL is issued, so the SI does not change the booking.' using errcode = 'restrict_violation'; end if;
    update public.ff_shipments s set shipper = coalesce(v_take ->> 'shipper', s.shipper), consignee = coalesce(v_take ->> 'consignee', s.consignee), notify_party = coalesce(v_take ->> 'notify_party', s.notify_party), commodity = coalesce(v_take ->> 'cargo_description', s.commodity),
           hs_code = coalesce(v_take ->> 'hs_code', s.hs_code), packages = coalesce(v_take ->> 'packages', s.packages), package_type = coalesce(v_take ->> 'package_type', s.package_type),
           gross_weight_kg = coalesce(v_take ->> 'gross_weight_kg', s.gross_weight_kg), net_weight_kg = coalesce((v_take ->> 'net_weight_kg')::numeric, s.net_weight_kg) where s.id = a.ff_shipment_id and s.tenant_id = v_t;
  end if;
  v_n := jsonb_array_length(p_files);
  if v_n > 0 and a.booking_id is null then raise exception 'Files of a freight shipment go on its Documents tab.' using errcode = 'restrict_violation'; end if;
  v_type := case when public._kl_is_si(a.doc_type) then 'SI' when a.doc_type ~* '\mvgm\M' then 'VGM' when a.doc_type ~* '^shipping bill' then 'Shipping Bill' else 'Customer: ' || a.doc_type end; -- their own words are never one of our document types
  for f in select * from jsonb_array_elements(p_files) loop
    if coalesce(f ->> 'path', '') not like a.booking_id::text || '/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'booking-documents' and o.name = f ->> 'path') then raise exception 'A file did not finish copying. Press Accept again.' using errcode = 'no_data_found'; end if;
    insert into public.booking_documents (tenant_id, booking_id, doc_type, status, storage_path, uploaded_by, uploaded_at, from_customer) values (v_t, a.booking_id, v_type, 'uploaded', f ->> 'path', v_me, now(), true);
  end loop;
  v_step := case when v_type = 'SI' then 'lc_si' when v_type = 'VGM' then 'lc_vgm' end;
  if v_step is not null and a.booking_id is not null and not public._kl_closed(a.booking_id) then
    insert into public.booking_milestones (tenant_id, booking_id, key, completed_at, completed_by) values (v_t, a.booking_id, v_step, now(), v_me)
      on conflict (booking_id, key) do update set completed_at = excluded.completed_at, completed_by = excluded.completed_by where booking_milestones.completed_at is null;
  end if;
  perform public.staff_portal_reply(a.thread_id, 'Accepted.', false);
  update public.portal_doc_asks set status = 'Done', closed_at = now(), closed_by = auth.uid() where id = a.id;
  update public.portal_threads set status = 'Closed', updated_at = now() where id = a.thread_id;
end $$;

drop function public.staff_doc_asks();
create function public.staff_doc_asks()
returns table(id uuid, thread_id uuid, portal_kind text, owner_name text, doc_type text, ref text, due_on date, status text, asked_by_name text, created_at timestamptz, answered_at timestamptz, form jsonb, kind text, record_id uuid, current jsonb)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.is_staff() or public.auth_tenant_id() is null then raise exception 'Not allowed' using errcode = '42501'; end if;
  return query
  select a.id, a.thread_id, a.portal_kind,
         coalesce((select p.legal_name from public.parties p where p.id = a.party_id), (select g.name from public.agents g where g.id = a.agent_id)),
         a.doc_type,
         coalesce((select b.booking_ref from public.bookings b where b.id = a.booking_id),
                  (select coalesce(s.ref, s.hbl_no) from public.ff_shipments s where s.id = a.ff_shipment_id)),
         a.due_on, a.status, a.asked_by_name, a.created_at, a.answered_at,
         a.form, case when a.booking_id is not null then 'nvocc' when a.ff_shipment_id is not null then 'ff' end, coalesce(a.booking_id, a.ff_shipment_id), case when a.form is not null and a.status = 'Sent' then public._kl_si_now(a.booking_id, a.ff_shipment_id) end -- 3822
    from public.portal_doc_asks a
   where a.tenant_id = public.auth_tenant_id()
   order by (a.status in ('Open', 'Sent')) desc, a.created_at desc
   limit 300;
end $$;

drop function public.portal_my_doc_asks();
create function public.portal_my_doc_asks()
returns table(id uuid, thread_id uuid, doc_type text, ref text, booking_id uuid, ff_shipment_id uuid, due_on date, status text, created_at timestamptz, form jsonb)
language sql stable security definer set search_path to 'public' as $$
  select a.id, a.thread_id, a.doc_type,
         coalesce((select b.booking_ref from public.bookings b where b.id = a.booking_id),
                  (select coalesce(s.ref, s.hbl_no) from public.ff_shipments s where s.id = a.ff_shipment_id)),
         a.booking_id, a.ff_shipment_id, a.due_on, a.status, a.created_at, a.form -- 3822
    from public.portal_doc_asks a
   where a.tenant_id = public.auth_tenant_id() and a.status <> 'Cancelled'
     and public.portal_owns_thread(a.party_id, a.agent_id, a.portal_kind)
   order by (a.status = 'Open') desc, a.due_on nulls last, a.created_at desc $$;

select pg_temp.swap(3822, 'public.staff_doc_ask_set(uuid,text)', $a$  update public.portal_doc_asks
     set status = p_status,$a$, $b$  if p_status = 'Done' and a.status = 'Sent' and a.form is not null and public._kl_portal_on(a.tenant_id) then raise exception 'Open it and accept what goes on the booking.' using errcode = 'restrict_violation'; end if; -- 3822
  update public.portal_doc_asks
     set status = p_status,$b$);

-- an SI that was sent back is put right in its form: a file in the talk does not bring the old form back to staff
select pg_temp.swap(3822, 'public.tg_portal_doc_ask_answered()', $a$where thread_id = new.thread_id and status = 'Open';$a$, $b$where thread_id = new.thread_id and status = 'Open' and (form is null or not public._kl_portal_on(tenant_id)); /* 3822 */$b$);
select pg_temp.swap(3822, 'public.staff_doc_ask_reject(uuid,text)', $a$  perform public.staff_portal_reply(a.thread_id, a.doc_type || ' not accepted: ' || v_why || ' Please send it again here.', false);$a$,
  $b$  if public._kl_is_si(a.doc_type) and a.portal_kind = 'customer' and coalesce(a.booking_id, a.ff_shipment_id) is not null and public._kl_portal_on(a.tenant_id) then -- 3822
    perform set_config('app.kl_portal_link', '/shipments/' || coalesce((select b.booking_ref from public.bookings b where b.id = a.booking_id), (select s.ref from public.ff_shipments s where s.id = a.ff_shipment_id)) || '/si', true);
    perform public.staff_portal_reply(a.thread_id, a.doc_type || ' not accepted: ' || v_why || case when v_why ~ '[.!?]$' then '' else '.' end || ' Open the SI on the booking and send it again.', false);
    perform set_config('app.kl_portal_link', '', true);
  else
    perform public.staff_portal_reply(a.thread_id, a.doc_type || ' not accepted: ' || v_why || ' Please send it again here.', false);
  end if;$b$);
select pg_temp.swap(3822, 'public.tg_portal_staff_reply()', $a$else '/requests' end$a$, $b$else coalesce(nullif(current_setting('app.kl_portal_link', true), ''), '/requests') end$b$);

revoke all on function public._kl_is_si(text), public._kl_si_now(uuid, uuid) from public, anon, authenticated;
do $g$ declare s text; begin
  foreach s in array array['kl_portal_send_si(text,jsonb,uuid)', 'kl_paper_accept(uuid,text[],jsonb)', 'staff_doc_asks()', 'portal_my_doc_asks()'] loop
    execute format('revoke all on function public.%s from public, anon', s); execute format('grant execute on function public.%s to authenticated, service_role', s);
  end loop;
end $g$;
insert into public._functions_before (migration, signature, body) values (3822, '(done)', 'select 1');
notify pgrst, 'reload schema';
