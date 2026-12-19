-- 0236: Siddharth's 7 Dec changes, batch 7 (documents). RKS only.
--  Phase 36: an uploaded HBL or MBL is read and checked against the booking.
--    - Reading happens in the browser and, for now, only takes the text layer of a DIGITAL PDF (pdf.js). No paid OCR/AI and no email
--      yet. The hooks are ready:
--        method 'ocr' / 'ai' is accepted, so a later reader only has to send the same fields;
--        the email is written to notification_outbox ('Queued'), like every other email today, and goes out once a sender exists.
--    - The COMPARISON is done here on the server (save_bl_check), against the booking as stored, with fixed rules:
--        container and seal numbers: exact; names, vessel and ports: near-match; weight: within 0.5% (min 1 kg);
--        BL number, packages and voyage: exact after removing spaces and punctuation.
--      Each field is 'match', 'differs' (both values kept) or 'unreadable'. A booking field that is empty is 'not on booking'.
--    - Any difference raises a bell notification at once (Admin, Documentation and the booking's sales owner) and queues the email.
--    - A person confirms the result (confirm_bl_check), with a note.
--    - bl_profiles: per shipping line, the labels that worked for each field. A correction records the label (record_bl_label), so
--      reading improves per line. The reader in the browser uses these labels first.
--  Phase 37 (imports only, Siddharth 7 Dec): the delivery agent read from the BL must be RKS Global Logistics (spelling variants
--      allowed). If it is not, or cannot be read, the check is flagged, the alert goes out, and the Documents tab shows a red flag
--      until a person confirms it or a new BL is uploaded and passes.

create table if not exists public.bl_checks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id),
  doc_file_id uuid references public.ff_doc_files(id),
  slot text not null check (slot in ('HBL', 'MBL')),
  method text not null default 'text' check (method in ('text', 'ocr', 'ai', 'manual')),
  read jsonb not null default '{}'::jsonb,
  results jsonb not null default '[]'::jsonb,
  mismatches integer not null default 0,
  unreadable integer not null default 0,
  delivery_agent_ok boolean,          -- imports only; null on exports
  status text not null check (status in ('ok', 'mismatch', 'unreadable')),
  confirmed_at timestamptz,
  confirmed_by text,
  confirm_note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists bl_checks_booking on public.bl_checks (ff_shipment_id, created_at desc);
alter table public.bl_checks enable row level security;
drop policy if exists "bl checks read" on public.bl_checks;
create policy "bl checks read" on public.bl_checks for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.has_tab('documents')));
grant select on public.bl_checks to authenticated;   -- writes only through the functions below

create table if not exists public.bl_profiles (
  tenant_id uuid not null,
  line_key text not null,              -- the shipping line / agent, upper case
  labels jsonb not null default '{}'::jsonb,   -- { field: [label, ...] }, most recent first
  updated_at timestamptz not null default now(),
  primary key (tenant_id, line_key)
);
alter table public.bl_profiles enable row level security;
drop policy if exists "bl profiles read" on public.bl_profiles;
create policy "bl profiles read" on public.bl_profiles for select using (tenant_id = (select public.auth_tenant_id()));
grant select on public.bl_profiles to authenticated;

-- Normalising helpers -------------------------------------------------------------------------------------------------------------
create or replace function public._bl_norm(p text) returns text
language sql immutable as $$
  select nullif(trim(regexp_replace(regexp_replace(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9 ]+', ' ', 'g'),
    '\m(M S|MS|PVT|PRIVATE|LTD|LIMITED|LLC|CO|COMPANY|THE|AND|INC|CORP|CORPORATION|PORT|OF)\M', ' ', 'g'), '\s+', ' ', 'g')), '')
$$;
create or replace function public._bl_tight(p text) returns text
language sql immutable as $$ select nullif(regexp_replace(upper(coalesce(p, '')), '[^A-Z0-9]+', '', 'g'), '') $$;
-- near-match: same after normalising, one contains the other, or at least 60% of the shorter one's words are in the other
create or replace function public._bl_near(a text, b text) returns boolean
language plpgsql immutable as $$
declare x text := public._bl_norm(a); y text := public._bl_norm(b); xs text[]; ys text[]; hit int;
begin
  if x is null or y is null then return false; end if;
  if x = y or position(x in y) > 0 or position(y in x) > 0 then return true; end if;
  xs := string_to_array(x, ' '); ys := string_to_array(y, ' ');
  select count(*) into hit from unnest(xs) w where w = any (ys);
  return hit::numeric / least(array_length(xs, 1), array_length(ys, 1)) >= 0.6;
