-- 0250 (Kinetic K0 step 1 + K1). APPLIED 7 Dec 2026 on Ameya's yes (as k0_k1_money_lock_and_security).
-- Written 7 Dec 2026. RKS is live: everything here is either Kinetic-only data or a change RKS does not use
-- (booking_charges has no RKS rows; RKS rates live in ff_rate_* and are untouched).
--
-- K0-1. Seema and Capt. Rohit Khurana become Admin on Kinetic Line (they are Admin on RKS only today).
--       Nothing else about K0 changes data: the go-live lists are in K0_GOLIVE_LISTS.md and NOTHING is deleted.
insert into public.memberships (user_id, tenant_id, role)
select u.id, '346b813c-572d-487a-ba55-e800f04753fd'::uuid, 'admin'
from auth.users u
where u.email in ('seema@rks-global.com', 'capt.khurana@kintlog.com')
  and not exists (select 1 from public.memberships m where m.user_id = u.id and m.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd'::uuid);

-- K1-1. Money lock: booking_charges (sell / buy / rebate / rates) is Admin only at the database.
--   Before: every internal role (ops, sales, mnr, documentation, management, finance) could read every row, and ops/sales could write.
--   After:  only an Admin reads or writes the table. Staff read the view booking_charge_lines instead:
--           Admin sees all lines, Accounts (finance) sees SELL lines only (they raise invoices from them, plan default O5),
--           everyone else gets no rows. Buy and rebate lines are never in the view for non-Admins.
drop policy if exists "read booking_charges" on public.booking_charges;
drop policy if exists "write booking_charges" on public.booking_charges;
create policy "admin read booking_charges" on public.booking_charges for select
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));
create policy "admin write booking_charges" on public.booking_charges for all
  using (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()))
  with check (tenant_id = (select public.auth_tenant_id()) and (select public.is_admin()));

create or replace view public.booking_charge_lines with (security_barrier = true) as
select c.id, c.tenant_id, c.booking_id, c.charge_code_id, c.charge_name, c.type, c.amount, c.currency, c.vendor_id, c.item_id
from public.booking_charges c
where c.tenant_id = public.auth_tenant_id()
  and (public.is_admin() or (public.auth_role() = 'finance' and c.type = 'sell'));
revoke all on public.booking_charge_lines from public, anon;
grant select on public.booking_charge_lines to authenticated;

-- K1-4. Role scoping. Sales see only their own NVOCC bookings (plan default O5). A new booking made by a Sales user
--       is stamped with that user as the sales owner, so they never lose sight of it. RKS has no rows in this table.
create policy "k1 sales see own bookings" on public.bookings as restrictive for select
  using ((select public.auth_role()) is distinct from 'sales' or sales_owner_id = (select auth.uid()));
create or replace function public.k1_stamp_sales_owner() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.sales_owner_id is null and auth.uid() is not null and public.auth_role() = 'sales' then new.sales_owner_id := auth.uid(); end if;
  return new;
end $$;
drop trigger if exists k1_stamp_sales_owner on public.bookings;
create trigger k1_stamp_sales_owner before insert on public.bookings for each row execute function public.k1_stamp_sales_owner();
revoke execute on function public.k1_stamp_sales_owner() from public, anon, authenticated;

-- K1-3 (part). The old portal login columns on parties are dropped (Ameya agreed). 2 rows held a username and an 8-character
--       password (test rows: "werwfsf" and "MUNDRA OIL"); nothing in the app reads them (checked: no function, view or policy uses them).
--       Archive first, so nothing is lost.
create schema if not exists test_archive;
create table if not exists test_archive.k1_parties_legacy_login as
  select id, tenant_id, display_name, legacy_username, legacy_password, now() as archived_at from public.parties
  where coalesce(legacy_username, '') <> '' or coalesce(legacy_password, '') <> '';
alter table public.parties drop column if exists legacy_password;
alter table public.parties drop column if exists legacy_username;

-- K1-5. Two-factor for Kinetic Admins: a per-company switch, OFF until go-live (TEST signs in without a phone).
insert into public.security_settings (key, value) values ('mfa_enforced_kinetic_admins', 'false'::jsonb) on conflict (key) do nothing;

-- K1-6. Supabase security warnings.
--   (a) Nine of the 122 functions callable by signed-out visitors are real RPCs: only the three the sign-in page needs stay
--       open to them (resolve_login, login_lock_status, record_login_failure). All other SECURITY DEFINER functions are revoked
--       from PUBLIC/anon and granted to signed-in users and the service role. Trigger functions need no caller grant at all.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig, (p.prorettype = 'trigger'::regtype) as trg, p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prokind = 'f'
      and has_function_privilege('anon', p.oid, 'EXECUTE')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    if r.trg then
      execute format('revoke execute on function %s from public, anon, authenticated', r.sig);
    elsif r.proname in ('resolve_login', 'login_lock_status', 'record_login_failure') then
      null;
    else
      execute format('revoke execute on function %s from public, anon', r.sig);
      execute format('grant execute on function %s to authenticated, service_role', r.sig);
    end if;
  end loop;
end $$;
--   (b) The 19 helper functions with a mutable search path get a fixed one.
do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path to public, pg_temp', r.sig);
  end loop;
end $$;
--   (c) Not done here: leaked-password protection (a dashboard switch for Ameya) and the pg_net extension living in public
--       (Supabase does not allow moving it).
