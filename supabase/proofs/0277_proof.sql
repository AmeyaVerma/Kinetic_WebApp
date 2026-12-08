-- name: 0277_proof
-- Proof for 0277, rolled back: migration body first, then Admin / Chitra (documentation) / Finance (Chitra switched inside the test).

-- A ----------------------------------------------------------------------------------------------------------------------------------
alter table public.cfs
  add column if not exists operator text,
  add column if not exists mail_to text,
  add column if not exists mail_cc text,
  add column if not exists contact_names text,
  add column if not exists mail_body text;

create or replace function public.job_order_default_body() returns text
language sql immutable as $$
  select E'Dear Team,\n\nWe are nominating - {CFS short code} - {count} x {size}'' container.\n\n{CFS contact names} - The cargo weight are mentioned in the attached BL.\n\nPlease do the needful ...\n\nRegards,\n{sender name}\nContact No. {sender phone}\nRKS GLOBAL LOGISTICS PVT LTD\nCrescent Business Square, Office No.1009,\n10th floor, Kherani Road, Saki Naka, Mumbai- 400076, India.'
$$;

update public.cfs
   set code = coalesce(code, 'MSWC'),
       mail_to = coalesce(mail_to, 'doc@fedrexterminals.in; accounts@fedrexterminals.in'),
       mail_cc = coalesce(mail_cc, 'capt.khurana@fedrexterminals.in; seema@rks-global.com; pricing@rks-global.com'),
       contact_names = coalesce(contact_names, 'Sandesh / Praful / Akshay'),
       mail_body = coalesce(mail_body, public.job_order_default_body())
 where id = '2b945254-b0da-4f28-962d-0d8264545e00' and name = 'FEDREX-MSWC'
   and not exists (select 1 from public.cfs x where x.code = 'MSWC' and x.id <> '2b945254-b0da-4f28-962d-0d8264545e00');

create or replace function public.set_cfs_mail(p_id uuid, p_code text, p_operator text, p_to text, p_cc text, p_contacts text, p_body text) returns void
language plpgsql security definer set search_path to 'public' as $$
declare v_ten uuid := public.auth_tenant_id();
begin
  if public.auth_role() <> 'admin' then raise exception 'Only an Admin can change the job order mail settings.' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.cfs where id = p_id and tenant_id = v_ten) then raise exception 'That CFS is not in this company.' using errcode = 'no_data_found'; end if;
  if coalesce(trim(p_code), '') <> '' and exists (select 1 from public.cfs where code = trim(p_code) and id <> p_id) then raise exception 'Another CFS already has the short code %.', trim(p_code) using errcode = 'unique_violation'; end if;
  update public.cfs set code = nullif(trim(p_code), ''), operator = nullif(trim(p_operator), ''), mail_to = nullif(trim(p_to), ''), mail_cc = nullif(trim(p_cc), ''),
         contact_names = nullif(trim(p_contacts), ''), mail_body = nullif(p_body, '') where id = p_id;
end $$;

-- B ----------------------------------------------------------------------------------------------------------------------------------
create table if not exists public.ff_mails (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  ff_shipment_id uuid not null references public.ff_shipments(id) on delete cascade,
  kind text not null default 'job_order' check (kind in ('job_order')),
  cfs_id uuid,
  cfs_name text,
  container_count integer,
  to_addrs text not null,
  cc_addrs text,
  subject text not null,
  body text not null,
  attachments jsonb not null default '[]'::jsonb,
  sender_id uuid,
  sender_name text,
  sent_via text not null check (sent_via in ('Microsoft 365', 'Outlook')),
  revised boolean not null default false,
  sent_at timestamptz not null default now()
);
create index if not exists ff_mails_ship on public.ff_mails (ff_shipment_id, sent_at desc);
alter table public.ff_mails enable row level security;
revoke all on public.ff_mails from anon, authenticated;
grant select on public.ff_mails to authenticated;
drop policy if exists "read booking mails" on public.ff_mails;
create policy "read booking mails" on public.ff_mails for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.auth_role()) in ('admin', 'ops', 'documentation'));
drop trigger if exists ff_mails_audit on public.ff_mails;
create trigger ff_mails_audit after insert or update or delete on public.ff_mails for each row execute function public.audit_row_change();

