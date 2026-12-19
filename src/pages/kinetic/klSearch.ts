/**
 * Feature 10 (19 Dec, "Go with this"): the one search box, Kinetic's side.
 *
 * The box itself is the shared top-bar search (components/layout/GlobalSearch.tsx, used by RKS and Kinetic). RKS keeps its own
 * sources there; this file adds what only Kinetic has: NVOCC bookings and every number on them (KLNVO booking no., HBL KLMTD
 * series, MBL, IGM, DO, shipping bill, customer reference), the boxes on a booking, BLs, KLINV invoices and proformas, parties by
 * name, code or GSTIN with typo-tolerant names, and agents. Everything stays inside the open company, and nothing that carries
 * buy, rebate, profit or rates is read here, so staff and Admins see the same hits.
 *
 * The matching rules are pure (no React, no database) so tests/kinetic/search.test.mjs checks them offline.
 */

export type KlHitGroup = 'Bookings' | 'Containers' | 'Bills of Lading' | 'Invoices' | 'Parties' | 'Agents'
export type KlHit = { id: string; group: KlHitGroup; title: string; subtitle: string; to: string }

/* ── Text rules ─────────────────────────────────────────────────────────────────────────────────────────── */

/** Upper case with spaces, dashes, slashes and dots taken out, so "TGHU-123 4567" and "tghu1234567" match the same box. */
export const klCompact = (s: string | null | undefined): string => String(s ?? '').toUpperCase().replace(/[\s\-/.]+/g, '')

/** The words of a search, upper case, each at least 2 characters, longest first. */
export function klWords(q: string): string[] {
  return [...new Set(q.toUpperCase().split(/[\s,]+/).map((w) => w.replace(/[^A-Z0-9&]/g, '')).filter((w) => w.length >= 2))].sort((a, b) => b.length - a.length)
}

/**
 * The number a search is about, if it is one: the whole search with spaces and dashes taken out, when that is letters and
 * digits only and has a digit ("TGHU 123 4567", "klinv-2627-5"). Null for names and for several words that are not one number.
 */
export function klNumberNeedle(q: string): string | null {
  const c = klCompact(q).replace(/[^A-Z0-9]/g, '')
  return c.length >= 4 && /\d/.test(c) && klCompact(q) === c ? c : null
}

/** Damerau-Levenshtein distance, stopped early once it passes `max` (returns max + 1 then). */
export function klEditDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  const rows = a.length + 1
  const cols = b.length + 1
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)))
  for (let i = 1; i < rows; i++) {
    let rowMin = Infinity
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1)
      d[i][j] = v
      if (v < rowMin) rowMin = v
    }
    if (rowMin > max) return max + 1
  }
  return d[a.length][b.length]
}

/** How many typing slips a word of this length may have and still count: none under 4 letters, 1 up to 6, 2 from 7. */
export const klSlipsAllowed = (len: number): number => (len < 4 ? 0 : len <= 6 ? 1 : 2)

/**
 * Does one search word fit one name word? Exactly, as the start of it, or (for words of 4+ letters) with a slip or two:
 * "MAERKS" finds "MAERSK", "RELIENCE" finds "RELIANCE", "SHIPP" finds "SHIPPING".
 */
export function klWordFits(word: string, nameWord: string): 'exact' | 'fuzzy' | null {
  if (!word || !nameWord) return null
  if (nameWord.includes(word)) return 'exact'
  const slips = klSlipsAllowed(word.length)
  if (slips === 0) return null
  if (klEditDistance(word, nameWord, slips) <= slips) return 'fuzzy'
  // A slip in the start of a longer word ("SHIPIN" for "SHIPPING")
  if (nameWord.length > word.length && klEditDistance(word, nameWord.slice(0, word.length), slips) <= slips) return 'fuzzy'
  return null
}

