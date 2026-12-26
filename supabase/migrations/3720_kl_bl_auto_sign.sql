-- A second run stops here and changes nothing; 3720_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3720 and signature = '(done)') then raise exception '3720 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
/* Our signature goes on a Kinetic House BL when an Admin approves it (S1 to S5; the owner, 26 Dec 2026). Kinetic NVOCC only, behind the switch bl_auto_sign (false here, 3721 turns it on).
   The signature is put on by the sign-document function, in the approving Admin's own session, on the PDF that Admin's browser made. What the database holds:
   1. The signed file belongs to one approval (kl_bl_signoffs) and to the BL exactly as it was approved (its stamp and its number). No browser session can read these columns or the bucket.
   2. kl_bl_sign_start / kl_bl_sign_check: only an active Admin, only on that Admin's own approval, only while the BL still is what was approved, never on a Draft type.
   3. _kl_bl_sign_keep: only the server may call it. It checks everything once more, then writes the BL_SIGNED line and the file's place together: no line, no signed file.
   4. kl_bl_signed_take: gives the file's place to the server for a person who may see the BL's documents, once the BL is Issued or Released, nothing holds it (bl_sign_problem) and it was not amended. Each time is logged.
   5. The stamp of a BL (3500) also covers what else is printed from outside the booking: the company's own lines, each container's size and type from the fleet, the ports of
      transhipment, the seal of an older booking, and which booking it is. A change there after the approval needs a new approval too.
   A BL that is issued no longer changes (3500), so what counts from then on is the stamp it was issued with: a later change on the booking does not touch a BL that is already out. */
alter table public.kl_bl_signoffs
  add column if not exists issued_at timestamptz, add column if not exists signed_at timestamptz, add column if not exists signed_bl_number text, add column if not exists signed_path text, add column if not exists scan_path text,
  add column if not exists plain_sha256 text, add column if not exists signed_sha256 text, add column if not exists scan_plain_sha256 text, add column if not exists scan_signed_sha256 text, add column if not exists front_sheets int;
comment on column public.kl_bl_signoffs.issued_at is 'The BL was issued with this approval (only while bl_auto_sign is on). Empty = not issued, or issued before our signature went on by itself.';
revoke all on public.kl_bl_signoffs from public, anon, authenticated;

-- ---------- the bucket: private, PDF only, and a wall for every session, so that no later rule opens it by accident. Only the server reads and writes it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('bl-signed', 'bl-signed', false, 15728640, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "signed BLs only through the server" on storage.objects;
create policy "signed BLs only through the server" on storage.objects as restrictive for all to public using (bucket_id is distinct from 'bl-signed') with check (bucket_id is distinct from 'bl-signed');

insert into public.kl_settings (tenant_id, key, value, note, updated_by)
select t.id, 'bl_auto_sign', 'false'::jsonb, 'Our signature goes on a House BL when an Admin approves it', 'migration 3720' from public.tenants t where t.company_kind = 'kinetic' on conflict (tenant_id, key) do nothing;

-- ---------- the stamp: everything the BL prints. The body of before is kept for the undo.
insert into public._functions_before (migration, signature, body) select 3720, '_kl_bl_stamp', pg_get_functiondef('public._kl_bl_stamp(uuid, text, jsonb)'::regprocedure);
do $p$
declare v text := pg_get_functiondef('public._kl_bl_stamp(uuid, text, jsonb)'::regprocedure); a text := ')::text from public.bookings b where b.id = p_booking)';
begin
  if (length(v) - length(replace(v, a, ''))) / length(a) <> 1 then raise exception '3720: _kl_bl_stamp is not the one expected. Nothing was changed.'; end if;
  execute replace(v, a, $n$, 'ba', b.id, 'bb', b.seal_no,
        'bc', (select jsonb_agg(jsonb_build_array(upper(c.container_no), c.size, c.container_type) order by upper(c.container_no), c.id) from public.containers c where c.tenant_id = b.tenant_id and upper(c.container_no) in (
                 select upper(trim(x ->> 'containerNo')) from jsonb_array_elements(case when jsonb_typeof(b.container_details) = 'array' then b.container_details else '[]' end) x union select upper(trim(x)) from unnest(b.container_nos) x)),
        'bd', (select jsonb_agg(p.name order by n) from jsonb_array_elements(case when jsonb_typeof(b.vessel_legs) = 'array' then b.vessel_legs else '[]' end) with ordinality x(l, n) join public.sea_ports p on p.id::text = x.l ->> 'portId'),
        'be', (select jsonb_build_array(s.legal_name, s.tagline, s.corporate_address, s.tel, s.email, s.website, s.mto_registration, s.place_of_issue) from public.company_settings s where s.tenant_id = b.tenant_id))::text from public.bookings b where b.id = p_booking)$n$);
