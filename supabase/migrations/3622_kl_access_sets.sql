-- A second run stops here and changes nothing; 3622_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3622 and signature = '(done)') then raise exception '3622 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3622 (A2: Y2, S2): ready-made access sets for Kinetic, boxes that do nothing hidden, and the person of a job is never a test login.
-- 1. access_sets keeps the sets of a company. rks_access_set_apply works for every company that has sets here, and only with one of ITS sets, so an RKS set can
--    never be put on a person at Kinetic. RKS keeps its list in the screen, as before. Another company (Fedrex, later) needs only its own rows.
-- 2. 36 boxes of the Kinetic booking pages and MNR are read by no screen, function or rule: the page no longer offers them (as 3333). What people had stays on record.
--    Not hidden: kb.audit.view and kbookings.ff_export.use (round two makes them work) and four "see" boxes whose "do" box is used.
-- 3. _work_person: only an active login that is not a test login.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;

create table if not exists public.access_sets (company_kind text not null check (company_kind in ('rks', 'kinetic', 'fedrex')), name text not null, keys text[] not null, primary key (company_kind, name));
comment on table public.access_sets is 'Ready-made access sets per company (3622). The Permissions page reads its own company''s.';
alter table public.access_sets enable row level security;
revoke all on public.access_sets from public, anon, authenticated;
grant select on public.access_sets to authenticated;
create policy "admins read the sets of their company" on public.access_sets for select to authenticated
  using ((select public.is_admin()) and company_kind = (select t.company_kind from public.tenants t where t.id = public.auth_tenant_id()));