/**
 * Score a record's text fields against the search words: every word has to be found somewhere. Numbers (anything with a digit)
 * match exactly only, with spaces and dashes ignored, so a last 4-6 digits of a box or BL is enough but a wrong digit never is.
 * Returns null when a word is missing, else a score (lower is better: exact beats a slip). Slips are allowed only in
 * `fuzzyFields` (names), so a booking is never found by a near-miss on a port or a vessel.
 */
export function klScore(words: string[], fields: (string | null | undefined)[], fuzzyFields: (string | null | undefined)[] = fields): number | null {
  const compactFields = fields.map(klCompact).filter(Boolean)
  if (compactFields.length === 0 || words.length === 0) return null
  const nameWords = fuzzyFields.flatMap((f) => String(f ?? '').toUpperCase().split(/[^A-Z0-9&]+/)).filter(Boolean)
  let score = 0
  for (const w of words) {
    if (compactFields.some((f) => f.includes(w))) continue
    if (/\d/.test(w)) return null
    let best: 'exact' | 'fuzzy' | null = null
    for (const n of nameWords) {
      const fit = klWordFits(w, n)
      if (fit === 'exact') { best = 'exact'; break }
      if (fit === 'fuzzy') best = 'fuzzy'
    }
    if (!best) return null
    score += best === 'exact' ? 0 : 1
  }
  return score
}

/* ── NVOCC bookings ─────────────────────────────────────────────────────────────────────────────────────── */

export type KlBookingRow = {
  id: string
  booking_ref: string | null
  direction: string | null
  workflow_status: string | null
  booking_party_name: string | null
  shipper: string | null
  consignee: string | null
  pol: string | null
  pod: string | null
  vessel_name: string | null
  voyage_no: string | null
  mbl_no: string | null
  hbl_no: string | null
  igm_no: string | null
  do_number: string | null
  sb_number: string | null
  customer_reference: string | null
  container_nos: string[] | null
  container_details: { containerNo?: string | null }[] | null
  booking_containers?: { containers: { container_no: string | null } | null }[] | null
  voided: boolean | null
  cancelled: boolean | null
  created_at: string | null
}

/** Every box number on a booking: allotted boxes, the typed list and the container sheet, once each. */
export function klBookingBoxes(r: KlBookingRow): string[] {
  const all = [
    ...(r.booking_containers ?? []).map((b) => b.containers?.container_no),
    ...(r.container_nos ?? []),
    ...(Array.isArray(r.container_details) ? r.container_details.map((c) => c?.containerNo) : []),
  ]
  return [...new Set(all.map(klCompact).filter((x) => x.length >= 4))]
}

const dirLabel = (d: string | null): string => (d ? d.charAt(0).toUpperCase() + d.slice(1).toLowerCase() : '')
const stageLabel = (r: KlBookingRow): string => (r.voided ? 'Voided' : r.workflow_status === 'Hold' ? 'On hold' : r.workflow_status || '')

/** Which number a search found the booking by, said in the result ("HBL KLMTD…", "IGM 2345678"), and the tab that shows it. */
function bookingVia(r: KlBookingRow, words: string[]): { label: string; tab: string } {
  const has = (v: string | null | undefined) => !!v && words.some((w) => klCompact(v).includes(w))
  if (has(r.booking_ref)) return { label: '', tab: '' }
  if (has(r.hbl_no)) return { label: `HBL ${r.hbl_no}`, tab: 'documents' }
  if (has(r.mbl_no)) return { label: `MBL ${r.mbl_no}`, tab: 'documents' }
  if (has(r.igm_no)) return { label: `IGM ${r.igm_no}`, tab: 'shipment' }
  if (has(r.do_number)) return { label: `DO ${r.do_number}`, tab: 'shipment' }
  if (has(r.sb_number)) return { label: `SB ${r.sb_number}`, tab: 'shipment' }
  if (has(r.customer_reference)) return { label: `Ref ${r.customer_reference}`, tab: '' }
  if (has(r.vessel_name) || has(r.voyage_no)) return { label: [r.vessel_name, r.voyage_no].filter(Boolean).join(' '), tab: 'shipment' }
  if (has(r.shipper) && !has(r.booking_party_name)) return { label: `Shipper ${r.shipper}`, tab: 'shipment' }
  if (has(r.consignee) && !has(r.booking_party_name)) return { label: `Consignee ${r.consignee}`, tab: 'shipment' }
  return { label: '', tab: '' }
}

