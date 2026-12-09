-- 0312  KP7 step 1a: the row-level helper functions stop listing role names and ask the ticks instead. Admin keeps everything (is_admin()).
-- Each helper now answers true when the person is Admin or holds any of the View / Use ticks of that area (both companies, ticks_on).
-- "staff" is added to is_staff() / is_staff_writer() so the new plain Staff role (step 3) counts as staff; nobody's role changes in this migration.
-- Proof (rolled back, all 12 non-Admin logins, 13 helpers): the only differences are where a person's ticks and old role disagreed:
--   RKS Chitra Lad (documentation): now reads/writes accounts and writes FF (she holds those ticks; the role said no); loses NVOCC/MNR read (RKS has no NVOCC or MNR) and loses writing banks/terms/incoterms (no Master Use tick). Reading masters is unchanged for everyone.
--   Kinetic TEST documentation: can_write_ff now true (holds the FF Use tick; role said no).
-- Not in this migration: inline role tests inside row rules (49) and other functions (~90): next batches.

create or replace function public.can_read_accounts() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('acc.invoices.view') or public.can('acc.payables.view') or public.can('acc.receipts.view') or public.can('acc.ageing.view') or public.can('rep.receivables.view') $$;
create or replace function public.can_write_accounts() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('acc.invoice.edit.use') or public.can('acc.invoice.create.use') or public.can('acc.receipts.use') or public.can('acc.payables.edit.use') or public.can('acc.payables.pay.use') $$;
create or replace function public.can_read_ff() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('bookings.list.view') or public.can('rb.shipment.view') or public.can('kbookings.ff_list.view') or public.can('kf.shipment.view') $$;
create or replace function public.can_write_ff() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('rb.shipment.use') or public.can('kf.shipment.use') or public.can('bookings.new.use') or public.can('kbookings.ff_new.use') $$;
create or replace function public.can_read_nvocc() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('kbookings.nvocc_list.view') or public.can('kb.shipment.view') or public.can('kb.overview.view') $$;
create or replace function public.can_write_nvocc() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('kb.shipment.use') or public.can('kbookings.nvocc_new.use') or public.can('kb.overview.use') $$;
create or replace function public.can_read_mnr() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('mnr.jobs.view') or public.can('mnr.fleet.view') $$;
create or replace function public.can_write_mnr() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('mnr.jobs.use') or public.can('mnr.fleet.use') $$;
create or replace function public.can_read_hr() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('hr.employees.view') or public.can('hr.leave.view') or public.can('hr.profile.view') $$;
create or replace function public.can_write_hr() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('hr.employees.use') or public.can('hr.leave.use') $$;
-- masters: reading the reference lists (banks, terms, incoterms) stays open to every internal person except HR, as before (Chitra holds no Master tick, and the role let her read); writing needs any master Use tick
create or replace function public.can_read_masters() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_staff() and public.auth_role() <> 'hr' $$;
create or replace function public.can_write_masters() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or (public.auth_role() not in ('customer','agent') and exists (select 1 from public.access_grants g where g.tenant_id = public.auth_tenant_id() and g.user_id = auth.uid() and g.key like 'master.%.use' and g.key not like 'master.%.remove.use' and g.key not like 'master.%.export.use')) $$;
create or replace function public.can_write_documents() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.is_admin() or public.can('kb.documents.use') or public.can('kf.documents.use') or public.can('rb.documents.use') $$;

create or replace function public.is_staff() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation','management') $$;
create or replace function public.is_staff_writer() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.auth_role() in ('admin','staff','ops','finance','sales','mnr','hr','documentation') $$;