end $p$;

-- ---------- where one BL stands. state: null = not for this BL (switch off, Master, Draft type, another company); none = no approval for the BL as it is now; missing = approved, our signature is not on it;
-- on = signed; amended = signed, but the BL was amended since; old = issued before our signature went on by itself.
create or replace function public._kl_bl_sign_facts(p_bl uuid, out tenant_id uuid, out booking_id uuid, out bl_number text, out bl_type text, out status text, out stamp text, out same boolean, out state text, out signed uuid)
language plpgsql stable security definer set search_path to 'public' as $$
declare l public.bls%rowtype; v_now text; v_out boolean;
begin
  select * into l from public.bls where id = p_bl;
  if not found then return; end if;
  tenant_id := l.tenant_id; booking_id := l.booking_id; bl_number := l.bl_number; bl_type := l.bl_type; status := l.status;
  if l.role <> 'House' or not public._kl_bl_needs_sign(l.bl_type) or not public.kl_tenant(l.tenant_id) or not public.feature_on(l.tenant_id, 'bl_auto_sign')
     or not exists (select 1 from public.bookings b where b.id = l.booking_id and b.module = 'nvocc') then return; end if;
  v_out := l.status in ('Issued', 'Released');
  if not v_out and l.status <> 'Draft' then state := 'none'; return; end if;
  v_now := public._kl_bl_stamp(l.booking_id, l.bl_type, l.current_fields);
  if v_out then select s.stamp into stamp from public.kl_bl_signoffs s where s.bl_id = l.id and s.issued_at is not null order by s.issued_at desc limit 1;
    if stamp is null then state := 'old'; return; end if;
  else stamp := v_now; end if;
  same := stamp = v_now;
  if exists (select 1 from public.bl_amendments a where a.bl_id = l.id and a.status in ('Approved', 'Reissued')) then state := 'amended'; return; end if;
  select s.id into signed from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = _kl_bl_sign_facts.stamp and s.signed_at is not null and s.signed_bl_number = l.bl_number order by s.signed_at, s.id limit 1;
  state := case when signed is not null then 'on' when exists (select 1 from public.kl_bl_signoffs s where s.bl_id = l.id and s.stamp = _kl_bl_sign_facts.stamp) then 'missing' else 'none' end;
end $$;
revoke all on function public._kl_bl_sign_facts(uuid) from public, anon, authenticated;

-- the approval a BL was issued with. One that was cancelled and is issued again goes by the approval it has now, never by the one of before.
create or replace function public.tg_kl_bl_signoff_issued() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.status not in ('Issued', 'Released') or old.status in ('Issued', 'Released') or not public.kl_tenant(new.tenant_id) then return new; end if;
  update public.kl_bl_signoffs set issued_at = null where bl_id = new.id and issued_at is not null;
  if not public._kl_bl_needs_sign(new.bl_type) or not public.feature_on(new.tenant_id, 'bl_auto_sign') then return new; end if;
  update public.kl_bl_signoffs set issued_at = now() where bl_id = new.id and stamp = public._kl_bl_stamp(new.booking_id, new.bl_type, new.current_fields);
  return new;
end $$;
revoke all on function public.tg_kl_bl_signoff_issued() from public, anon, authenticated;
create or replace trigger zz_kl_bl_signoff_issued after update of status on public.bls for each row execute function public.tg_kl_bl_signoff_issued();

-- ---------- signing: what the approving Admin's screen asks first. Answers with that Admin's own approval; a second Admin who presses the button approves the same, unchanged BL too.
create or replace function public.kl_bl_sign_start(p_bl uuid) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare f record; v_id uuid; v_name text;
begin
  if not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin puts our signature on a BL.' using errcode = 'insufficient_privilege'; end if;
  perform 1 from public.bls l where l.id = p_bl and l.tenant_id = public.auth_tenant_id() for update; -- two Admins at once: one after the other
  if not found then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  select * into f from public._kl_bl_sign_facts(p_bl);
  if f.state is null then return jsonb_build_object('state', 'off'); end if;
  if f.state = 'on' then return jsonb_build_object('state', 'on'); end if;
  if f.state = 'none' then raise exception 'This BL is not approved as it stands now. Approve it first.' using errcode = 'restrict_violation'; end if;
  if f.state = 'old' then raise exception 'This BL was issued before our signature went on by itself. Use More, Signing.' using errcode = 'restrict_violation'; end if;
  if f.state = 'amended' then raise exception 'This BL was amended. Use More, Signing, for the amended copy.' using errcode = 'restrict_violation'; end if;
  if not f.same then raise exception 'The booking was changed after this BL was issued, so the BL cannot be made again from it. Use More, Signing.' using errcode = 'restrict_violation'; end if;
  select s.id into v_id from public.kl_bl_signoffs s where s.bl_id = p_bl and s.stamp = f.stamp and s.approved_by = auth.uid() order by s.approved_at limit 1;
  if v_id is null then
    select name into v_name from public.profiles where id = auth.uid();
    insert into public.kl_bl_signoffs (tenant_id, bl_id, stamp, bl_type, approved_by, approved_by_name, issued_at)
    values (f.tenant_id, p_bl, f.stamp, f.bl_type, auth.uid(), v_name, case when f.status <> 'Draft' then now() end) returning id into v_id;
  end if;
  return jsonb_build_object('state', 'missing', 'signoff', v_id);