end $$;

-- The check --------------------------------------------------------------------------------------------------------------------------
create or replace function public.save_bl_check(p_file uuid, p_read jsonb, p_method text default 'text') returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  f public.ff_doc_files%rowtype; s public.ff_shipments%rowtype; v_me text; v_id uuid;
  res jsonb := '[]'::jsonb; v_diff int := 0; v_unread int := 0; v_agent boolean; v_status text;
  r jsonb; bl_c text[]; bk_c text[]; v_missing text[]; v_extra text[]; v_seal_bad text[]; c record; v_bl_seal text;
  v_w numeric; v_bw numeric; v_label text; u record; v_title text; v_body text; v_line text;
begin
  select * into f from public.ff_doc_files where id = p_file and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found or f.slot not in ('HBL', 'MBL') then raise exception 'That HBL or MBL file does not exist.' using errcode = 'no_data_found'; end if;
  if not public.is_rks_tenant(f.tenant_id) or not public.has_tab('documents') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if coalesce(p_method, 'text') not in ('text', 'ocr', 'ai', 'manual') then raise exception 'Unknown reading method.' using errcode = 'restrict_violation'; end if;
  select * into s from public.ff_shipments where id = f.ff_shipment_id;
  select name into v_me from public.profiles where id = auth.uid();

  -- BL number
  r := jsonb_build_object('field', 'bl_no', 'label', f.slot || ' number', 'bl', p_read ->> 'bl_no', 'booking', case f.slot when 'HBL' then s.hbl_no else s.mbl_no end);
  res := res || (r || jsonb_build_object('status', case when public._bl_tight(r ->> 'bl') is null then 'unreadable' when public._bl_tight(r ->> 'booking') is null then 'not on booking'
    when public._bl_tight(r ->> 'bl') = public._bl_tight(r ->> 'booking') then 'match' else 'differs' end));

  -- names and places (near-match)
  foreach v_label in array array['shipper', 'consignee', 'notify_party', 'vessel', 'pol', 'pod'] loop
    r := jsonb_build_object('field', v_label,
      'label', case v_label when 'notify_party' then 'Notify party' when 'pol' then 'Port of loading' when 'pod' then 'Port of discharge' else initcap(v_label) end,
      'bl', p_read ->> v_label,
      'booking', case v_label when 'shipper' then s.shipper when 'consignee' then s.consignee when 'notify_party' then s.notify_party when 'vessel' then s.vessel_name
                              when 'pol' then coalesce(nullif(s.port_of_loading, ''), s.origin) else s.destination end);
    res := res || (r || jsonb_build_object('status', case when public._bl_norm(r ->> 'bl') is null then 'unreadable' when public._bl_norm(r ->> 'booking') is null then 'not on booking'
      when public._bl_near(r ->> 'bl', r ->> 'booking') then 'match' else 'differs' end));
  end loop;

  -- voyage and packages (exact after tightening; packages compares the number only)
  r := jsonb_build_object('field', 'voyage', 'label', 'Voyage', 'bl', p_read ->> 'voyage', 'booking', s.voyage_no);
  res := res || (r || jsonb_build_object('status', case when public._bl_tight(r ->> 'bl') is null then 'unreadable' when public._bl_tight(r ->> 'booking') is null then 'not on booking'
    when public._bl_tight(r ->> 'bl') = public._bl_tight(r ->> 'booking') then 'match' else 'differs' end));
  r := jsonb_build_object('field', 'packages', 'label', 'Packages', 'bl', p_read ->> 'packages', 'booking', s.packages::text);
  res := res || (r || jsonb_build_object('status', case when nullif(regexp_replace(coalesce(r ->> 'bl', ''), '\D', '', 'g'), '') is null then 'unreadable'
    when nullif(regexp_replace(coalesce(r ->> 'booking', ''), '\D', '', 'g'), '') is null then 'not on booking'
    when regexp_replace(r ->> 'bl', '\D', '', 'g')::numeric = regexp_replace(r ->> 'booking', '\D', '', 'g')::numeric then 'match' else 'differs' end));

  -- gross weight: within 0.5% (at least 1 kg). The booking's weight is the containers' total, else the booking field.
  select sum(gross_weight_kg) into v_bw from public.ff_containers where ff_shipment_id = s.id;
  v_bw := coalesce(nullif(v_bw, 0), nullif(regexp_replace(coalesce(s.gross_weight_kg::text, ''), '[^0-9.]', '', 'g'), '')::numeric);   -- booking field is text
  v_w := nullif(regexp_replace(coalesce(p_read ->> 'gross_weight_kg', ''), '[^0-9.]', '', 'g'), '')::numeric;
  res := res || jsonb_build_object('field', 'gross_weight', 'label', 'Gross weight (kg)', 'bl', v_w, 'booking', v_bw,
    'status', case when v_w is null then 'unreadable' when v_bw is null then 'not on booking' when abs(v_w - v_bw) <= greatest(1, v_bw * 0.005) then 'match' else 'differs' end);

  -- containers and seals: exact
  select array_agg(distinct public._bl_tight(x ->> 'no')) filter (where public._bl_tight(x ->> 'no') is not null) into bl_c from jsonb_array_elements(coalesce(p_read -> 'containers', '[]'::jsonb)) x;
  select array_agg(distinct public._bl_tight(container_no)) filter (where public._bl_tight(container_no) is not null) into bk_c from public.ff_containers where ff_shipment_id = s.id;
  select array_agg(x) into v_missing from unnest(coalesce(bk_c, '{}')) x where not (x = any (coalesce(bl_c, '{}')));
  select array_agg(x) into v_extra from unnest(coalesce(bl_c, '{}')) x where not (x = any (coalesce(bk_c, '{}')));
  res := res || jsonb_build_object('field', 'containers', 'label', 'Container numbers', 'bl', array_to_string(bl_c, ', '), 'booking', array_to_string(bk_c, ', '),
    'status', case when bl_c is null then 'unreadable' when bk_c is null then 'not on booking' when v_missing is null and v_extra is null then 'match' else 'differs' end,
    'detail', concat_ws('; ', case when v_missing is not null then 'not on the BL: ' || array_to_string(v_missing, ', ') end, case when v_extra is not null then 'not on the booking: ' || array_to_string(v_extra, ', ') end));
  for c in select public._bl_tight(container_no) no, public._bl_tight(coalesce(nullif(custom_seal_no, ''), seal_no)) seal, public._bl_tight(seal_no) line_seal from public.ff_containers where ff_shipment_id = s.id loop
    select public._bl_tight(x ->> 'seal') into v_bl_seal from jsonb_array_elements(coalesce(p_read -> 'containers', '[]'::jsonb)) x where public._bl_tight(x ->> 'no') = c.no limit 1;
    if v_bl_seal is not null and coalesce(c.seal, c.line_seal) is not null and v_bl_seal is distinct from c.seal and v_bl_seal is distinct from c.line_seal then
      v_seal_bad := v_seal_bad || (c.no || ' (BL ' || v_bl_seal || ', booking ' || coalesce(c.seal, c.line_seal) || ')');
    end if;
  end loop;
  res := res || jsonb_build_object('field', 'seals', 'label', 'Seal numbers', 'bl', null, 'booking', null,
    'status', case when bl_c is null then 'unreadable' when v_seal_bad is null then 'match' else 'differs' end, 'detail', array_to_string(v_seal_bad, '; '));

  -- Phase 37: delivery agent must be RKS Global Logistics, imports only
  if s.booking_type = 'Import' then
    v_agent := case when public._bl_norm(p_read ->> 'delivery_agent') is null then null
                    else public._bl_tight(p_read ->> 'delivery_agent') like '%RKSGLOBAL%' end;   -- "R.K.S. Global", "RKS GLOBAL LOGISTICS PVT LTD", …
    res := res || jsonb_build_object('field', 'delivery_agent', 'label', 'Delivery agent (must be RKS Global Logistics)', 'bl', p_read ->> 'delivery_agent', 'booking', 'RKS Global Logistics',
      'status', case when v_agent is null then 'unreadable' when v_agent then 'match' else 'differs' end);
  end if;

  select count(*) filter (where x ->> 'status' = 'differs'), count(*) filter (where x ->> 'status' = 'unreadable') into v_diff, v_unread from jsonb_array_elements(res) x;
  v_status := case when v_diff > 0 or (s.booking_type = 'Import' and v_agent is not true) then 'mismatch' when v_unread > 0 then 'unreadable' else 'ok' end;

  insert into public.bl_checks (tenant_id, ff_shipment_id, doc_file_id, slot, method, read, results, mismatches, unreadable, delivery_agent_ok, status, created_by_name)
  values (f.tenant_id, s.id, f.id, f.slot, coalesce(p_method, 'text'), coalesce(p_read, '{}'::jsonb), res, v_diff, v_unread, case when s.booking_type = 'Import' then coalesce(v_agent, false) end, v_status, v_me)
  returning id into v_id;

  -- alert at once: bell for Admin, Documentation and the sales owner; the email is queued (sent once an email sender is live)
  if v_status = 'mismatch' then
    select string_agg(x ->> 'label', ', ') into v_body from jsonb_array_elements(res) x where x ->> 'status' = 'differs' or (x ->> 'field' = 'delivery_agent' and x ->> 'status' <> 'match');
    v_title := f.slot || ' check: ' || coalesce(s.ref, '') || case when s.booking_type = 'Import' and v_agent is not true then ' · delivery agent is not RKS' else ' differs from the booking' end;
    v_body := 'Check these on the ' || f.slot || ': ' || coalesce(v_body, '—') || '.';
    for u in select distinct m.user_id, p.email from public.memberships m join public.profiles p on p.id = m.user_id
              where m.tenant_id = f.tenant_id and (m.role in ('admin', 'documentation') or m.user_id = s.sales_owner_id) and coalesce(p.status, 'Active') = 'Active' loop
      insert into public.notifications (tenant_id, user_id, type, title, body, link) values (f.tenant_id, u.user_id, 'bl_check', v_title, v_body, '/freight/' || s.id || '?tab=documents');
      if u.email is not null then
        insert into public.notification_outbox (tenant_id, event_type, channel, recipient, recipient_user, subject, body, entity_type, entity_id, status)
        values (f.tenant_id, 'bl_check', 'email', u.email, u.user_id, v_title, v_body || ' Open: /freight/' || s.id, 'bl_check', v_id::text, 'Queued');
      end if;
    end loop;
  end if;

  return jsonb_build_object('id', v_id, 'status', v_status, 'mismatches', v_diff, 'unreadable', v_unread, 'delivery_agent_ok', v_agent, 'results', res);