insert into public.access_sets (company_kind, name, keys) values
  ('kinetic', 'Documents', array[
    'acc.export.use', 'acc.invoice.create.use', 'acc.invoice.delete.use', 'acc.invoice.edit.use', 'acc.invoice.request_release.use', 'acc.invoice.restore.use',
    'acc.invoice.tax_invoice.use', 'acc.invoices.view', 'agents.documents.view', 'agents.list.view', 'agents.profile.view', 'agents.reports.view', 'bookings.export.use',
    'bookings.list.view', 'bookings.new.use', 'bookings.quotations.use', 'bookings.rate_cards.use', 'cust.list.view', 'cust.profile.view', 'cust.shipments.view',
    'cust.statement.view', 'dsr.download_pdf.use', 'dsr.download_xlsx.use', 'dsr.export.view', 'dsr.import.view', 'dsr.sheets.view', 'home.card.containers.view',
    'home.card.joborders.view', 'home.card.missing.view', 'home.card.odex.view', 'home.card.pendency.view', 'home.card.todo.view', 'home.card.week.view',
    'home.fx_rate.view', 'kb.audit.view', 'kb.container.use', 'kb.container.view', 'kb.documents.use', 'kb.documents.view', 'kb.invoicing.view', 'kb.overview.use',
    'kb.overview.view', 'kb.shipment.use', 'kb.shipment.view', 'kbookings.ff_export.use', 'kbookings.ff_list.view', 'kbookings.ff_new.use', 'kbookings.nvocc_export.use',
    'kbookings.nvocc_list.view', 'kbookings.nvocc_new.use', 'kf.container.use', 'kf.container.view', 'kf.documents.use', 'kf.documents.view', 'kf.invoicing.view',
    'kf.shipment.use', 'kf.shipment.view', 'kl.bl_manifest.view', 'kl.do_desk.use', 'kl.portal_requests.use', 'master.agents.use', 'master.agents.view',
    'master.air_ports.use', 'master.air_ports.view', 'master.cfs.use', 'master.cfs.view', 'master.chas.use', 'master.chas.view', 'master.containers.use',
    'master.containers.view', 'master.currencies.use', 'master.currencies.view', 'master.document_fees.use', 'master.document_fees.view', 'master.empty_depots.use',
    'master.empty_depots.view', 'master.empty_yards.use', 'master.empty_yards.view', 'master.hs_codes.use', 'master.hs_codes.view', 'master.icds.use',
    'master.icds.view', 'master.incoterms.use', 'master.incoterms.view', 'master.invoice_items.use', 'master.invoice_items.view', 'master.lifecycle_steps.view',
    'master.lines.view', 'master.package_types.use', 'master.package_types.view', 'master.parties.add_branch_person.use', 'master.parties.export.use',
    'master.parties.identity_change_request.use', 'master.parties.use', 'master.parties.view', 'master.payment_terms.use', 'master.payment_terms.view',
    'master.sea_ports.use', 'master.sea_ports.view', 'master.surveyors.use', 'master.surveyors.view', 'master.uom.use', 'master.uom.view', 'master.vendors.use',
    'master.vendors.view', 'master.vessels.use', 'master.vessels.view', 'rb.comments.use', 'rb.comments.view', 'rb.container.use', 'rb.container.view',
    'rb.documents.approve_file.use', 'rb.documents.check_bl.use', 'rb.documents.generate.use', 'rb.documents.issue.use', 'rb.documents.print_identity.use',
    'rb.documents.remove.use', 'rb.documents.share_portal.use', 'rb.documents.upload.use', 'rb.documents.use', 'rb.documents.view', 'rb.history.view',
    'rb.invoicing.view', 'rb.job_order.mails.view', 'rb.job_order.send.use', 'rb.lifecycle.container_dates.use', 'rb.lifecycle.invoice_steps.use',
    'rb.lifecycle.invoice_steps.view', 'rb.lifecycle.skip.use', 'rb.lifecycle.step_files.use', 'rb.lifecycle.untick.use', 'rb.lifecycle.use', 'rb.lifecycle.view',
    'rb.overview.view', 'rb.reuse.use', 'rb.shipment.add_master.use', 'rb.shipment.use', 'rb.shipment.view', 'rep.bookings.export.use', 'rep.bookings.view',
    'rep.freedays_k.view', 'rep.shipments.view', 'topbar.fx.view', 'tracker.page.view']),
  ('kinetic', 'Accounts', array[
    'acc.ageing.export.use', 'acc.ageing.view', 'acc.export.use', 'acc.invoice.create.use', 'acc.invoice.credit_debit_note.use', 'acc.invoice.delete.use',
    'acc.invoice.discount_request.use', 'acc.invoice.edit.use', 'acc.invoice.po.use', 'acc.invoice.publish.use', 'acc.invoice.request_change.use',
    'acc.invoice.request_release.use', 'acc.invoice.restore.use', 'acc.invoice.tax_invoice.use', 'acc.invoice_amounts.view', 'acc.invoices.view', 'acc.payables.view',
    'acc.receipts.use', 'acc.receipts.view', 'acc.receipts.void.use', 'cust.list.view', 'cust.profile.view', 'cust.shipments.view', 'cust.statement.view',
    'detention.page.view', 'fin.bank.view', 'fin.no_dues.use', 'fin.no_dues.view', 'fin.office.use', 'fin.office.view', 'fin.payables.use', 'fin.payables.view',
    'fin.purchases.use', 'fin.purchases.view', 'fin.receivables.use', 'fin.receivables.view', 'fin.rep.cash_collections.use', 'fin.rep.cash_collections.view',
    'fin.rep.tds.use', 'fin.rep.tds.view', 'fin.rep.unbilled_jobs.use', 'fin.rep.unbilled_jobs.view', 'fin.sales_register.view', 'fin.taxes.use', 'fin.taxes.view',
    'fin.unmatched_bills.use', 'fin.unmatched_bills.view', 'home.card.freight.view', 'home.card.money.view', 'home.card.todo.view', 'home.card.week.view',
    'home.card.zoho.view', 'home.fx_rate.view', 'kb.audit.view', 'kb.container.view', 'kb.documents.view', 'kb.invoicing.use', 'kb.invoicing.view', 'kb.overview.view',
    'kb.shipment.view', 'kf.container.view', 'kf.documents.view', 'kf.invoicing.use', 'kf.invoicing.view', 'kf.shipment.view', 'kl.amounts.view', 'kl.dnd.view',
    'master.agents.use', 'master.agents.view', 'master.air_ports.use', 'master.air_ports.view', 'master.cfs.use', 'master.cfs.view', 'master.chas.use',
    'master.chas.view', 'master.containers.use', 'master.containers.view', 'master.currencies.use', 'master.currencies.view', 'master.document_fees.use',
    'master.document_fees.view', 'master.empty_depots.use', 'master.empty_depots.view', 'master.empty_yards.use', 'master.empty_yards.view', 'master.hs_codes.use',
    'master.hs_codes.view', 'master.icds.use', 'master.icds.view', 'master.incoterms.use', 'master.incoterms.view', 'master.invoice_items.use',
    'master.invoice_items.view', 'master.lifecycle_steps.view', 'master.lines.view', 'master.package_types.use', 'master.package_types.view',
    'master.parties.add_branch_person.use', 'master.parties.export.use', 'master.parties.identity_change_request.use', 'master.parties.use', 'master.parties.view',
    'master.payment_terms.use', 'master.payment_terms.view', 'master.sea_ports.use', 'master.sea_ports.view', 'master.surveyors.use', 'master.surveyors.view',
    'master.uom.use', 'master.uom.view', 'master.vendors.use', 'master.vendors.view', 'master.vessels.use', 'master.vessels.view', 'rb.comments.view',
    'rb.container.view', 'rb.documents.view', 'rb.history.view', 'rb.invoicing.view', 'rb.lifecycle.invoice_steps.use', 'rb.lifecycle.invoice_steps.view',
    'rb.lifecycle.step_files.use', 'rb.lifecycle.untick.use', 'rb.lifecycle.use', 'rb.lifecycle.view', 'rb.overview.view', 'rb.shipment.view', 'rep.freedays_k.view',
    'rep.overdue.view', 'rep.receivables.export.use', 'rep.receivables.view', 'topbar.fx.view']),
  ('kinetic', 'Containers', array[
    'detention.page.view', 'dsr.download_pdf.use', 'dsr.download_xlsx.use', 'dsr.export.view', 'dsr.import.view', 'dsr.sheets.view', 'home.card.containers.view',
    'home.card.joborders.view', 'home.card.pendency.view', 'home.card.todo.view', 'kb.audit.view', 'kb.container.use', 'kb.container.view', 'kb.documents.use',
    'kb.documents.view', 'kb.overview.use', 'kb.overview.view', 'kb.shipment.use', 'kb.shipment.view', 'kbookings.ff_list.view', 'kbookings.nvocc_list.view',
    'kf.container.use', 'kf.container.view', 'kf.documents.use', 'kf.documents.view', 'kf.shipment.use', 'kf.shipment.view', 'kl.bl_manifest.view', 'kl.dnd.view',
    'kl.do_desk.use', 'kl.equipment.use', 'kl.fleet.view', 'mnr.alerts.view', 'mnr.fleet.use', 'mnr.fleet.view', 'mnr.jobs.use', 'mnr.jobs.view',
    'rb.container.repairs.use', 'rb.container.use', 'rb.container.view', 'rb.documents.approve_file.use', 'rb.documents.check_bl.use', 'rb.documents.generate.use',
    'rb.documents.issue.use', 'rb.documents.print_identity.use', 'rb.documents.remove.use', 'rb.documents.upload.use', 'rb.documents.use', 'rb.documents.view',
    'rb.job_order.mails.view', 'rb.job_order.send.use', 'rb.lifecycle.container_dates.use', 'rb.lifecycle.step_files.use', 'rb.lifecycle.untick.use', 'rb.lifecycle.use',
    'rb.lifecycle.view', 'rb.overview.view', 'rb.shipment.add_master.use', 'rb.shipment.use', 'rb.shipment.view', 'rep.bookings.export.use', 'rep.bookings.view',
    'rep.freedays_k.view', 'rep.shipments.view', 'tracker.page.view']);

