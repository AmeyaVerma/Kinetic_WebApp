-- 3402 (F79). RKS only. On an MBL the shipper and consignee are the line's own parties, so the check asks what an MBL can answer: on an import the consignee is
-- RKS, plus every ship, port, weight, package, container and seal check as before. The HBL check is exactly as it was. (The Documents page already compared
-- this way: compareWithBooking and the "RKS is the consignee on import MBLs" rule in src/lib/blCompare.ts.) One bell for each booking, kept up to date, to the
-- documentation people, Siddharth and Ameya; it is read by itself once nothing differs, and the same finding never rings twice. No mail is queued for it, as no
-- mail can leave. Kinetic is untouched.
insert into public._functions_before (migration, signature, body)
select 3402, x, pg_get_functiondef(x::regprocedure) from unnest(array['public.save_bl_check(uuid, jsonb, text)']) x on conflict do nothing;

-- the admins who get it, beside every staff member with the BL check right
create table if not exists public.bl_notice_people (tenant_id uuid not null references public.tenants (id), user_id uuid not null, primary key (tenant_id, user_id));
alter table public.bl_notice_people enable row level security;
revoke all on public.bl_notice_people from public, anon, authenticated;
insert into public.bl_notice_people (tenant_id, user_id) values ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '594349ec-eea9-40e1-82c9-3cf75ec36ac2'),
  ('1aca8f16-a17c-4a99-96a9-a67302d0a430', '03fa248f-d9df-4be8-b43b-8e43d22c40e2') on conflict do nothing;

create or replace function public._bl_bell_for(p_tenant uuid, p_user uuid) returns boolean language sql stable security definer set search_path to 'public' as $function$
  select public.holds_staff(p_user, p_tenant, 'rb.documents.check_bl.use') or exists (select 1 from public.bl_notice_people b where b.tenant_id = p_tenant and b.user_id = p_user) $function$;
revoke all on function public._bl_bell_for(uuid, uuid) from public, anon, authenticated;

-- what the newest HBL and the newest MBL of a booking still disagree on, in one text; null when nothing does
create or replace function public._bl_bell_text(p_ff uuid) returns text language sql stable security definer set search_path to 'public' as $function$
  with live as (select distinct on (f.slot) f.slot, f.id from public.ff_doc_files f where f.ff_shipment_id = p_ff and f.slot in ('HBL', 'MBL') and f.deleted_at is null and f.status <> 'Superseded' order by f.slot, f.version desc),
       chk as (select l.slot, c.results, c.status from live l cross join lateral (select x.results, case when x.confirmed_at is null then x.status end as status from public.bl_checks x where x.doc_file_id = l.id and x.slot = l.slot order by x.created_at desc limit 1) c),
       t as (select k.slot, (select string_agg(x ->> 'label', ', ') from jsonb_array_elements(k.results) x where x ->> 'status' = 'differs'
                                or (x ->> 'field' in ('delivery_agent', 'origin_agent') and x ->> 'status' <> 'match')) as what from chk k where k.status = 'mismatch')
  select 'Check ' || string_agg('on the ' || slot || ': ' || what, '; ' order by slot) || '.' from t where what is not null $function$;
revoke all on function public._bl_bell_text(uuid) from public, anon, authenticated;

create or replace function public._bl_bell(p_tenant uuid, p_ff uuid, p_ref text) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_body text := public._bl_bell_text(p_ff); v_link text := '/freight/' || p_ff || '?tab=documents'; v_title text := 'BL check: ' || coalesce(p_ref, '') || ' differs from the booking'; u uuid; n record;
begin
  if v_body is null then
    update public.notifications set read_at = now() where tenant_id = p_tenant and type = 'bl_check' and link = v_link and read_at is null;
    return;
  end if;
  for u in select m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
            where m.tenant_id = p_tenant and coalesce(p.status, 'Active') = 'Active' and public._bl_bell_for(p_tenant, m.user_id) loop
    select id, body, title, read_at into n from public.notifications where tenant_id = p_tenant and user_id = u and type = 'bl_check' and link = v_link order by created_at desc limit 1;
    if not found or (n.read_at is not null and (n.body, n.title) is distinct from (v_body, v_title)) then
      insert into public.notifications (tenant_id, user_id, type, title, body, link) values (p_tenant, u, 'bl_check', v_title, v_body, v_link);
    elsif n.read_at is null and (n.body, n.title) is distinct from (v_body, v_title) then
      update public.notifications set title = v_title, body = v_body, created_at = now() where id = n.id;
    end if;
  end loop;
end $function$;
revoke all on function public._bl_bell(uuid, uuid, text) from public, anon, authenticated;

