import type { CompanyKind } from './company'

/**
 * Portal pack section 9: the one place that turns internal shipment state into the words a customer or agent sees,
 * so staff wording never leaks. Pure, so it is tested without a browser (tests/portal).
 */
export type PortalChipTone = 'purple' | 'grey' | 'amber' | 'blue' | 'green' | 'red'

export interface PortalStatus {
  label: string
  tone: PortalChipTone
  /** A line shown under the chip where the pack asks for one ("On hold, RKS will contact you"). */
  note?: string
}

export interface PortalStatusInput {
  workflowStatus?: string | null
  onHold?: boolean | null
  /** The reason in the customer's words (SQL 3802); never the internal one. */
  holdLine?: string | null
  lcClosed?: boolean | null
  lcStage?: string | null
  doIssued?: boolean | null
  hblDraftWaiting?: boolean | null
  mode?: string | null
  /** Kinetic table bookings: the booking's own status word from its boxes; null everywhere else */
  statusText?: string | null
  /** True for a booking request the company has not confirmed yet (Kinetic customer and agent requests). */
  requested?: boolean | null
}

const SHORT: Record<CompanyKind, string> = { rks: 'RKS', kinetic: 'Kinetic', fedrex: 'Fedrex' }

/** The status words of a Kinetic table booking and their colour. */
const TEXT_TONE: Record<string, PortalChipTone> = {
  Cancelled: 'grey', Closed: 'grey', Booked: 'grey', 'CRO issued': 'grey', 'Empty out': 'amber', 'Gated in': 'amber', 'BL approved': 'amber',
  Sailed: 'blue', 'BL released': 'blue', Arrived: 'blue', Delivered: 'green', 'Empty returned': 'green',
}

export function portalStatus(s: PortalStatusInput, company: CompanyKind): PortalStatus {
  const wf = (s.workflowStatus ?? '').trim().toLowerCase()
  if (wf === 'cancelled') return { label: 'Cancelled', tone: 'grey' }
  if (s.onHold || wf === 'on hold' || wf === 'hold') return { label: 'On hold', tone: 'red', note: s.holdLine || `${SHORT[company]} will contact you` }
  const word = (s.statusText ?? '').trim()
  if (word === 'Hold') return { label: 'On hold', tone: 'red', note: s.holdLine || `${SHORT[company]} will contact you` }
  if (word) return { label: word, tone: TEXT_TONE[word] ?? 'grey' }
  if (s.requested) return { label: 'Requested', tone: 'purple' }
  if (s.lcClosed || wf === 'completed' || wf === 'closed' || wf === 'returned') return { label: 'Delivered', tone: 'grey' }
  if (s.doIssued) return { label: 'DO ready', tone: 'green' }
  if (s.hblDraftWaiting) return { label: company === 'kinetic' ? 'BL draft' : 'HBL draft', tone: 'amber' }
  const stage = (s.lcStage ?? '').toLowerCase()
  if (/deliver/.test(stage)) return { label: 'Delivered', tone: 'grey' }
  if (/arriv|discharg|\bpod\b/.test(stage)) return { label: 'Arrived', tone: 'blue' }
  if (/sail|on board|transit|depart|flown|on water/.test(stage)) return { label: (s.mode ?? '').toLowerCase() === 'air' ? 'Departed' : 'Sailed', tone: 'blue' }
  if (/gate|cfs|received|stuff|handed over/.test(stage)) return { label: 'Gated in', tone: 'blue' }
  return { label: 'Booked', tone: 'grey' }
}

/** Tab buckets on the shipment list (R03): All / Active / Arriving / Delivered. */
export function portalBucket(st: PortalStatus): 'active' | 'arriving' | 'delivered' | 'other' {
  if (st.label === 'Cancelled') return 'other'
  if (st.label === 'Delivered' || st.label === 'Empty returned' || st.label === 'Closed') return 'delivered'
  if (st.label === 'Arrived' || st.label === 'DO ready') return 'arriving'
  return 'active'
}

/** Pretty names for the document slots a customer can see. */
export const DOC_SLOT_LABEL: Record<string, string> = {
  HBL: 'House BL', HBL_DRAFT: 'HBL draft', DO: 'Delivery order', CAN: 'Arrival notice', AWB: 'Air waybill', VGM: 'VGM',
  CLP: 'Container load plan', SHIPPING_BILL: 'Shipping bill', FREIGHT_CERT: 'Freight certificate', OFFLOADING_LETTER: 'Offloading letter',
  CI_PL: 'Invoice and packing list', SI: 'Shipping instructions', MSDS: 'MSDS', DO_REQUEST: 'DO request',
}

/** Invoice state on the portal (R07): Paid only from staff; Payment sent from the customer's own report. */
export function invoiceState(inv: { paidAt?: string | null; reportedAt?: string | null; dueDate?: string | null }, today: string): 'paid' | 'sent' | 'overdue' | 'due' {
  if (inv.paidAt) return 'paid'
  if (inv.reportedAt) return 'sent'
  if (inv.dueDate && inv.dueDate < today) return 'overdue'
  return 'due'
}

/** "To pay" and the other R07 counters over invoices of one currency (totalsByCurrency splits them). */
export function invoiceCounters(invs: { amount: number; paidAt?: string | null; reportedAt?: string | null; dueDate?: string | null }[], today: string) {
  const weekAhead = addDays(today, 7)
  const monthStart = today.slice(0, 8) + '01'
  let outstanding = 0, dueWeek = 0, overdue = 0, paidMonth = 0
  for (const i of invs) {
    const st = invoiceState(i, today)
    if (st === 'paid') { if ((i.paidAt ?? '').slice(0, 10) >= monthStart) paidMonth += i.amount; continue }
    outstanding += i.amount
    if (st === 'overdue') overdue += i.amount
    else if (i.dueDate && i.dueDate <= weekAhead) dueWeek += i.amount
  }
  return { outstanding, dueWeek, overdue, paidMonth }
}

/** The counters per currency, rupees first. Freight is billed in USD and local charges in INR, so one sum over both would be wrong. */
export function totalsByCurrency(invs: { currency: string; amount: number; paidAt?: string | null; reportedAt?: string | null; dueDate?: string | null }[], today: string) {
  const all = [...new Set(invs.map((i) => i.currency || 'INR'))].sort((a, b) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b)))
  return all.map((currency) => ({ currency, c: invoiceCounters(invs.filter((i) => (i.currency || 'INR') === currency), today) }))
}

export function addDays(isoDay: string, n: number): string {
  const d = new Date(isoDay + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Pack R10 tabs: which tab a notification belongs to, from its type and link. */
export type NoticeGroup = 'shipments' | 'documents' | 'invoices' | 'other'
export function noticeGroup(n: { type: string; link?: string | null }): NoticeGroup {
  const k = `${n.type} ${n.link ?? ''}`.toLowerCase()
  // the agent portal: its links say which page a notice belongs to
  if (/\/agent\/(tdr|soa)/.test(k)) return 'documents'
  if (/\/agent\/(gate-moves|requests|containers|boxes|bookings)/.test(k)) return 'shipments'
  if (/invoice|payment|receipt/.test(k)) return 'invoices'
  if (/doc|hbl|bl_|draft|do_/.test(k)) return 'documents'
  if (/ship|booking|eta|etd|arriv|sail|vessel/.test(k)) return 'shipments'
  return 'other'
}
