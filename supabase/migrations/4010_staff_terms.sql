-- 4010 (kr/028): staff terms. Each person ticks them at the next sign-in after they are set, and again after each change. Every text and every tick is kept as it was.
--   staff_terms              each text a company has had; the newest one counts
--   staff_terms_acceptances  one row for each tick: who, which text, when, from which address and device. Neither table can be changed or emptied, only added to.
-- RKS and Kinetic start with the text Siddharth approved on 27 Dec 2026, each with its own name. A company without a text asks nobody.
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $once$ begin if exists (select 1 from public._functions_before where migration = 4010) then raise exception '4010 has already been run. Nothing was changed.'; end if; end $once$;

create table public.staff_terms (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), no int not null, body text not null check (length(btrim(body)) between 20 and 20000),
  hash text not null, set_at timestamptz not null default now(), set_by uuid, set_by_name text, unique (tenant_id, no));
create table public.staff_terms_acceptances (
  id uuid primary key default gen_random_uuid(), tenant_id uuid not null references public.tenants(id), terms_id uuid not null references public.staff_terms(id), user_id uuid not null,
  person_name text, hash text not null, accepted_at timestamptz not null default now(), ip text, device text, unique (terms_id, user_id));
create index staff_terms_acceptances_tenant on public.staff_terms_acceptances (tenant_id, accepted_at desc);
alter table public.staff_terms enable row level security;
alter table public.staff_terms_acceptances enable row level security;
revoke all on public.staff_terms, public.staff_terms_acceptances from public, anon, authenticated;
grant select, insert on public.staff_terms, public.staff_terms_acceptances to service_role;
revoke update, delete, truncate on public.staff_terms, public.staff_terms_acceptances from service_role;

create function public._staff_terms_kept() returns trigger language plpgsql set search_path to 'public' as $$
begin raise exception 'The staff terms and who accepted them are a record. They are only added to.' using errcode = 'insufficient_privilege'; end $$;
create trigger staff_terms_kept before update or delete on public.staff_terms for each row execute function public._staff_terms_kept();
create trigger staff_terms_kept_all before truncate on public.staff_terms for each statement execute function public._staff_terms_kept();
create trigger staff_terms_kept before update or delete on public.staff_terms_acceptances for each row execute function public._staff_terms_kept();
create trigger staff_terms_kept_all before truncate on public.staff_terms_acceptances for each statement execute function public._staff_terms_kept();

-- what this person has to accept. A sign-in from before the text was set goes on undisturbed; the next one asks.
create function public.staff_terms_status() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v public.staff_terms; v_t uuid := public.auth_tenant_id(); v_s text := auth.jwt() ->> 'session_id';
begin
  if auth.uid() is null or v_t is null or public.portal_kind() is not null then return jsonb_build_object('ask', false); end if;
  select * into v from public.staff_terms where tenant_id = v_t order by no desc limit 1;
  if v.id is null or exists (select 1 from public.staff_terms_acceptances where terms_id = v.id and user_id = auth.uid()) then return jsonb_build_object('ask', false); end if;
  if v_s ~* '^[0-9a-f-]{36}$' and exists (select 1 from auth.sessions s where s.id = v_s::uuid and s.user_id = auth.uid() and s.created_at < v.set_at) then return jsonb_build_object('ask', false); end if;
  return jsonb_build_object('ask', true, 'id', v.id, 'body', v.body, 'changed', exists (select 1 from public.staff_terms_acceptances where tenant_id = v_t and user_id = auth.uid()));
end $$;

