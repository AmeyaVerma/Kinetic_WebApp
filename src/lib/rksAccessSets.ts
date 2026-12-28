/**
 * Ready-made access sets for RKS staff (audit F188), taken from what each job holds after the changes of 25 Dec 2026 (SQL 3329, 3334, 3342). "Apply" adds what is missing; "Reset" makes the person's access
 * exactly the set (SQL 3318). A key the database keeps for Admins is left out there, whatever is written here. Change a set here when a job changes.
 */
const words = (s: string): string[] => s.trim().split(/\s+/)
const MASTERS = words(
  'master.agents.use master.agents.view master.air_ports.use master.air_ports.view master.cfs.use master.cfs.view master.chas.use master.chas.view ' +
  'master.containers.use master.containers.view master.currencies.use master.currencies.view master.document_fees.use master.document_fees.view ' +
  'master.empty_depots.use master.empty_depots.view master.empty_yards.use master.empty_yards.view master.hs_codes.use master.hs_codes.view ' +
  'master.icds.use master.icds.view master.incoterms.use master.incoterms.view master.invoice_items.use master.invoice_items.view ' +
  'master.lifecycle_steps.view master.lines.view master.package_types.use master.package_types.view master.parties.add_branch_person.use ' +
  'master.parties.export.use master.parties.identity_change_request.use master.parties.use master.parties.view master.payment_terms.use ' +
  'master.payment_terms.view master.sea_ports.use master.sea_ports.view master.surveyors.use master.surveyors.view master.uom.use master.uom.view ' +
  'master.vendors.use master.vendors.view master.vessels.use master.vessels.view ')