end $$;
revoke all on function public.kl_bl_sign_start(uuid) from public, anon; grant execute on function public.kl_bl_sign_start(uuid) to authenticated;

-- what the server asks as that person, before it opens the file that was sent
create or replace function public.kl_bl_sign_check(p_bl uuid, p_signoff uuid) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare f record;
begin
  if not public.is_admin() or public._portal_fenced() then raise exception 'Only an Admin puts our signature on a BL.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public._kl_bl_sign_facts(p_bl);
  if f.tenant_id is distinct from public.auth_tenant_id() or f.state is null then raise exception 'Our signature does not go on this BL by itself.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.kl_bl_signoffs s where s.id = p_signoff and s.bl_id = p_bl and s.tenant_id = f.tenant_id and s.approved_by = auth.uid() and s.stamp = f.stamp and s.bl_type = f.bl_type)
     or not f.same or f.state not in ('missing', 'on') then
    raise exception 'This BL is not approved by you as it stands now.' using errcode = 'restrict_violation';
  end if;
  return jsonb_build_object('state', f.state, 'tenant', f.tenant_id, 'type', f.bl_type);
end $$;
revoke all on function public.kl_bl_sign_check(uuid, uuid) from public, anon; grant execute on function public.kl_bl_sign_check(uuid, uuid) to authenticated;

-- only the server: the line in the audit trail and the place of the file, together. Answers 'kept', or 'on' when a signed file was there first.
create or replace function public._kl_bl_sign_keep(p_bl uuid, p_signoff uuid, p_user uuid, p_file jsonb) returns text language plpgsql security definer set search_path to 'public' as $$
declare f record; v_name text; v_dir text;
begin
  perform 1 from public.bls where id = p_bl for update;
  select * into f from public._kl_bl_sign_facts(p_bl);
  select p.name into v_name from public.profiles p join public.memberships m on m.user_id = p.id and m.tenant_id = f.tenant_id and m.role = 'admin' where p.id = p_user and p.status = 'Active';
  if not found then raise exception 'Only an Admin puts our signature on a BL.' using errcode = 'insufficient_privilege'; end if;
  if f.state = 'on' then return 'on'; end if;
  if f.state is distinct from 'missing' or not f.same or not exists (select 1 from public.kl_bl_signoffs s where s.id = p_signoff and s.bl_id = p_bl and s.approved_by = p_user and s.stamp = f.stamp and s.bl_type = f.bl_type) then
    raise exception 'This BL was changed after it was approved, so our signature was not put on.' using errcode = 'restrict_violation';
  end if;
  v_dir := f.tenant_id || '/' || p_bl || '/';
  if coalesce(p_file ->> 'path', '') not like v_dir || '%' or coalesce(p_file ->> 'sha256', '') !~ '^[0-9a-f]{64}$' or coalesce(p_file ->> 'plain', '') !~ '^[0-9a-f]{64}$' or coalesce((p_file ->> 'front_sheets')::int, 0) < 1
     or (f.bl_type = 'Original') is distinct from (p_file ->> 'scan_path' is not null)
     or (p_file ->> 'scan_path' is not null and (p_file ->> 'scan_path' not like v_dir || '%' or coalesce(p_file ->> 'scan_sha256', '') !~ '^[0-9a-f]{64}$' or coalesce(p_file ->> 'scan_plain', '') !~ '^[0-9a-f]{64}$')) then
    raise exception 'The signed file is not complete.' using errcode = 'check_violation';
  end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, actor_tenant_id, new_data)
  values (f.tenant_id, 'signing_pins', p_user, 'BL_SIGNED', p_user, 'admin', f.tenant_id, jsonb_build_object('option', 'signed', 'how', 'by approval', 'bl_number', f.bl_number, 'bl_type', f.bl_type, 'bl_id', p_bl, 'booking_id', f.booking_id, 'signoff', p_signoff,
    'scan', p_file ->> 'scan_path' is not null, 'front_sheets', (p_file ->> 'front_sheets')::int, 'signed_by', v_name,
    'sha256_in', p_file ->> 'plain', 'sha256_out', p_file ->> 'sha256') || case when p_file ->> 'scan_path' is null then '{}' else jsonb_build_object('scan_sha256_in', p_file ->> 'scan_plain', 'scan_sha256_out', p_file ->> 'scan_sha256') end); -- the same two fingerprints as signing with the PIN
  update public.kl_bl_signoffs set signed_at = clock_timestamp(), signed_bl_number = f.bl_number, signed_path = p_file ->> 'path', scan_path = p_file ->> 'scan_path', plain_sha256 = p_file ->> 'plain', signed_sha256 = p_file ->> 'sha256',
    scan_plain_sha256 = p_file ->> 'scan_plain', scan_signed_sha256 = p_file ->> 'scan_sha256', front_sheets = (p_file ->> 'front_sheets')::int where id = p_signoff;
  return 'kept';