create function public.accept_staff_terms(p_id uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare v public.staff_terms; v_t uuid := public.auth_tenant_id(); v_h json := coalesce(nullif(current_setting('request.headers', true), '')::json, '{}'::json);
begin
  if auth.uid() is null or v_t is null or public.portal_kind() is not null then raise exception 'Only staff accept these terms.' using errcode = 'insufficient_privilege'; end if;
  select * into v from public.staff_terms where tenant_id = v_t order by no desc limit 1;
  if v.id is null or v.id is distinct from p_id then raise exception 'The terms have changed. Read them again.' using errcode = 'restrict_violation'; end if;
  insert into public.staff_terms_acceptances (tenant_id, terms_id, user_id, person_name, hash, ip, device)
  values (v_t, v.id, auth.uid(), (select name from public.profiles where id = auth.uid()), v.hash,
    nullif(btrim(split_part(coalesce(v_h ->> 'x-forwarded-for', v_h ->> 'cf-connecting-ip', ''), ',', 1)), ''), left(v_h ->> 'user-agent', 300))
  on conflict (terms_id, user_id) do nothing;
end $$;

create function public.set_staff_terms(p_text text) returns void language plpgsql security definer set search_path to 'public' as $$
declare v_t uuid := public.auth_tenant_id(); v_body text := btrim(replace(coalesce(p_text, ''), E'\r', '')); v_last public.staff_terms;
begin
  if v_t is null or not public.is_admin() or public.portal_kind() is not null then raise exception 'Only an Admin can change the staff terms.' using errcode = 'insufficient_privilege'; end if;
  if length(v_body) not between 20 and 20000 then raise exception 'Write the terms, 20,000 letters at most.' using errcode = 'check_violation'; end if;
  perform pg_advisory_xact_lock(hashtext('staff_terms' || v_t::text));
  select * into v_last from public.staff_terms where tenant_id = v_t order by no desc limit 1;
  if v_last.body = v_body then raise exception 'Nothing is changed in the text.' using errcode = 'check_violation'; end if;
  insert into public.staff_terms (tenant_id, no, body, hash, set_by, set_by_name)
  values (v_t, coalesce(v_last.no, 0) + 1, v_body, encode(sha256(convert_to(v_body, 'UTF8')), 'hex'), auth.uid(), (select name from public.profiles where id = auth.uid()));
end $$;

-- the Admin's page: the text, who has accepted it and who has not, and every earlier tick
create function public.staff_terms_overview() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare v public.staff_terms; v_t uuid := public.auth_tenant_id();
begin
  if v_t is null or not public.is_admin() or public.portal_kind() is not null then raise exception 'Only an Admin can see this.' using errcode = 'insufficient_privilege'; end if;
  select * into v from public.staff_terms where tenant_id = v_t order by no desc limit 1;
  return jsonb_build_object('no', v.no, 'body', v.body, 'set_at', v.set_at, 'set_by', v.set_by_name,
    'people', (select coalesce(jsonb_agg(jsonb_build_object('name', p.name, 'accepted_at', a.accepted_at, 'ip', a.ip, 'device', a.device) order by a.accepted_at is not null, p.name), '[]')
      from public.memberships m join public.profiles p on p.id = m.user_id left join public.staff_terms_acceptances a on a.terms_id = v.id and a.user_id = m.user_id
      where m.tenant_id = v_t and (p.status = 'Active' or a.id is not null)),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('name', a.person_name, 'no', s.no, 'hash', a.hash, 'accepted_at', a.accepted_at, 'ip', a.ip, 'device', a.device) order by a.accepted_at desc), '[]')
      from public.staff_terms_acceptances a join public.staff_terms s on s.id = a.terms_id where a.tenant_id = v_t));
end $$;

insert into public.staff_terms (tenant_id, no, body, hash, set_by_name)
select t.id, 1, x.body, encode(sha256(convert_to(x.body, 'UTF8')), 'hex'), 'Approved by Siddharth Singh'
from (values ('rks', 'RKS Global Logistics Private Limited'), ('kinetic', 'Kinetic International Logistics Pvt. Ltd.')) c (code, name) join public.tenants t on t.portal_code = c.code
cross join lateral (select replace($terms$ShippingDesk: staff terms of use

By signing in, you agree to the following:

1. Your login is yours alone. Don't share your username, password or sign-in code, or let anyone work under your login. You're responsible for everything done under it.

2. Work use only. Use ShippingDesk only for [Company]'s work, and only for the parts your role allows. Don't try to open screens, records or companies you haven't been given access to.

3. Confidential information. Customer, agent, vendor, rate, invoice, shipment and staff information is confidential. Don't copy, download, photograph, forward or share it outside [Company], except as your work requires (for example sending documents to the customer or the shipping line on a shipment).

4. Personal data. Handle people's names, phone numbers, emails, KYC papers and staff records carefully and only for the purpose they were given. Follow [Company]'s privacy policy.

5. Accuracy. Enter data truthfully and correctly. Don't change, back-date or delete records to hide a mistake. Correct it and add a note.

6. Everything is recorded. Sign-ins, changes, downloads and approvals are logged with your name and time, and may be reviewed.

7. Report problems at once. Tell your manager and the Admin immediately if you suspect your login is compromised, you see data you shouldn't, you sent something to the wrong person, or you notice anything unusual.

8. Devices. Don't sign in on shared or public computers without signing out afterwards. Lock your screen when you step away.

9. Leaving or changing role. Access is removed or changed when your job changes or ends. Confidentiality continues after you leave.

10. Breaking these terms can lead to loss of access and disciplinary action under your employment terms, and where the law applies, further action.

11. Changes. These terms may be updated. You'll be asked to accept the new version at your next sign-in.$terms$, '[Company]', c.name) as body) x;

revoke all on function public._staff_terms_kept(), public.staff_terms_status(), public.accept_staff_terms(uuid), public.set_staff_terms(text), public.staff_terms_overview() from public, anon, authenticated;
grant execute on function public.staff_terms_status(), public.accept_staff_terms(uuid), public.set_staff_terms(text), public.staff_terms_overview() to authenticated;
insert into public._functions_before (migration, signature, body) values (4010, '(done)', 'select 1');
notify pgrst, 'reload schema';
