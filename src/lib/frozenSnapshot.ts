import type { InvoiceSnapshot } from './pdf/invoiceSnapshot'

/** What the first copy said, with only the customer's PO number (and the logo's short-lived address) from now. */
export function frozenSnapshot(live: InvoiceSnapshot, kept: InvoiceSnapshot | null | undefined): InvoiceSnapshot {
  if (!kept?.details || !kept.lines) return live
  return { ...live, ...kept, company: { ...kept.company, logoUrl: live.company.logoUrl }, details: { ...kept.details, customerPo: live.details.customerPo } }
}
