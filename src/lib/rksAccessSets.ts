/**
 * Ready-made access sets for RKS staff (audit F188), taken from what each job holds today (25 Dec 2026). "Apply" adds what is missing; "Reset" makes the person's access
 * exactly the set (SQL 3318). A key the database keeps for Admins is left out there, whatever is written here. Change a set here when a job changes.
 */
const words = (s: string): string[] => s.trim().split(/\s+/)
const MASTERS = words(
  'master.agents.remove.use master.agents.use master.agents.view master.air_ports.use master.air_ports.view master.cfs.remove.use master.cfs.use master.cfs.view ' +
  'master.chas.use master.chas.view master.containers.use master.containers.view master.currencies.use master.currencies.view master.document_fees.use ' +
  'master.document_fees.view master.empty_depots.use master.empty_depots.view master.empty_yards.remove.use master.empty_yards.use master.empty_yards.view ' +
  'master.hs_codes.use master.hs_codes.view master.hub.view master.icds.use master.icds.view master.incoterms.use master.incoterms.view master.invoice_items.use ' +
  'master.invoice_items.view master.lifecycle_steps.use master.lifecycle_steps.view master.lines.use master.lines.view master.package_types.use master.package_types.view ' +
  'master.parties.add_branch_person.use master.parties.export.use master.parties.history.use master.parties.identity_change_request.use master.parties.remove.use ' +
  'master.parties.use master.parties.view master.payment_terms.use master.payment_terms.view master.sea_ports.use master.sea_ports.view master.surveyors.use ' +
  'master.surveyors.view master.uom.use master.uom.view master.vendors.remove.use master.vendors.use master.vendors.view master.vessels.use master.vessels.view ')

