-- 4067 (kr/120, siddharth, 30 Dec 2026: "factory bond is COMPULSORY for kinetic nvocc import shipments, without the factory bond of a consignee, we cannot releasee the do" and
-- "make sure the factory bond is for that year"). Kinetic NVOCC imports only.
-- 1. factory_bond_add: a factory bond with its year goes into the consignee's customer profile. The file has to show the word bond, that year and the customer's name; an Admin can keep it with a reason.
-- 2. The release rule (3521) asks one more paper for the DO: the consignee's bond of the year. As a paper it cannot be passed, not by an Admin either. Every door of the DO follows:
--    the DO desk, the DO document, the Lifecycle step, the customer portal. The year is that of the day the DO goes out; in December the bond of the next year counts too.
--    A consignee "TO ORDER" is taken from the notify party.
-- After 4066. Undo: 4067_undo.sql. Run before the website.
set local lock_timeout = '5s';
do $once$ begin
  if exists (select 1 from public._functions_before where migration = 4067) then raise exception '4067 has already been run. Nothing was changed.'; end if;
  if not exists (select 1 from public._functions_before where migration = 4066) then raise exception 'Run 4066 first. Nothing was changed.'; end if;
end $once$;
create or replace function pg_temp.swap(p_fn text, p_old text, p_new text) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> 1 then raise exception '% is not as expected (% times) near: %', p_fn, n, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (4067, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create index parties_name_key on public.parties (tenant_id, public.party_name_key(legal_name));
create index party_documents_bond on public.party_documents (party_id, doc_kind) where doc_kind like 'factory_bond:%';

-- the years a bond may be for on a day: that year, and in December the next one too
create function public._bond_years(p_day date) returns int[] language sql immutable set search_path = '' as $f$
  select case when extract(month from p_day) = 12 then array[extract(year from p_day)::int, extract(year from p_day)::int + 1] else array[extract(year from p_day)::int] end
$f$;

-- whose bond a booking needs, for which years, and is it in? No row where none is needed
create function public._kl_bond(p_booking uuid) returns table (name text, party uuid, code text, years int[], got text) language sql stable security definer set search_path = '' as $f$
  with b as (select x.id, x.tenant_id, nullif(btrim(split_part(btrim(case when coalesce(x.consignee_to_order, false) or btrim(coalesce(x.consignee, '')) ~* '^(to\s+(the\s+)?)?order\M' then case when btrim(coalesce(x.notify_party, '')) ~* '^same\s+as' then null else x.notify_party end else x.consignee end, E' \n\r\t'), E'\n', 1)), '') name,
               public._bond_years(public.kl_local_date(coalesce((select max(d.issued_at) from public.kl_delivery_orders d where d.booking_id = x.id and d.voided_at is null), now()))) years
               from public.bookings x where x.id = p_booking and x.module = 'nvocc' and x.direction = 'Import' and public.kl_tenant(x.tenant_id)),
  who as materialized (select distinct coalesce(p.merged_into, p.id) id from b join public.parties p on p.tenant_id = b.tenant_id and public.party_name_key(p.legal_name) = public.party_name_key(b.name)),
  doc as (select d.party_id, d.document_name from b, public.party_documents d where d.party_id in (select id from who) and d.tenant_id = b.tenant_id and not d.from_portal
             and d.doc_kind like 'factory_bond:%' and d.doc_kind = any (select 'factory_bond:' || y from unnest(b.years) y) order by d.doc_kind desc, d.uploaded_at desc limit 1),
  one as (select p.id, p.code from public.parties p where p.id in (select id from who) order by p.id = (select party_id from doc) desc nulls last, p.created_at limit 1)
  select b.name, (select id from one), (select code from one), b.years, (select document_name from doc) from b
$f$;
revoke all on function public._bond_years(date), public._kl_bond(uuid) from public, anon, authenticated;

create function public.kl_bond_state(p_booking uuid) returns jsonb language sql stable security definer set search_path = '' as $f$
  select jsonb_build_object('name', k.name, 'code', k.code, 'years', to_jsonb(k.years), 'got', k.got) from public._kl_bond(p_booking) k
   where exists (select 1 from public.bookings b where b.id = p_booking and b.tenant_id = public.auth_tenant_id()) and public.can_read_nvocc() and not public._portal_fenced()
$f$;
revoke all on function public.kl_bond_state(uuid) from public, anon;
grant execute on function public.kl_bond_state(uuid) to authenticated;

create function public.factory_bond_add(p_party uuid, p_year int, p_path text, p_seen jsonb, p_reason text default null) returns uuid language plpgsql security definer set search_path = '' as $f$
declare v_t uuid := public.auth_tenant_id(); v_me text; v_id uuid; v_not text; v_years int[] := public._bond_years(public.kl_local_date(now()));
begin
  if not public.is_staff() or public._portal_fenced() or not public.master_w('party_documents') then raise exception 'You do not have access to add papers of a customer. Ask an Admin.' using errcode = 'insufficient_privilege'; end if;
  if not public.kl_tenant(v_t) then raise exception 'Factory bonds are kept at Kinetic only.' using errcode = 'restrict_violation'; end if;
  if not exists (select 1 from public.parties p where p.id = p_party and p.tenant_id = v_t and p.merged_into is null) then raise exception 'That customer was not found.' using errcode = 'no_data_found'; end if;
  if p_year is null or not p_year = any (v_years) then raise exception 'The factory bond has to be for %.', array_to_string(v_years, ' or ') using errcode = 'check_violation'; end if;
  if p_path is null or p_path not like p_party::text || '/%' or p_path like '%..%' or not exists (select 1 from storage.objects o where o.bucket_id = 'party-documents' and o.name = p_path) then
    raise exception 'The file did not arrive. Upload it again.' using errcode = 'no_data_found'; end if;
  if exists (select 1 from public.party_documents d where d.storage_path = p_path) then raise exception 'That file is already on this profile.' using errcode = 'unique_violation'; end if;
  v_not := concat_ws(', ', case when (p_seen ->> 'bond')::boolean is not true then 'the word bond' end, case when (p_seen ->> 'year')::boolean is not true then 'the year ' || p_year end, case when (p_seen ->> 'name')::boolean is not true then 'the customer''s name' end);
  if v_not <> '' and not (public.is_admin() and length(btrim(coalesce(p_reason, ''))) >= 3) then
    raise exception 'This file does not show %. Upload the factory bond of this customer for %.', v_not, p_year using errcode = 'check_violation'; end if;
  select coalesce(nullif(btrim(name), ''), email) into v_me from public.profiles where id = auth.uid();
  insert into public.party_documents (tenant_id, party_id, document_name, storage_path, uploaded_by, doc_kind, expires_on, review_note)
  values (v_t, p_party, 'Factory bond ' || p_year, p_path, v_me, 'factory_bond:' || p_year, make_date(p_year, 12, 31), case when v_not <> '' then 'Kept by ' || v_me || ', the file does not show ' || v_not || ': ' || btrim(p_reason) end) returning id into v_id;
  return v_id;
end $f$;
revoke all on function public.factory_bond_add(uuid, int, text, jsonb, text) from public, anon;
grant execute on function public.factory_bond_add(uuid, int, text, jsonb, text) to authenticated;

-- a bond comes in by factory_bond_add only: a row written by a login itself is refused (merging customers and putting a removed paper back run as the owner and stay as they are)
create function public.guard_factory_bond() returns trigger language plpgsql set search_path = '' as $f$
begin
  if current_user in ('authenticated', 'anon') and (new.doc_kind like 'factory_bond%' or tg_op = 'UPDATE' and old.doc_kind like 'factory_bond%') then
    raise exception 'Upload a factory bond under Factory bond in the customer''s profile.' using errcode = 'insufficient_privilege'; end if;
  return new;
end $f$;
revoke all on function public.guard_factory_bond() from public, anon, authenticated;
create trigger a_factory_bond before insert or update on public.party_documents for each row execute function public.guard_factory_bond();

select pg_temp.swap('public._kl_release_rows(uuid)', '    union all -- 3823: detention', $n$    union all -- 4067: the consignee's factory bond of the year
    select 8, 'bond', 'paper', false, true, z.got is not null, 'Factory bond', case when z.got is not null then z.got || ' of ' || z.name || ' is in.' when z.name is null then 'The booking has no consignee, so there is no factory bond to look for. Put the consignee in first.'
             when z.party is null then z.name || ' is not in the customer list, so there is no factory bond. Add them as a customer and upload their factory bond for ' || array_to_string(z.years, ' or ') || '.'
             else 'The factory bond of ' || z.name || ' for ' || array_to_string(z.years, ' or ') || ' is not uploaded. Upload it in their customer profile, under Documents.' end, null, '{}'
      from b cross join lateral public._kl_bond(b.id) z where b.imp
    union all -- 3823: detention$n$);
select pg_temp.swap('public._kl_release_text(uuid,text)', $o$case when count(*) filter (where part = 'paper') > 0 then 'A missing$o$, $n$case when count(*) filter (where part = 'paper' and key <> 'bond') > 0 then 'A missing$n$);
select pg_temp.swap('public._kl_do_problem_portal(uuid)', $o$case when bool_or(key not like 'inv:%' and key not like 'olddet:%' and key <> 'hbl')$o$,
  $n$case when bool_or(key = 'bond') then 'The consignee''s factory bond for this year is needed.' end, case when bool_or(key not like 'inv:%' and key not like 'olddet:%' and key not in ('hbl', 'bond'))$n$);
select pg_temp.swap('public._kl_agent_release(uuid)', $o$b.imp and r.key = 'line_do')$o$, $n$b.imp and r.key in ('line_do', 'bond'))$n$);

insert into public._functions_before (migration, signature, body) values (4067, '(done)', 'select 1');
notify pgrst, 'reload schema';