export type RksAccessSet = 'Accounts' | 'Documentation' | 'MNR'
export const RKS_ACCESS_SETS: Record<RksAccessSet, { about: string; keys: string[] }> = {
  Accounts: { about: 'Invoices, payments, bank and Zoho, and the masters.', keys: [...words(
  'acc.ageing.export.use acc.ageing.view acc.export.use acc.invoice.create.use acc.invoice.credit_debit_note.use acc.invoice.delete.use ' +
  'acc.invoice.discount_request.use acc.invoice.edit.use acc.invoice.po.use acc.invoice.publish.use acc.invoice.request_change.use ' +
  'acc.invoice.request_release.use acc.invoice.restore.use acc.invoice.tax_invoice.use acc.invoice_amounts.view acc.invoices.view acc.payables.view ' +
  'acc.receipts.use acc.receipts.view acc.receipts.void.use acc.zoho.use acc.zoho.view cust.list.view cust.profile.view cust.shipments.view ' +
  'cust.statement.view fin.bank.view fin.no_dues.use fin.no_dues.view fin.office.use fin.office.view fin.payables.use fin.payables.view fin.purchases.use fin.purchases.view ' +
  'fin.receivables.use fin.receivables.view fin.rep.cash_collections.use fin.rep.cash_collections.view fin.rep.tds.use fin.rep.tds.view ' +
  'fin.rep.unbilled_jobs.use fin.rep.unbilled_jobs.view fin.sales_register.view fin.taxes.use fin.taxes.view fin.unmatched_bills.use ' +
  'fin.unmatched_bills.view home.doc_drop.use home.card.freight.view home.card.money.view home.card.todo.view home.card.week.view home.card.zoho.view home.fx_rate.view ' +
  'rb.comments.view rb.container.view rb.documents.view rb.history.view rb.invoicing.freight_sell.view rb.invoicing.view rb.lifecycle.invoice_steps.use ' +
  'rb.lifecycle.invoice_steps.view rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view rb.overview.view ' +
  'rb.rates.prefill.use rb.rates.use rb.rates.view rb.shipment.view rep.overdue.view rep.receivables.export.use rep.receivables.view topbar.fx.view '), ...MASTERS] },
  Documentation: { about: 'Bookings, documents and lifecycle, containers, customers, and the masters.', keys: [...words(
  'acc.export.use acc.invoice.create.use acc.invoice.delete.use acc.invoice.edit.use acc.invoice.request_release.use acc.invoice.restore.use ' +
  'acc.invoice.tax_invoice.use acc.invoices.view agents.documents.view agents.list.view agents.profile.view agents.reports.view bookings.export.use ' +
  'bookings.list.view bookings.new.use bookings.quotations.use bookings.rate_cards.use cust.list.view cust.profile.view cust.shipments.view ' +
  'cust.statement.view detention.page.view dsr.download_pdf.use dsr.download_xlsx.use dsr.export.view dsr.import.view dsr.sheets.view ' +
  'home.doc_drop.use home.card.containers.view home.card.joborders.view home.card.missing.view home.card.odex.view home.card.pendency.view home.card.todo.view ' +
  'home.card.week.view home.fx_rate.view hr.rks.use hr.rks.view mail.inbox.use mail.inbox.view rb.comments.use rb.comments.view rb.container.remove.use rb.container.use ' +
  'rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use rb.documents.generate.use rb.documents.issue.use ' +
  'rb.documents.print_identity.use rb.documents.remove.use rb.documents.share_portal.use rb.documents.upload.use rb.documents.use rb.documents.view ' +
  'rb.history.view rb.invoicing.view rb.job_order.mails.view rb.job_order.send.use rb.lifecycle.container_dates.use rb.lifecycle.invoice_steps.use ' +
  'rb.lifecycle.invoice_steps.view rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view rb.overview.view ' +
  'rb.rates.prefill.use rb.rates.use rb.rates.view rb.reuse.use rb.shipment.add_master.use rb.shipment.use rb.shipment.view rep.bookings.export.use ' +
  'rep.bookings.view rep.exceptions.view rep.shipments.view topbar.fx.view tracker.page.view '), ...MASTERS] },
  MNR: { about: 'Containers, their dates and repairs, documents and lifecycle. No rates and no invoices.', keys: words(
  'bookings.list.view detention.page.view dsr.download_pdf.use dsr.download_xlsx.use dsr.export.view dsr.import.view dsr.sheets.view ' +
  'home.doc_drop.use home.card.containers.view home.card.joborders.view home.card.pendency.view home.card.todo.view rb.container.repairs.use rb.container.remove.use rb.container.use ' +
  'rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use rb.documents.generate.use rb.documents.issue.use ' +
  'rb.documents.print_identity.use rb.documents.remove.use rb.documents.upload.use rb.documents.use rb.documents.view rb.job_order.mails.view ' +
  'rb.job_order.send.use rb.lifecycle.container_dates.use rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view ' +
  'rb.overview.view rb.shipment.add_master.use rb.shipment.use rb.shipment.view rep.bookings.export.use rep.bookings.view rep.shipments.view ' +
  'tracker.page.view ') },
}
export const RKS_ACCESS_SET_NAMES = Object.keys(RKS_ACCESS_SETS) as RksAccessSet[]

/**
 * The same for Kinetic, freight and NVOCC (A2, 26 Dec 2026): what each job holds after SQL 3621. The database keeps the list too (access_sets, SQL 3622) and refuses
 * any other, so an RKS set cannot be used at Kinetic. The five master "remove" boxes are Admin only; they stand in two sets so that Reset leaves them on record (3731). tests/access/sets.test.mjs keeps both lists the same: change them together.
 */
