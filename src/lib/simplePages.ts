/**
 * Which pages the simple view keeps (Siddharth, 22 Dec: "managing director he wont really do anything else rather than look at data and invoices
 * and put in the buy sell and incentive"; "all clerk/staff work you can remove from his pages"). Pages that show data stay; pages for entering,
 * matching, filing or setting things up are off his menu, and an old link to one goes to the nearest page he keeps.
 * A choice of screens only: his Admin rights are unchanged, and switching the simple view off brings every page back.
 * A list of what is kept, so a staff page added later stays off by itself.
 */
const KEPT = ['/company', '/profit', '/money', '/alerts', '/rates', '/quick-booking', '/nvocc', '/free-days', '/customer-summary', '/home', '/freight', '/mnr-tracking', '/detention', '/reports', '/finance', '/local-charges', '/help', '/me', '/my-settings', '/my-kyc'] // /me since 30 Dec: Capt. Khurana's Sales and Tracker lists
/**
 * The MD view (audit F160, 25 Dec 2026; Kinetic by the switch md_view) also keeps the agent SOA, an agent's own page (where the country a debit note needs is filled in),
 * customers, and Everything with the pages it opens: fleet, documents, delivery orders and Kinetic's approvals (a House BL carries our signature).
 * Kinetic's simple view without the switch does not have them.
 */
const KEPT_MD = ['/soa', '/agents', '/customers', '/everything', '/fleet', '/documents', '/delivery-orders', '/approvals', '/bl-approvals']
/** Inside a kept page: matching bills and bank lines, splitting line bills, chasing certificates, Form 16A entry, quotations and rate cards. */
const SHUT = ['/finance/zoho-bookings', '/finance/line-freight', '/finance/no-dues', '/finance/taxes', '/freight/quotations', '/freight/rate-cards']
const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

/** The invoice pages: his Invoicing item stands for all of them. */
const INVOICE_PAGES = ['/accounts', '/payables', '/inbox', '/portal-requests']

export function simplePageOpen(path: string, invoicing: string, md = false): boolean {
  return under(path, invoicing) || (md && KEPT_MD.some((p) => under(path, p))) || (KEPT.some((p) => under(path, p)) && !SHUT.some((p) => under(path, p)))
}
/** Where an address that is not kept goes instead; null when the page opens as asked. */
export function simpleRedirect(path: string, invoicing: string, md = false): string | null {
  if (simplePageOpen(path, invoicing, md)) return null
  if (INVOICE_PAGES.some((p) => under(path, p))) return invoicing
  return under(path, '/finance') ? '/finance' : under(path, '/freight') ? '/freight' : '/home'
}

/** The report pages that sit inside Company report on the RKS MD view, so the menu always fits (mockup 1): the row above them and Company report. */
export const MD_REPORTS: { path: string; label: string }[] = [
  { path: '/company', label: 'Company report' }, { path: '/customer-summary', label: 'Customer summary' }, { path: '/reports', label: 'Reports' }, { path: '/finance', label: 'Finance' },
]
export const mdReportOf = (path: string): string | null => MD_REPORTS.find((r) => under(path, r.path))?.path ?? null

/** The bell on the simple view: what waits for his approval, and a message that names him. Not cut-offs, documents, stages or Zoho.
 *  RKS (the owner's rule for container notices, 25 Dec): also a container past its last day, which the database sends to Capt. Khurana, an SOA reopened, and staff asking to go ahead without full KYC. */
export const MD_NOTE_TYPES = ['detention_started', 'soa_reopened']
export const SIMPLE_NOTE_TYPES = ['invoice_approval', 'credit_note_do', 'mention', 'approval_waiting', 'request_decided']
/** SQL 4042: a proforma he had approved was sent back by somebody else. No other decision comes here. */
const approvedThenRejected = (n: { type: string; title?: string | null }): boolean => n.type === 'request_decided' && / you approved was rejected/.test(n.title ?? '')
export const simpleNote = (n: { type: string; title?: string | null; body: string | null; live?: boolean }, md = false): boolean =>
  (md && !n.live && (MD_NOTE_TYPES.includes(n.type) || (n.type === 'approval_waiting' && /^(Reminder: )?KYC approval/.test(n.title ?? '')))) || approvedThenRejected(n) || n.type === 'invoice_approval' || n.type === 'credit_note_do' || n.type === 'mention' || (n.type === 'approval_waiting' && /^(Credit|Debit) Note/.test(n.body ?? ''))