const withTab = (to: string, tab: string): string => (tab ? `${to}?tab=${tab}` : to)

/** NVOCC bookings and the boxes on them that fit the search, newest booking first among equal scores. */
export function klMatchBookings(rows: KlBookingRow[], q: string, cap: number): { bookings: KlHit[]; boxes: KlHit[] } {
  const words = klWords(q)
  if (words.length === 0) return { bookings: [], boxes: [] }
  const boxNeedle = klNumberNeedle(q)
  const scored: { r: KlBookingRow; s: number }[] = []
  const boxes: { hit: KlHit; at: string }[] = []
  for (const r of rows) {
    const ref = r.booking_ref ?? r.id
    const nos = klBookingBoxes(r)
    // A box number search lists the box under Containers and opens the booking's Container info tab
    if (boxNeedle) {
      for (const no of nos.filter((n) => n.includes(boxNeedle))) {
        boxes.push({
          at: r.created_at ?? '',
          hit: { id: `${r.id}-${no}`, group: 'Containers', title: no, subtitle: [`On ${ref}`, stageLabel(r), r.booking_party_name].filter(Boolean).join(' · '), to: withTab(`/nvocc/${ref}`, 'container') },
        })
      }
    }
    const s = klScore(words, [r.booking_ref, r.hbl_no, r.mbl_no, r.igm_no, r.do_number, r.sb_number, r.customer_reference, r.booking_party_name, r.shipper, r.consignee, r.vessel_name, r.voyage_no, r.pol, r.pod], [r.booking_party_name, r.shipper, r.consignee])
    if (s !== null) scored.push({ r, s })
  }
  scored.sort((a, b) => a.s - b.s || String(b.r.created_at ?? '').localeCompare(String(a.r.created_at ?? '')))
  boxes.sort((a, b) => b.at.localeCompare(a.at))
  return {
    bookings: scored.slice(0, cap).map(({ r }) => {
      const ref = r.booking_ref ?? r.id
      const via = bookingVia(r, words)
      return {
        id: r.id,
        group: 'Bookings' as const,
        title: ref,
        subtitle: [['NVOCC', dirLabel(r.direction)].filter(Boolean).join(' '), stageLabel(r), via.label, r.booking_party_name, `${r.pol || '—'} → ${r.pod || '—'}`].filter(Boolean).join(' · '),
        to: withTab(`/nvocc/${ref}`, via.tab),
      }
    }),
    boxes: boxes.slice(0, cap).map((b) => b.hit),
  }
}

/* ── Parties and agents ─────────────────────────────────────────────────────────────────────────────────── */

export type KlPartyRow = { id: string; code: string | null; display_name: string | null; legal_name: string | null; city: string | null; gstin: string | null; aliases_text: string | null }
export type KlAgentRow = { id: string; code: string | null; name: string | null; legal_name: string | null; country: string | null; city: string | null }