end $$;
revoke all on function public._kl_bl_sign_keep(uuid, uuid, uuid, jsonb) from public, anon, authenticated; grant execute on function public._kl_bl_sign_keep(uuid, uuid, uuid, jsonb) to service_role;

-- ---------- handing out. The place it answers with opens nothing by itself: only the server reads the bucket.
create or replace function public._kl_bl_may_see() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.is_staff() and not public._portal_fenced() and (public.is_admin() or public.can('kb.documents.view')), false) $$;
revoke all on function public._kl_bl_may_see() from public, anon, authenticated;

create or replace function public.kl_bl_signed_take(p_bl uuid, p_scan boolean default false) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare f record; s public.kl_bl_signoffs%rowtype; v text;
begin
  if not public._kl_bl_may_see() then raise exception 'You do not have access to BLs. Ask an Admin to tick Documents for you.' using errcode = 'insufficient_privilege'; end if;
  select * into f from public._kl_bl_sign_facts(p_bl);
  if f.tenant_id is distinct from public.auth_tenant_id() then raise exception 'That BL does not exist.' using errcode = 'no_data_found'; end if;
  if f.state is distinct from 'on' then raise exception 'There is no signed copy of this BL as it stands now.' using errcode = 'restrict_violation'; end if;
  if f.status not in ('Issued', 'Released') then raise exception 'The signed copy is given once the BL is issued.' using errcode = 'restrict_violation'; end if;
  v := public.bl_sign_problem(f.booking_id, f.bl_number);
  if v is not null then raise exception '%', v using errcode = 'restrict_violation'; end if;
  select * into s from public.kl_bl_signoffs where id = f.signed;
  if p_scan and s.scan_path is null then raise exception 'This BL has no scan copy.' using errcode = 'restrict_violation'; end if;
  insert into public.audit_log (tenant_id, table_name, record_id, action, actor_id, actor_role, new_data)
  values (f.tenant_id, 'kl_bl_signoffs', s.id, 'DOCUMENT_DOWNLOADED', auth.uid(), public.auth_role(), jsonb_build_object('document', 'Signed BL', 'bl_number', f.bl_number, 'bl_type', f.bl_type, 'bl_id', p_bl, 'booking_id', f.booking_id, 'scan', coalesce(p_scan, false)));
  return jsonb_build_object('path', case when p_scan then s.scan_path else s.signed_path end, 'sha256', case when p_scan then s.scan_signed_sha256 else s.signed_sha256 end);
end $$;
revoke all on function public.kl_bl_signed_take(uuid, boolean) from public, anon; grant execute on function public.kl_bl_signed_take(uuid, boolean) to authenticated;

-- what the BL screen says about our signature on each House BL of a booking. No file, no place.
create or replace function public.kl_bl_signatures(p_booking uuid) returns jsonb language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object('on', public.kl_tenant(c.id) and public.feature_on(c.id, 'bl_auto_sign'), 'bls', case when not public._kl_bl_may_see() then '[]' else coalesce((
    select jsonb_agg(jsonb_build_object('bl_id', l.id, 'state', f.state, 'by', s.approved_by_name, 'at', s.signed_at, 'can_put', f.state = 'missing' and f.same and public.is_admin(),
        'moved', f.state = 'missing' and not f.same, 'hold', case when f.state = 'on' and l.status in ('Issued', 'Released') then public.bl_sign_problem(l.booking_id, l.bl_number) end) order by l.created_at)
      from public.bls l cross join lateral public._kl_bl_sign_facts(l.id) f left join public.kl_bl_signoffs s on s.id = f.signed
     where l.booking_id = p_booking and l.tenant_id = c.id and f.state is not null), '[]') end)
    from (select public.auth_tenant_id() id) c $$;
revoke all on function public.kl_bl_signatures(uuid) from public, anon; grant execute on function public.kl_bl_signatures(uuid) to authenticated;

insert into public._functions_before (migration, signature, body) values (3720, '(done)', 'select 1');
notify pgrst, 'reload schema';
