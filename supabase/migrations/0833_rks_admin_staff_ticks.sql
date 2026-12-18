-- 0833 — M5 / #29–34 / #161 / #165 / #184: RKS becomes Admin + Staff with per-person ticks.
-- Approved by Ameya on 12 Dec ("Yes, as proposed"), list in Kinetic_Docs\Master PDFs\RKS\plan\M5_ACCESS_BEFORE_AFTER.md.
-- RKS only. Kinetic and Fedrex are not changed.
--
-- 1. On RKS a tick on an Admin-only item no longer works for staff (access_new + my_access). Before, the
--    Admin-only flag was ignored, which is how staff reached Vendor bills (#161).
-- 2. These RKS items become Admin-only: exchange-rate entry (#165), Home money cards, booking discount
--    request, detention waiver request, agent charge change request + its approval type (#184), purchase
--    bills / payables (#161), Zoho controls on invoices, override the release rule, and the Settings items
--    invoice identity, Zoho connection, maintenance mode, financial-year close.
-- 3. Chitra Lad: the 5 removed ticks go (vendor bills see + mark paid, exchange-rate entry, Home money
--    cards, booking discount request; she had 4 of them): 111 -> 107.
-- 4. Dhananjay and Sudarshan Birwedkar get Chitra's 107; Sudarshan also gets the invoice-side ticks.
-- 5. The five non-Admin RKS roles (Documentation, Ops / MNR, Accounts, Sales, Read-only), their grants and
--    who held them are removed (kept in backup tables m5_backup_0833_*). The roles were not enforced.
-- Lifecycle money steps (#162: Rates set, Zoho push, Agent SOA) are step-level and handled separately.

-- 1 -------------------------------------------------------------------------------------------
create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text)
 returns boolean language plpgsql stable security definer set search_path to 'public'
as $function$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  -- 0833: on RKS an Admin-only item is never open to staff, ticked or not
  if public.is_rks_tenant(p_ten) and exists (select 1 from public.access_items i where i.key = p_key and i.company_id = p_ten and i.admin_only) then return false; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $function$;

create or replace function public.my_access()
 returns table(key text) language sql stable security definer set search_path to 'public'
as $function$
  with me as (select auth.uid() as uid, public.auth_tenant_id() as ten, public.auth_role() as role),
  mine as (select g.key from public.access_grants g, me where g.tenant_id = me.ten and g.user_id = me.uid)
  select c.key from public.access_catalogue c, me
   where me.uid is not null and me.role is not null and me.role not in ('customer', 'agent')
     and (me.role = 'admin'
          or (c.key in (select key from mine) and (c.requires is null or c.requires in (select key from mine))
              -- 0833: on RKS an Admin-only item is never open to staff
              and not (public.is_rks_tenant(me.ten) and exists (select 1 from public.access_items i where i.key = c.key and i.company_id = me.ten and i.admin_only))))
   order by c.sort
$function$;

-- 2 -------------------------------------------------------------------------------------------
update public.access_items i set admin_only = true
  from public.tenants t
 where t.id = i.company_id and public.is_rks_tenant(t.id) and not i.admin_only
   and i.key in ('home.fx_rate.use', 'home.cards.money.view', 'rb.discount_request.use', 'detention.waive_request.use',
                 'agents.agreement.request_change.use', 'appr.type.agent_charges.view', 'appr.type.agent_charges.use',
                 'acc.payables.view', 'acc.payables.pay.use', 'acc.payables.decide.use', 'acc.payables.edit.use',
                 'acc.zoho.view', 'acc.zoho.use', 'acc.invoice.override_release.use',
                 'settings.invoice_identity.view', 'settings.invoice_identity.use', 'settings.zoho.view', 'settings.zoho.use',
                 'settings.maintenance.view', 'settings.maintenance.use', 'settings.safety_close.view', 'settings.safety_close.use');

-- backups for 3–5 ---------------------------------------------------------------------------
create table if not exists public.m5_backup_0833_grants as
  select g.* from public.access_grants g where public.is_rks_tenant(g.tenant_id);
create table if not exists public.m5_backup_0833_roles as
  select r.* from public.roles r where public.is_rks_tenant(r.company_id) and not r.is_admin;
create table if not exists public.m5_backup_0833_role_grants as
  select g.* from public.role_grants g join public.roles r on r.id = g.role_id where public.is_rks_tenant(r.company_id) and not r.is_admin;
create table if not exists public.m5_backup_0833_user_roles as
  select u.* from public.user_roles u join public.roles r on r.id = u.role_id where public.is_rks_tenant(r.company_id) and not r.is_admin;
alter table public.m5_backup_0833_grants enable row level security;
alter table public.m5_backup_0833_roles enable row level security;
alter table public.m5_backup_0833_role_grants enable row level security;
alter table public.m5_backup_0833_user_roles enable row level security;
revoke all on public.m5_backup_0833_grants, public.m5_backup_0833_roles, public.m5_backup_0833_role_grants, public.m5_backup_0833_user_roles from anon, authenticated;

-- 3 -------------------------------------------------------------------------------------------
delete from public.access_grants g
 where g.user_id = '0137b53c-1264-43df-82ca-938a564fc977'   -- Chitra Lad
   and public.is_rks_tenant(g.tenant_id)
   and g.key in ('rb.vendor_bills.view', 'rb.vendor_bills.mark_paid.use', 'home.fx_rate.use', 'home.cards.money.view', 'rb.discount_request.use');

-- 4 -------------------------------------------------------------------------------------------
insert into public.access_grants (tenant_id, user_id, key, granted_by, granted_at)
select g.tenant_id, u.id, g.key, 'M5 0833 (Ameya approved 12 Dec)', now()
  from public.access_grants g
 cross join (values ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid),     -- Dhananjay
                    ('be7d3715-3883-4584-82d2-323e96d64cc8'::uuid)) u(id) -- Sudarshan Birwedkar
 where g.user_id = '0137b53c-1264-43df-82ca-938a564fc977' and public.is_rks_tenant(g.tenant_id)
   and not exists (select 1 from public.access_grants x where x.tenant_id = g.tenant_id and x.user_id = u.id and x.key = g.key);

insert into public.access_grants (tenant_id, user_id, key, granted_by, granted_at)
select t.id, 'be7d3715-3883-4584-82d2-323e96d64cc8', k.key, 'M5 0833 (Ameya approved 12 Dec)', now()
  from public.tenants t
 cross join (values ('acc.receipts.view'), ('acc.receipts.use'), ('acc.receipts.mark_paid_request.use'), ('acc.ageing.view'),
                    ('acc.ageing.export.use'), ('acc.invoice.credit_debit_note.use'), ('acc.invoice.publish.use'), ('acc.invoice.po.use'),
                    ('acc.invoice_amounts.view'), ('acc.invoice_amounts.use')) k(key)
 where public.is_rks_tenant(t.id)
   and not exists (select 1 from public.access_grants x where x.tenant_id = t.id and x.user_id = 'be7d3715-3883-4584-82d2-323e96d64cc8' and x.key = k.key);

-- 5 -------------------------------------------------------------------------------------------
delete from public.user_roles u using public.roles r where r.id = u.role_id and public.is_rks_tenant(r.company_id) and not r.is_admin;
delete from public.role_grants g using public.roles r where r.id = g.role_id and public.is_rks_tenant(r.company_id) and not r.is_admin;
delete from public.roles r where public.is_rks_tenant(r.company_id) and not r.is_admin;