/** Parties by name, code, GSTIN or alias; a name may carry a typing slip or two. Exact fits come first. */
export function klMatchParties(rows: KlPartyRow[], q: string, cap: number): KlHit[] {
  const words = klWords(q)
  if (words.length === 0) return []
  return rows
    .map((p) => ({ p, s: klScore(words, [p.display_name, p.legal_name, p.code, p.gstin, p.aliases_text], [p.display_name, p.legal_name, p.aliases_text]) }))
    .filter((x): x is { p: KlPartyRow; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || String(a.p.display_name || a.p.legal_name).localeCompare(String(b.p.display_name || b.p.legal_name)))
    .slice(0, cap)
    .map(({ p, s }) => ({
      id: p.id,
      group: 'Parties' as const,
      title: p.display_name || p.legal_name || p.code || 'Party',
      subtitle: [p.code, p.city, p.gstin && words.some((w) => klCompact(p.gstin).includes(w)) ? `GSTIN ${p.gstin}` : '', s > 0 ? 'Close match' : ''].filter(Boolean).join(' · ') || 'Party',
      to: `/master/parties/${p.code ?? p.id}`,
    }))
}

export function klMatchAgents(rows: KlAgentRow[], q: string, cap: number): KlHit[] {
  const words = klWords(q)
  if (words.length === 0) return []
  return rows
    .map((a) => ({ a, s: klScore(words, [a.name, a.legal_name, a.code], [a.name, a.legal_name]) }))
    .filter((x): x is { a: KlAgentRow; s: number } => x.s !== null)
    .sort((x, y) => x.s - y.s || String(x.a.name).localeCompare(String(y.a.name)))
    .slice(0, cap)
    .map(({ a, s }) => ({
      id: a.id,
      group: 'Agents' as const,
      title: a.name || a.legal_name || a.code || 'Agent',
      subtitle: ['Agent', a.code, [a.city, a.country].filter(Boolean).join(', '), s > 0 ? 'Close match' : ''].filter(Boolean).join(' · '),
      to: `/agents/${a.id}`,
    }))
}

/* ── Recent searches and opened jobs ────────────────────────────────────────────────────────────────────── */

export type KlRecentOpen = { title: string; subtitle: string; to: string }
export type KlRecents = { searches: string[]; opened: KlRecentOpen[] }
export const KL_RECENT_MAX = 10

/** Put a search at the top, once, ten kept. Searches shorter than 2 characters are not kept. */
export function klPushSearch(r: KlRecents, q: string): KlRecents {
  const t = q.trim()
  if (t.length < 2) return r
  return { ...r, searches: [t, ...r.searches.filter((x) => x.toUpperCase() !== t.toUpperCase())].slice(0, KL_RECENT_MAX) }
}

/** Put an opened job or record at the top, once (by its page, ignoring the tab), ten kept. A richer subtitle is kept over a bare one. */
export function klPushOpened(r: KlRecents, o: KlRecentOpen): KlRecents {
  const page = (to: string) => to.split('?')[0]
  const old = r.opened.find((x) => page(x.to) === page(o.to))
  const keep = old && !o.subtitle && old.subtitle ? { ...o, subtitle: old.subtitle } : o
  return { ...r, opened: [keep, ...r.opened.filter((x) => page(x.to) !== page(o.to))].slice(0, KL_RECENT_MAX) }
}

/** A booking or job page the user opened from anywhere (not only from the search), read from the address. */
export function klOpenedFromPath(pathname: string): KlRecentOpen | null {
  const m = /^\/(nvocc|freight)\/([^/?#]+)$/.exec(pathname)
  if (!m) return null
  const ref = decodeURIComponent(m[2])
  if (/^(new|quotations|reports|enquiries)$/i.test(ref)) return null
  return { title: ref, subtitle: m[1] === 'nvocc' ? 'NVOCC booking' : 'Freight job', to: pathname }
}

export function klReadRecents(raw: string | null): KlRecents {
  try {
    const x = JSON.parse(raw ?? '') as Partial<KlRecents>
    return {
      searches: Array.isArray(x.searches) ? x.searches.filter((s) => typeof s === 'string').slice(0, KL_RECENT_MAX) : [],
      opened: Array.isArray(x.opened) ? x.opened.filter((o) => o && typeof o.to === 'string' && o.to.startsWith('/') && typeof o.title === 'string').slice(0, KL_RECENT_MAX) : [],
    }
  } catch {
    return { searches: [], opened: [] }
  }
}
