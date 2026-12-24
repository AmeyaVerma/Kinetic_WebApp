/**
 * Which pages the simple view keeps (Siddharth, 22 Dec: "managing director he wont really do anything else rather than look at data and invoices
 * and put in the buy sell and incentive"; "all clerk/staff work you can remove from his pages"). Pages that show data stay; pages for entering,
 * matching, filing or setting things up are off his menu, and an old link to one goes to the nearest page he keeps.
 * A choice of screens only: his Admin rights are unchanged, and switching the simple view off brings every page back.
 * A list of what is kept, so a staff page added later stays off by itself.
 */
const KEPT = ['/company', '/nvocc', '/free-days', '/customer-summary', '/home', '/freight', '/mnr-tracking', '/detention', '/reports', '/finance', '/help', '/my-settings', '/my-kyc']
/** Inside a kept page: matching bills and bank lines, splitting line bills, chasing certificates, Form 16A entry, quotations and rate cards. */
const SHUT = ['/finance/zoho-bookings', '/finance/line-freight', '/finance/no-dues', '/finance/taxes', '/freight/quotations', '/freight/rate-cards']
const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`)

/** The invoice pages: his Invoicing item stands for all of them. */
const INVOICE_PAGES = ['/accounts', '/payables', '/inbox', '/portal-requests']

export function simplePageOpen(path: string, invoicing: string): boolean {
  return under(path, invoicing) || (KEPT.some((p) => under(path, p)) && !SHUT.some((p) => under(path, p)))
}
/** Where an address that is not kept goes instead; null when the page opens as asked. */
export function simpleRedirect(path: string, invoicing: string): string | null {
  if (simplePageOpen(path, invoicing)) return null
  if (INVOICE_PAGES.some((p) => under(path, p))) return invoicing
  return under(path, '/finance') ? '/finance' : under(path, '/freight') ? '/freight' : '/home'
}

/** The bell on the simple view: what waits for his approval, and a message that names him. Not cut-offs, documents, stages or Zoho. */
export const SIMPLE_NOTE_TYPES = ['invoice_approval', 'credit_note_do', 'mention', 'approval_waiting']
export const simpleNote = (n: { type: string; body: string | null }): boolean =>
  n.type === 'invoice_approval' || n.type === 'credit_note_do' || n.type === 'mention' || (n.type === 'approval_waiting' && /^(Credit|Debit) Note/.test(n.body ?? ''))