-- C ----------------------------------------------------------------------------------------------------------------------------------
create or replace function public.record_job_order_mail(p_ff uuid, p_cfs uuid, p_to text, p_cc text, p_subject text, p_body text, p_attachments jsonb, p_via text, p_revised boolean) returns uuid
language plpgsql security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; v_me text; v_cfs text; v_id uuid; v_n int; v_now timestamptz := now(); v_today date := (now() at time zone 'Asia/Kolkata')::date; v_ticked boolean;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then raise exception 'Only Operations, Documentation and Admin can send a job order.' using errcode = 'insufficient_privilege'; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id() and deleted_at is null;
  if not found then raise exception 'That booking does not exist.' using errcode = 'no_data_found'; end if;
  if s.booking_type is distinct from 'Import' then raise exception 'A job order belongs to an Import booking.' using errcode = 'restrict_violation'; end if;
  if coalesce(trim(p_to), '') = '' or coalesce(trim(p_subject), '') = '' or coalesce(trim(p_body), '') = '' then raise exception 'The mail needs a recipient, a subject and a body.' using errcode = 'check_violation'; end if;
  if p_via not in ('Microsoft 365', 'Outlook') then raise exception 'Unknown way of sending.' using errcode = 'check_violation'; end if;
  select name into v_me from public.profiles where id = auth.uid();
  select coalesce(c.code, c.name) into v_cfs from public.cfs c where c.id = p_cfs and c.tenant_id = s.tenant_id;
  select count(*) into v_n from public.ff_containers where ff_shipment_id = p_ff;
  insert into public.ff_mails (tenant_id, ff_shipment_id, cfs_id, cfs_name, container_count, to_addrs, cc_addrs, subject, body, attachments, sender_id, sender_name, sent_via, revised, sent_at)
  values (s.tenant_id, p_ff, p_cfs, v_cfs, v_n, trim(p_to), nullif(trim(coalesce(p_cc, '')), ''), trim(p_subject), p_body, coalesce(p_attachments, '[]'::jsonb), auth.uid(), v_me, p_via, coalesce(p_revised, false), v_now)
  returning id into v_id;
  select exists (select 1 from public.ff_lifecycle_ticks t join public.ff_steps_raw(p_ff) st on st.id = t.step_id where t.ff_shipment_id = p_ff and st.code = 'imp_job_order' and t.unticked_at is null) into v_ticked;
  if not v_ticked then perform public.ff_auto_tick(p_ff, 'imp_job_order', v_today, coalesce(v_me, 'Staff')); end if;
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, step_date, note, updated_by_name)
  values (s.tenant_id, p_ff, 'imp_job_order', v_today, format('Sent %s by %s to %s', to_char(v_now at time zone 'Asia/Kolkata', 'DD-Mon-YYYY HH24:MI'), coalesce(v_me, 'staff'), coalesce(v_cfs, 'the CFS')), coalesce(v_me, 'Staff'))
  on conflict (ff_shipment_id, step_code) do update set note = excluded.note, version = public.ff_step_dates.version + 1, updated_at = now(), updated_by_name = excluded.updated_by_name,
    step_date = coalesce(public.ff_step_dates.step_date, excluded.step_date);
  return v_id;
end $$;

-- D ----------------------------------------------------------------------------------------------------------------------------------
create or replace function public.job_order_status(p_ff uuid) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare s public.ff_shipments%rowtype; m public.ff_mails%rowtype; v_n int;
begin
  if public.auth_role() not in ('admin', 'ops', 'documentation') then return null; end if;
  select * into s from public.ff_shipments where id = p_ff and tenant_id = public.auth_tenant_id();
  if not found then return null; end if;
  select * into m from public.ff_mails where ff_shipment_id = p_ff and kind = 'job_order' order by sent_at desc limit 1;
  if not found then return jsonb_build_object('sent', false); end if;
  select count(*) into v_n from public.ff_containers where ff_shipment_id = p_ff;
  return jsonb_build_object('sent', true, 'sent_at', m.sent_at, 'sent_by', m.sender_name, 'cfs_id', m.cfs_id, 'cfs_name', m.cfs_name, 'containers', m.container_count,
    'now_cfs_id', s.cfs_id, 'now_containers', v_n, 'changed', (m.cfs_id is distinct from s.cfs_id) or (coalesce(m.container_count, 0) <> v_n));
end $$;