end $$;
revoke all on function public.save_bl_check(uuid, jsonb, text) from public, anon;
grant execute on function public.save_bl_check(uuid, jsonb, text) to authenticated;

create or replace function public.confirm_bl_check(p_id uuid, p_note text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare b public.bl_checks%rowtype; v_me text;
begin
  select * into b from public.bl_checks where id = p_id and tenant_id = public.auth_tenant_id();
  if not found then raise exception 'That BL check does not exist.' using errcode = 'no_data_found'; end if;
  if not public.has_tab_edit('documents') then raise exception 'You can see Documents but not change them.' using errcode = 'insufficient_privilege'; end if;
  if b.status <> 'ok' and coalesce(trim(p_note), '') = '' then raise exception 'Say why the differences are fine (or upload a corrected BL).' using errcode = 'restrict_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  update public.bl_checks set confirmed_at = now(), confirmed_by = coalesce(v_me, 'Staff'), confirm_note = nullif(trim(p_note), '') where id = p_id;
end $$;
revoke all on function public.confirm_bl_check(uuid, text) from public, anon;
grant execute on function public.confirm_bl_check(uuid, text) to authenticated;

-- Learn per line: remember the label that led to a field's value (kept to 8 per field, newest first).
create or replace function public.record_bl_label(p_line text, p_field text, p_label text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id(); k text := upper(trim(coalesce(p_line, ''))); cur jsonb; arr jsonb;
begin
  if v_ten is null or not public.has_tab('documents') then raise exception 'Not allowed.' using errcode = 'insufficient_privilege'; end if;
  if k = '' or coalesce(trim(p_field), '') = '' or coalesce(trim(p_label), '') = '' then return; end if;
  if p_field not in ('bl_no', 'shipper', 'consignee', 'notify_party', 'vessel', 'voyage', 'pol', 'pod', 'packages', 'gross_weight_kg', 'delivery_agent') then
    raise exception 'Unknown BL field.' using errcode = 'restrict_violation';
  end if;
  select labels into cur from public.bl_profiles where tenant_id = v_ten and line_key = k;
  select coalesce(jsonb_agg(x), '[]'::jsonb) into arr from (
    select trim(p_label) x union all
    select v from jsonb_array_elements_text(coalesce(cur -> p_field, '[]'::jsonb)) v where lower(v) <> lower(trim(p_label)) limit 8) q;
  insert into public.bl_profiles (tenant_id, line_key, labels, updated_at) values (v_ten, k, jsonb_build_object(p_field, arr), now())
  on conflict (tenant_id, line_key) do update set labels = public.bl_profiles.labels || jsonb_build_object(p_field, arr), updated_at = now();
end $$;
revoke all on function public.record_bl_label(text, text, text) from public, anon;
grant execute on function public.record_bl_label(text, text, text) to authenticated;