export type KlAccessSet = 'Documents' | 'Accounts' | 'Containers'
export const KL_ACCESS_SETS: Record<KlAccessSet, { about: string; keys: string[] }> = {
  Documents: { about: 'Bookings, BLs, documents, delivery orders and customers, freight and NVOCC, and the masters.', keys: words(
  'acc.export.use acc.invoice.create.use acc.invoice.delete.use acc.invoice.edit.use acc.invoice.request_release.use acc.invoice.restore.use acc.invoice.tax_invoice.use ' +
  'acc.invoices.view agents.documents.view agents.list.view agents.profile.view agents.reports.view bookings.export.use bookings.list.view bookings.new.use ' +
  'bookings.quotations.use bookings.rate_cards.use cust.list.view cust.profile.view cust.shipments.view cust.statement.view dsr.download_pdf.use dsr.download_xlsx.use ' +
  'dsr.export.view dsr.import.view dsr.sheets.view home.doc_drop.use home.card.containers.view home.card.joborders.view home.card.missing.view home.card.odex.view home.card.pendency.view ' +
  'home.card.todo.view home.card.week.view home.fx_rate.view kb.audit.view kb.container.use kb.container.view kb.documents.use kb.documents.view kb.invoicing.view ' +
  'kb.overview.use kb.overview.view kb.shipment.use kb.shipment.view kbookings.ff_export.use kbookings.ff_list.view kbookings.ff_new.use kbookings.nvocc_export.use ' +
  'kbookings.nvocc_list.view kbookings.nvocc_new.use kf.container.use kf.container.view kf.documents.use kf.documents.view kf.invoicing.view kf.shipment.use ' +
  'kf.shipment.view kl.bl_manifest.view kl.do_desk.use kl.portal_requests.use master.agents.use master.agents.view master.air_ports.use master.air_ports.view ' +
  'master.cfs.use master.cfs.view master.chas.use master.chas.view master.containers.use master.containers.view master.currencies.use master.currencies.view ' +
  'master.document_fees.use master.document_fees.view master.empty_depots.use master.empty_depots.view master.empty_yards.use master.empty_yards.view ' +
  'master.hs_codes.use master.hs_codes.view master.icds.use master.icds.view master.incoterms.use master.incoterms.view master.invoice_items.use ' +
  'master.invoice_items.view master.lifecycle_steps.view master.lines.view master.package_types.use master.package_types.view master.parties.add_branch_person.use ' +
  'master.parties.export.use master.parties.identity_change_request.use master.parties.use master.parties.view master.payment_terms.use master.payment_terms.view ' +
  'master.sea_ports.use master.sea_ports.view master.surveyors.use master.surveyors.view master.uom.use master.uom.view master.vendors.use master.vendors.view ' +
  'master.vessels.use master.vessels.view rb.comments.use rb.comments.view rb.container.remove.use rb.container.use rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use ' +
  'rb.documents.generate.use rb.documents.issue.use rb.documents.print_identity.use rb.documents.remove.use rb.documents.share_portal.use rb.documents.upload.use ' +
  'rb.documents.use rb.documents.view rb.history.view rb.invoicing.view rb.job_order.mails.view rb.job_order.send.use rb.lifecycle.container_dates.use ' +
  'rb.lifecycle.invoice_steps.use rb.lifecycle.invoice_steps.view rb.lifecycle.skip.use rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use ' +
  'rb.lifecycle.view rb.overview.view rb.reuse.use rb.shipment.add_master.use rb.shipment.use rb.shipment.view rep.bookings.export.use rep.bookings.view ' +
  'rep.freedays_k.view rep.shipments.view topbar.fx.view tracker.page.view ' +
  'master.agents.remove.use master.cfs.remove.use master.empty_yards.remove.use master.parties.remove.use master.vendors.remove.use ') },
  Accounts: { about: 'Invoices, payments and bank, freight and NVOCC, and the masters. No buy, slot cost or profit.', keys: words(
  'acc.ageing.export.use acc.ageing.view acc.export.use acc.invoice.create.use acc.invoice.credit_debit_note.use acc.invoice.delete.use acc.invoice.discount_request.use ' +
  'acc.invoice.edit.use acc.invoice.po.use acc.invoice.publish.use acc.invoice.request_change.use acc.invoice.request_release.use acc.invoice.restore.use ' +
  'acc.invoice.tax_invoice.use acc.invoice_amounts.view acc.invoices.view acc.payables.view acc.receipts.use acc.receipts.view acc.receipts.void.use cust.list.view ' +
  'cust.profile.view cust.shipments.view cust.statement.view detention.page.view fin.bank.view fin.no_dues.use fin.no_dues.view fin.office.use fin.office.view ' +
  'fin.payables.use fin.payables.view fin.purchases.use fin.purchases.view fin.receivables.use fin.receivables.view fin.rep.cash_collections.use ' +
  'fin.rep.cash_collections.view fin.rep.tds.use fin.rep.tds.view fin.rep.unbilled_jobs.use fin.rep.unbilled_jobs.view fin.sales_register.view fin.taxes.use ' +
  'fin.taxes.view fin.unmatched_bills.use fin.unmatched_bills.view home.doc_drop.use home.card.freight.view home.card.money.view home.card.todo.view home.card.week.view ' +
  'home.card.zoho.view home.fx_rate.view kb.audit.view kb.container.view kb.documents.view kb.invoicing.use kb.invoicing.view kb.overview.view kb.shipment.view ' +
  'kf.container.view kf.documents.view kf.invoicing.use kf.invoicing.view kf.shipment.view kl.amounts.view kl.dnd.view master.agents.use master.agents.view ' +
  'master.air_ports.use master.air_ports.view master.cfs.use master.cfs.view master.chas.use master.chas.view master.containers.use master.containers.view ' +
  'master.currencies.use master.currencies.view master.document_fees.use master.document_fees.view master.empty_depots.use master.empty_depots.view ' +
  'master.empty_yards.use master.empty_yards.view master.hs_codes.use master.hs_codes.view master.icds.use master.icds.view master.incoterms.use master.incoterms.view ' +
  'master.invoice_items.use master.invoice_items.view master.lifecycle_steps.view master.lines.view master.package_types.use master.package_types.view ' +
  'master.parties.add_branch_person.use master.parties.export.use master.parties.identity_change_request.use master.parties.use master.parties.view ' +
  'master.payment_terms.use master.payment_terms.view master.sea_ports.use master.sea_ports.view master.surveyors.use master.surveyors.view master.uom.use ' +
  'master.uom.view master.vendors.use master.vendors.view master.vessels.use master.vessels.view rb.comments.view rb.container.view rb.documents.view rb.history.view ' +
  'rb.invoicing.view rb.lifecycle.invoice_steps.use rb.lifecycle.invoice_steps.view rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use ' +
  'rb.lifecycle.view rb.overview.view rb.shipment.view rep.freedays_k.view rep.overdue.view rep.receivables.export.use rep.receivables.view topbar.fx.view ' +
  'master.agents.remove.use master.cfs.remove.use master.empty_yards.remove.use master.parties.remove.use master.vendors.remove.use ') },
  Containers: { about: 'Containers, equipment, repairs, documents and the DO desk, with both booking lists. No rates and no invoices.', keys: words(
  'detention.page.view dsr.download_pdf.use dsr.download_xlsx.use dsr.export.view dsr.import.view dsr.sheets.view home.doc_drop.use home.card.containers.view home.card.joborders.view ' +
  'home.card.pendency.view home.card.todo.view kb.audit.view kb.container.use kb.container.view kb.documents.use kb.documents.view kb.overview.use kb.overview.view ' +
  'kb.shipment.use kb.shipment.view kbookings.ff_list.view kbookings.nvocc_list.view kf.container.use kf.container.view kf.documents.use kf.documents.view ' +
  'kf.shipment.use kf.shipment.view kl.bl_manifest.view kl.dnd.view kl.do_desk.use kl.equipment.use kl.fleet.view mnr.alerts.view mnr.fleet.use mnr.fleet.view ' +
  'mnr.jobs.use mnr.jobs.view rb.container.repairs.use rb.container.remove.use rb.container.use rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use ' +
  'rb.documents.generate.use rb.documents.issue.use rb.documents.print_identity.use rb.documents.remove.use rb.documents.upload.use rb.documents.use rb.documents.view ' +
  'rb.job_order.mails.view rb.job_order.send.use rb.lifecycle.container_dates.use rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view ' +
  'rb.overview.view rb.shipment.add_master.use rb.shipment.use rb.shipment.view rep.bookings.export.use rep.bookings.view rep.freedays_k.view rep.shipments.view ' +
  'tracker.page.view ') },
}
export const accessSetsOf = (company: string): Record<string, { about: string; keys: string[] }> => (company === 'rks' ? RKS_ACCESS_SETS : company === 'kinetic' ? KL_ACCESS_SETS : {})

/** What applying a set would do to a person: the ticks it adds, and those Reset would take away. */
export function setDifference(set: RksAccessSet | readonly string[], granted: string[], adminOnly: ReadonlySet<string> = new Set()): { add: string[]; remove: string[] } {
  const want = new Set(typeof set === 'string' ? RKS_ACCESS_SETS[set].keys : set), have = new Set(granted)
  return { add: [...want].filter((k) => !have.has(k) && !adminOnly.has(k)), remove: granted.filter((k) => !want.has(k)) }
}