export type RksAccessSet = 'Accounts' | 'Documentation' | 'MNR'
export const RKS_ACCESS_SETS: Record<RksAccessSet, { about: string; keys: string[] }> = {
  Accounts: { about: 'Invoices, payments, bank and Zoho, and the masters.', keys: [...words(
  'acc.ageing.export.use acc.ageing.view acc.export.use acc.invoice_amounts.use acc.invoice_amounts.view acc.invoice.create.use acc.invoice.credit_debit_note.use ' +
  'acc.invoice.delete.use acc.invoice.discount_request.use acc.invoice.edit.use acc.invoice.pdf.use acc.invoice.po.use acc.invoice.publish.use acc.invoice.request_change.use ' +
  'acc.invoice.request_release.use acc.invoice.restore.use acc.invoice.tax_invoice.use acc.invoices.view acc.payables.view acc.receipts.mark_paid_request.use ' +
  'acc.receipts.use acc.receipts.view acc.receipts.void.use acc.zoho.use acc.zoho.view cust.list.view cust.profile.view cust.shipments.view cust.statement.view fin.bank.view ' +
  'fin.no_dues.use fin.no_dues.view fin.payables.use fin.payables.view fin.purchases.use fin.purchases.view fin.receivables.use fin.receivables.view ' +
  'fin.rep.cash_collections.use fin.rep.cash_collections.view fin.rep.tds.use fin.rep.tds.view fin.rep.unbilled_jobs.use fin.rep.unbilled_jobs.view fin.sales_register.view ' +
  'fin.taxes.use fin.taxes.view fin.unmatched_bills.use fin.unmatched_bills.view home.card.freight.view home.card.fx.view home.card.money.view home.card.todo.view ' +
  'home.card.week.view home.card.zoho.view home.export.use home.fx_rate.view home.page.view rb.comments.view rb.container.view rb.documents.download.use rb.documents.view ' +
  'rb.history.view rb.invoicing.amounts.view rb.invoicing.freight_sell.view rb.invoicing.view rb.lifecycle.invoice_steps.use rb.lifecycle.invoice_steps.view ' +
  'rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view rb.overview.view rb.rates.prefill.use rb.rates.use rb.rates.view rb.shipment.view ' +
  'rep.overdue.view rep.receivables.export.use rep.receivables.view search.global.view topbar.fx.view '), ...MASTERS] },
  Documentation: { about: 'Bookings, documents and lifecycle, customers, and the masters.', keys: [...words(
  'acc.export.use acc.invoice.create.use acc.invoice.delete.use acc.invoice.edit.use acc.invoice.pdf.use acc.invoice.request_release.use acc.invoice.restore.use ' +
  'acc.invoice.tax_invoice.use acc.invoices.view agents.documents.view agents.list.view agents.profile.view agents.reports.view bookings.export.use bookings.list.view ' +
  'bookings.new.use bookings.quotations.use bookings.rate_cards.use cust.audit.view cust.list.view cust.portal.view cust.profile.view cust.sanctions.view cust.shipments.view ' +
  'cust.statement.view detention.export.use detention.page.view dsr.download_pdf.use dsr.download_xlsx.use dsr.export.view dsr.import.view dsr.sheets.view home.card.fx.view ' +
  'home.card.joborders.view home.card.missing.view home.card.odex.view home.card.todo.view home.card.week.view home.export.use home.fx_rate.view home.page.view hr.rks.use ' +
  'hr.rks.view mail.inbox.use mail.inbox.view rb.comments.use rb.comments.view rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use ' +
  'rb.documents.download.use rb.documents.generate_pdf.use rb.documents.generate_word.use rb.documents.generate.use rb.documents.issue.use rb.documents.print_identity.use ' +
  'rb.documents.remove.use rb.documents.share_portal.use rb.documents.upload.use rb.documents.use rb.documents.view rb.history.view rb.invoicing.amounts.view ' +
  'rb.invoicing.view rb.job_order.mails.view rb.job_order.send.use rb.lifecycle.container_dates.use rb.lifecycle.invoice_steps.use rb.lifecycle.invoice_steps.view ' +
  'rb.lifecycle.skip.use rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view rb.overview.view rb.rates.prefill.use rb.rates.use ' +
  'rb.rates.view rb.reuse.use rb.shipment.add_master.use rb.shipment.cha.use rb.shipment.key_change_request.use rb.shipment.use rb.shipment.view rep.bookings.export.use ' +
  'rep.bookings.view rep.exceptions.view rep.shipments.export.use rep.shipments.view search.global.view topbar.fx.view tracker.export.use tracker.mark_milestone.use ' +
  'tracker.page.view '), ...MASTERS] },
  MNR: { about: 'Containers and their dates, documents and lifecycle. No rates and no invoices.', keys: words(
  'detention.export.use detention.page.view dsr.download_pdf.use dsr.download_xlsx.use dsr.export.view dsr.import.view dsr.sheets.view home.card.containers.view ' +
  'home.card.fx.view home.card.joborders.view home.card.pendency.view home.card.todo.view home.export.use home.fx_rate.view home.page.view rb.comments.use rb.comments.view ' +
  'rb.container.view rb.documents.approve_file.use rb.documents.check_bl.use rb.documents.download.use rb.documents.generate_pdf.use rb.documents.generate_word.use ' +
  'rb.documents.generate.use rb.documents.issue.use rb.documents.print_identity.use rb.documents.remove.use rb.documents.share_portal.use rb.documents.upload.use ' +
  'rb.documents.use rb.documents.view rb.history.view rb.job_order.mails.view rb.job_order.send.use rb.lifecycle.container_dates.use rb.lifecycle.skip.use ' +
  'rb.lifecycle.step_files.use rb.lifecycle.untick.use rb.lifecycle.use rb.lifecycle.view rb.overview.view rb.reuse.use rb.shipment.add_master.use rb.shipment.cha.use ' +
  'rb.shipment.key_change_request.use rb.shipment.use rb.shipment.view rep.bookings.export.use rep.bookings.view rep.shipments.export.use rep.shipments.view ' +
  'search.global.view tracker.export.use tracker.mark_milestone.use tracker.page.view ') },
}
export const RKS_ACCESS_SET_NAMES = Object.keys(RKS_ACCESS_SETS) as RksAccessSet[]

/** What applying a set would do to a person: the ticks it adds, and those Reset would take away. */
export function setDifference(name: RksAccessSet, granted: string[], adminOnly: ReadonlySet<string> = new Set()): { add: string[]; remove: string[] } {
  const want = new Set(RKS_ACCESS_SETS[name].keys.filter((k) => !adminOnly.has(k))), have = new Set(granted)
  return { add: [...want].filter((k) => !have.has(k)), remove: granted.filter((k) => !want.has(k)) }
}