-- E ----------------------------------------------------------------------------------------------------------------------------------
create or replace function public.ff_cha_to_step() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if new.booking_type is distinct from 'Import' or coalesce(trim(new.cha_name), '') = '' or new.cha_name is not distinct from old.cha_name then return null; end if;
  insert into public.ff_step_dates (tenant_id, ff_shipment_id, step_code, party, source, updated_by_name)
  values (new.tenant_id, new.id, 'imp_cha', new.cha_name, 'Shipment details', 'Shipment details')
  on conflict (ff_shipment_id, step_code) do update set party = excluded.party, version = public.ff_step_dates.version + 1, updated_at = now()
    where public.ff_step_dates.party is distinct from excluded.party;
  return null;
end $$;
drop trigger if exists zz_cha_to_step on public.ff_shipments;
create trigger zz_cha_to_step after update of cha_name, cha_id on public.ff_shipments for each row execute function public.ff_cha_to_step();

create or replace function public.ff_step_to_cha() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare v_cha uuid;
begin
  if new.step_code <> 'imp_cha' or coalesce(trim(new.party), '') = '' then return null; end if;
  select c.id into v_cha from public.chas c where c.tenant_id = new.tenant_id and lower(c.name) = lower(trim(new.party)) limit 1;
  update public.ff_shipments set cha_name = trim(new.party), cha_id = v_cha
   where id = new.ff_shipment_id and booking_type = 'Import' and (cha_name is distinct from trim(new.party) or cha_id is distinct from v_cha);
  return null;
end $$;
drop trigger if exists zz_step_to_cha on public.ff_step_dates;
create trigger zz_step_to_cha after insert or update of party on public.ff_step_dates for each row execute function public.ff_step_to_cha();