select pg_temp.swap(3622, 'public.rks_access_set_apply(uuid,text[],boolean)', $a$  if not public.is_rks_tenant(v_t) then raise exception 'These access sets are for RKS.' using errcode = 'restrict_violation'; end if;$a$,
$b$  if not public.is_rks_tenant(v_t) and not exists (select 1 from public.access_sets s join public.tenants t on t.company_kind = s.company_kind where t.id = v_t and s.keys @> p_keys and s.keys <@ p_keys) then
    raise exception 'That access set does not belong to this company.' using errcode = 'restrict_violation'; end if;$b$);
select pg_temp.swap(3622, 'public._work_person(uuid,text)', $a$p.status = 'Active'$a$, $b$p.status = 'Active' and p.name !~* '\mtest\M'$b$);

update public.access_catalogue set retired = true where key in (
  'kb.customer_uploads.use', 'kb.documents.bl_amend.use', 'kb.documents.bl_issue.use', 'kb.documents.letters.use', 'kb.documents.manifest.use',
  'kb.documents.pdf.use', 'kb.documents.signing.use', 'kb.documents.vgm.use', 'kb.hold.use', 'kb.parties.use', 'kb.parties.view', 'kb.product.use',
  'kb.product.view', 'kb.roll_cargo.use', 'kb.yard.use', 'kb.yard.view', 'kbookings.quotations.use', 'kbookings.rate_cards.use', 'kf.activities.use',
  'kf.activities.view', 'kf.agents.use', 'kf.agents.view', 'kf.overview.use', 'kf.overview.view', 'kf.product.use', 'kf.product.view', 'kf.rates.use',
  'kf.rates.view', 'kf.yard.use', 'kf.yard.view', 'mnr.alerts.use', 'mnr.cost.view', 'mnr.export.use', 'mnr.jobs.estimate.use', 'mnr.jobs.photos.use',
  'mnr.position.view');

insert into public._functions_before (migration, signature, body) values (3622, '(done)', 'select 1');
notify pgrst, 'reload schema';