-- the same without ringing: when a BL is moved or taken off, an unread bell says what still differs, or is read when nothing does
-- or when it stands with somebody who no longer gets it
create or replace function public._bl_bell_refresh(p_tenant uuid, p_ff uuid) returns void language plpgsql security definer set search_path to 'public' as $function$
declare v_body text := public._bl_bell_text(p_ff); v_link text := '/freight/' || p_ff || '?tab=documents'; n record;
begin
  for n in select x.id, x.user_id, row_number() over (partition by x.user_id order by x.created_at desc, x.id) as rn from public.notifications x
            where x.tenant_id = p_tenant and x.type = 'bl_check' and x.link = v_link and x.read_at is null loop
    if v_body is null or n.rn > 1 or not public._bl_bell_for(p_tenant, n.user_id) then update public.notifications set read_at = now() where id = n.id;
    else update public.notifications set body = v_body, title = 'BL check: ' || coalesce((select ref from public.ff_shipments where id = p_ff), '') || ' differs from the booking' where id = n.id; end if;
  end loop;
end $function$;
revoke all on function public._bl_bell_refresh(uuid, uuid) from public, anon, authenticated;

create or replace function public.tg_bl_file_moved() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.is_rks_tenant(new.tenant_id) then perform public._bl_bell_refresh(new.tenant_id, new.ff_shipment_id); end if;
  return null;
exception when others then return null; -- a bell never stops the file
end $function$;
revoke all on function public.tg_bl_file_moved() from public, anon, authenticated;
drop trigger if exists zz_bl_file_moved on public.ff_doc_files;
create trigger zz_bl_file_moved after update of slot, deleted_at on public.ff_doc_files for each row
  when ((new.slot is distinct from old.slot or new.deleted_at is distinct from old.deleted_at) and (old.slot in ('HBL', 'MBL') or new.slot in ('HBL', 'MBL')))
  execute function public.tg_bl_file_moved();
-- a difference that a person has confirmed with a reason is no longer asked about
create or replace function public.tg_bl_check_confirmed() returns trigger language plpgsql security definer set search_path to 'public' as $function$
begin
  if public.is_rks_tenant(new.tenant_id) then perform public._bl_bell_refresh(new.tenant_id, new.ff_shipment_id); end if;
  return null;
exception when others then return null;
end $function$;
revoke all on function public.tg_bl_check_confirmed() from public, anon, authenticated;
drop trigger if exists zz_bl_check_confirmed on public.bl_checks;
create trigger zz_bl_check_confirmed after update of confirmed_at on public.bl_checks for each row when (new.confirmed_at is distinct from old.confirmed_at) execute function public.tg_bl_check_confirmed();

do $x$
declare d text := pg_get_functiondef('public.save_bl_check(uuid, jsonb, text)'::regprocedure); e text[];
begin
  foreach e slice 1 in array array[
    ['v_rule boolean; v_agent_txt text;', 'v_rule boolean; v_agent_txt text; v_mbl boolean;'],
    ['  v_rule := s.booking_type in (''Import'', ''Export'');',
     '  v_mbl := f.slot = ''MBL'' and public.is_rks_tenant(f.tenant_id); -- 3402: the parties of an MBL are the line''s, not the booking''s
  v_rule := s.booking_type in (''Import'', ''Export'') and not (v_mbl and s.booking_type = ''Export'');'],
    ['''vessel'', ''pol'', ''pod''] loop', '''vessel'', ''pol'', ''pod''] loop
    continue when v_mbl and v_label in (''shipper'', ''consignee'', ''notify_party'');'],
    ['v_agent_txt := case when s.booking_type', 'v_agent_txt := case when v_mbl then p_read ->> ''consignee'' when s.booking_type'],
    ['jsonb_build_object(''field'', case when s.booking_type', 'jsonb_build_object(''field'', case when v_mbl then ''consignee'' when s.booking_type'],
    ['      ''label'', case when s.booking_type', '      ''label'', case when v_mbl then ''Consignee (must be RKS Global Logistics)'' when s.booking_type'],
    ['(v_rule and v_agent is not true) then ''mismatch''', '(v_rule and not v_mbl and v_agent is not true) then ''mismatch'''],
    ['  if v_status = ''mismatch'' and coalesce(', '  if public.is_rks_tenant(f.tenant_id) then
    if coalesce(current_setting(''app.bl_quiet'', true), '''') <> ''1'' or public._bl_bell_text(s.id) is null then perform public._bl_bell(f.tenant_id, s.id, s.ref); end if;
  elsif v_status = ''mismatch'' and coalesce(']
  ] loop
    if length(d) - length(replace(d, e[1], '')) <> length(e[1]) then raise exception '3402: save_bl_check is not as expected near: %', left(e[1], 60); end if;
    d := replace(d, e[1], e[2]);
  end loop;
  execute d;
end $x$;
