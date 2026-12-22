-- 2650 (Siddharth, 22 Dec 2026): a simple view for the MD, Capt. Rohit Khurana, at RKS.
--   "his bookings should only have a list of bookings ... and at last a button for Rates", "mnr mai he just needs to see the ICD pendancy
--   report, total teus for Nhava Sheva and for ICD", "you can remove the inbox for him, put invoicing there for him".
-- memberships.simple_view: one switch per person and company, off for everyone. The app reads it to pick which screens an RKS Admin opens.
--   It is a screen choice, never a permission: the person stays an Admin and no row rule reads it.
-- Who may change it: only an Admin of the company, by the existing "admins manage memberships" policy (0055); memberships_audit logs it.
-- Switched on here for one login: Capt. Khurana (the same address as SQL 0250), at RKS only. His Kinetic and Fedrex rows stay off.
-- Idempotent. Proof: 2650_proof.sql. Undo: 2650_undo.sql.

alter table public.memberships add column if not exists simple_view boolean not null default false;
comment on column public.memberships.simple_view is
  '2650: RKS Admins only. True = the short screens (bookings list with Rates, ICD pendency with TEU totals, Invoicing in the menu). A screen choice, not a permission.';

update public.memberships m
   set simple_view = true
  from auth.users u
 where u.id = m.user_id
   and lower(u.email) = 'capt.khurana@kintlog.com'
   and public.is_rks_tenant(m.tenant_id)
   and m.role = 'admin'
   and not m.simple_view;