do $$
declare f text;
begin
  foreach f in array array['job_order_default_body()', 'set_cfs_mail(uuid,text,text,text,text,text,text)', 'record_job_order_mail(uuid,uuid,text,text,text,text,jsonb,text,boolean)', 'job_order_status(uuid)', 'ff_cha_to_step()', 'ff_step_to_cha()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end $$;

do $t$
declare out text := ''; t uuid := '1aca8f16-a17c-4a99-96a9-a67302d0a430'; b uuid; r jsonb; n int; v text; mid uuid; d1 date; d2 date;
  kam text := '{"sub":"594349ec-eea9-40e1-82c9-3cf75ec36ac2","role":"authenticated"}';
  chi text := '{"sub":"0137b53c-1264-43df-82ca-938a564fc977","role":"authenticated"}';
  chiid uuid := '0137b53c-1264-43df-82ca-938a564fc977'; cfsid uuid := '2b945254-b0da-4f28-962d-0d8264545e00';
begin
  select id into b from public.ff_shipments where booking_type = 'Import' and is_test = false and deleted_at is null and tenant_id = t and cfs_id = cfsid and coalesce(lc_closed, false) = false order by ref limit 1;
  out := out || chr(10) || '0 seed: ' || (select c.code || ' | ' || c.mail_to || ' | ' || c.mail_cc || ' | ' || c.contact_names from public.cfs c where c.id = cfsid);
  -- 1. Admin sets mail settings; Chitra cannot
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  perform public.set_cfs_mail(cfsid, 'MSWC', 'Fedrex', 'doc@fedrexterminals.in; accounts@fedrexterminals.in', 'seema@rks-global.com', 'Sandesh / Praful / Akshay', public.job_order_default_body());
  out := out || chr(10) || '1a admin saved CFS mail settings';
  perform set_config('request.jwt.claims', chi, true);
  begin perform public.set_cfs_mail(cfsid, 'X', null, null, null, null, null); out := out || chr(10) || '1b Chitra set_cfs_mail: ALLOWED (wrong)'; exception when others then out := out || chr(10) || '1b Chitra set_cfs_mail refused: ' || sqlerrm; end;
  -- 2. before: nothing sent
  r := public.job_order_status(b); out := out || chr(10) || '2 before: ' || r::text;
  -- 3. Chitra records the mail
  mid := public.record_job_order_mail(b, cfsid, 'doc@fedrexterminals.in', 'seema@rks-global.com', 'JOB ORDER FOR TEST VOY - T1 //1X20''CONT//B/L NO. X//ETA ; 14.12.2026', 'Dear Team', '[{"slot":"MBL","name":"mbl.pdf","draft":false}]'::jsonb, 'Outlook', false);
  select step_date, note into d1, v from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_job_order';
  out := out || chr(10) || '3 sent: step date=' || d1 || ' note=' || v;
  select count(*) into n from public.ff_lifecycle_ticks t2 join public.lifecycle_steps st on st.id = t2.step_id where t2.ff_shipment_id = b and st.code = 'imp_job_order' and t2.unticked_at is null;
  out := out || chr(10) || '3b active ticks on step 7=' || n;
  r := public.job_order_status(b); out := out || chr(10) || '3c status: ' || r::text;
  -- 4. a container added after sending: revised prompt
  reset role; perform set_config('request.jwt.claims', '', true);
  set local session_replication_role = replica;
  insert into public.ff_containers (tenant_id, ff_shipment_id, container_no) values (t, b, 'TEST0000001');
  set local session_replication_role = origin;
  set local role authenticated; perform set_config('request.jwt.claims', chi, true);
  r := public.job_order_status(b); out := out || chr(10) || '4 after a container change: changed=' || (r->>'changed');
  -- 5. second mail does not move the date or tick twice
  perform public.record_job_order_mail(b, cfsid, 'doc@fedrexterminals.in', null, 'REVISED JOB ORDER FOR TEST', 'Dear Team', '[]'::jsonb, 'Outlook', true);
  select step_date into d2 from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_job_order';
  select count(*) into n from public.ff_mails where ff_shipment_id = b; out := out || chr(10) || '5 two mails=' || n || ', step date unchanged=' || (d1 = d2);
  select count(*) into n from public.ff_lifecycle_ticks t2 join public.lifecycle_steps st on st.id = t2.step_id where t2.ff_shipment_id = b and st.code = 'imp_job_order' and t2.unticked_at is null;
  out := out || chr(10) || '5b active ticks on step 7=' || n;
  -- 6. empty recipient refused
  begin perform public.record_job_order_mail(b, cfsid, '', null, 's', 'b', '[]'::jsonb, 'Outlook', false); out := out || chr(10) || '6 empty recipient: ALLOWED (wrong)'; exception when others then out := out || chr(10) || '6 empty recipient refused: ' || sqlerrm; end;
  -- 7. Finance (Chitra switched to Finance inside this test) cannot send and sees no mails
  reset role; perform set_config('request.jwt.claims', '', true);
  update public.memberships set role = 'finance' where user_id = chiid and tenant_id = t; update public.profiles set role = 'finance' where id = chiid;
  set local role authenticated; perform set_config('request.jwt.claims', chi, true);
  begin perform public.record_job_order_mail(b, cfsid, 'a@b.c', null, 's', 'b', '[]'::jsonb, 'Outlook', false); out := out || chr(10) || '7a finance send: ALLOWED (wrong)'; exception when others then out := out || chr(10) || '7a finance send refused: ' || sqlerrm; end;
  select count(*) into n from public.ff_mails; out := out || chr(10) || '7b finance sees mails=' || n;
  reset role; perform set_config('request.jwt.claims', '', true);
  update public.memberships set role = 'documentation' where user_id = chiid and tenant_id = t; update public.profiles set role = 'documentation' where id = chiid;
  -- 8. CHA two-way
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  reset role; perform set_config('request.jwt.claims', '', true);
  update public.ff_shipments set cha_name = 'ICC', cha_id = (select id from public.chas where name = 'ICC' and tenant_id = t) where id = b;
  out := out || chr(10) || '8a shipment CHA ICC -> step 11 party=' || coalesce((select party from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_cha'), 'NULL');
  set local role authenticated; perform set_config('request.jwt.claims', kam, true);
  perform public.save_ff_step(b, 'imp_cha', null, null, (select version from public.ff_step_dates where ff_shipment_id = b and step_code = 'imp_cha'), '{"party":"ARVISHA GLOBAL"}'::jsonb);
  reset role;
  out := out || chr(10) || '8b step 11 ARVISHA GLOBAL -> shipment CHA=' || (select cha_name || ' / id matches=' || (cha_id = (select id from public.chas where name = 'ARVISHA GLOBAL' and tenant_id = t))::text from public.ff_shipments where id = b);
  raise exception 'PROOF_RESULT:%', out;
end $t$;
