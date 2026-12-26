/**
 * What the top search (Ctrl K) can do besides finding records: open a page of the person's own menu, or start something new,
 * for a customer or on a booking when one is typed ("new booking for asian paints", "new invoice kapoor").
 * Pure, so tests/ui/search-actions.test.mjs runs it without a browser.
 */
export interface SearchAction { id: string; title: string; subtitle: string; to: string; /** more words that find it */ also?: string }
export type AskKind = 'booking' | 'invoice'

const START = 'new|create|add|make|raise|start'
const ASK = new RegExp(`^(?:${START})\\s+(?:nvocc\\s+|freight\\s+|ff\\s+|sales\\s+|proforma\\s+)?(booking|bookings|job|shipment|invoice|invoices|proforma)\\s+(?:(?:for|on|to)\\s+)?(.+)$`, 'i')

/** "new booking for X": what is asked, and X, which the record search then looks for. null when nothing follows, or it is a plain search. */
export function parseAsk(typed: string): { kind: AskKind; rest: string } | null {
  const m = ASK.exec(typed.trim().replace(/\s+/g, ' '))
  if (!m || /^(for|on|to)$/i.test(m[2])) return null
  return { kind: /^(invoice|proforma)/i.test(m[1]) ? 'invoice' : 'booking', rest: m[2] }
}

const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

/** The actions whose own words start with every word typed; the ones whose name starts with it first. */
export function matchActions(typed: string, all: SearchAction[], cap = 5): SearchAction[] {
  const typedWords = wordsOf(typed).filter((w) => !['the', 'a', 'an', 'to', 'go', 'open', 'show', 'for', 'and'].includes(w))
  if (!typedWords.length || typedWords.join('').length < 2) return []
  const rank = (a: SearchAction) => (wordsOf(a.title.replace(/^Open /, ''))[0]?.startsWith(typedWords[0]) ? 0 : 1)
  return all
    .filter((a) => { const own = wordsOf(`${a.title} ${a.also ?? ''}`); return typedWords.every((w) => own.some((o) => o.startsWith(w))) })
    .map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).slice(0, cap).map((x) => x.a)
}

/** Links that open a new booking with the customer filled in, and a new invoice on a booking. */
export const newBookingFor = (page: '/freight' | '/nvocc', party: string) => `${page}?new=1&party=${encodeURIComponent(party)}`
export const newInvoiceOn = (bookingPath: string) => `${bookingPath}?tab=invoicing&new=sales`
