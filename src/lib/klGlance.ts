import { SOON, daysChip, daysTo, leftAfterClosing, shortDay, type ToInvoice } from './bookingGlance'

/**
 * The top of a Kinetic NVOCC booking (S12, D10): the ship over the eight stages, the one next thing to do, and what is left. The facts come from kl_booking_glance
 * (SQL 3682): the stages of kl_stages, the release rule of the House BL and the DO, the papers. Words and dates only, never an amount.
 * We issue the House BL ourselves, so it is never "to receive"; the MBL and the line's DO are. A date that is only planned never moves the ship: when it has passed the ERP asks.
 */
export interface KlStageFact { name: string; done: boolean | null; on: string | null; n: number | null; of: number | null; blank: boolean }
export interface KlHbl { no: string | null; type: string; status: string; sign: boolean; waiting: boolean; approved: boolean; back: boolean; /** the Admin sent it back, and it was not sent again (SQL 3754) */ refused?: boolean
  /** what the customer said to the draft on the portal or by mail (SQL 3820); null or missing: only the steps ticked by hand tell */ draft?: { is: 'none' | 'sent' | 'changed' | 'correction' | 'ok'; on: string | null } | null }
export interface KlWait { key: string; part: 'money' | 'paper'; detail: string; bl: boolean; do: boolean }
export interface KlGlance {
  import: boolean; /** neither end in India (SQL 3754) */ cross?: boolean; today: string
  stage_no: number; stage: string; status: string; steps: KlStageFact[]; boxes: number; ask: string | null; closed: boolean; held: boolean; cancelled: boolean
  qty: number; on_it: number; etd: string | null; eta: string | null; arrival: string | null
  cro: { no: string | null; till: string | null; used: boolean } | null
  hbl: KlHbl[]; hbl_sent: string | null; hbl_ok: string | null; hbl_out: string | null; mbl_in: string | null; mbl: string | null; line: string | null
  terms: string | null; agent_collects: boolean
  waits: KlWait[]; passes: { what: string; by: string; reason: string; on: string }[]
  line_do: { on: string | null; none: boolean } | null
  do: { no: string; on: string; till: string | null } | null; do_marked: string | null
  empties: { back: number; last_day: string | null; late: number }
  stops: string[]; open: string[]; admin: boolean
  /** imports: the IGM no. is on the booking, the arrival notice went out; the Tax Invoice waits for both */ igm?: boolean; can?: boolean
  /** Lifecycle steps whose work is done on its own page, with the day where one is known */ auto?: Record<string, string | null>
  /** closed, and still on the list of Accounts to invoice (SQL 3751) */ to_invoice?: ToInvoice
}
/** do_desk: the DO desk under Documents, where the DO itself is issued; dnd: the detention page, where days over are charged; the others are tabs of the booking */
export type KlTab = 'shipment' | 'container' | 'documents' | 'lifecycle' | 'invoicing' | 'do_desk' | 'dnd'
/** hbl: this person makes the House BLs (the documents job); the containers person has the Documents tab too, but the House BL is not his next step */
/** bill: this person makes invoices and sees their amounts; the Invoicing tab alone shows only the status, so Make would lead nowhere */
export type KlMay = ReadonlySet<KlTab | 'hbl' | 'bill'>
/** The invoice a Make button starts */
export type KlBill = 'freight' | 'local'
/** The form on Container info a button opens at once (?do=...): the CRO, the allocation, or the box to paste an import's containers in */
export type KlForm = 'cro' | 'allocate' | 'attach'
export type KlMake = KlBill | KlForm
export const isKlForm = (m: KlMake | undefined): m is KlForm => m === 'cro' || m === 'allocate' || m === 'attach'
export interface KlTodo { key: string; title: string; sub: string; chip?: { text: string; tone: 'red' | 'amber' | 'grey' }; go?: { label: string; tab: KlTab; /** opens the new invoice of this type, or this form, not only the tab */ make?: KlMake }; /** the Lifecycle step it is done on: the tab unfolds and stops there */ step?: string }

/** The tab where a stage's date is typed, or its paper made. */
export const STAGE_TAB: KlTab[] = ['shipment', 'container', 'container', 'container', 'documents', 'container', 'container', 'container']
export const STAGE_SHORT = ['Book', 'Out', 'Gate', 'Sail', 'BL', 'Arr.', 'Dlvd', 'Back']
const LAST = 7

/** Where the ship stands, 0 to 1: over the stage reached; at the far port once the booking is closed. */
export const shipAt = (g: Pick<KlGlance, 'stage_no' | 'closed'>): number => (g.closed ? 1 : Math.min(LAST, Math.max(0, g.stage_no)) / (LAST + 1) + 0.5 / (LAST + 1))

/** What stands under a stage: its date, "2 of 5", or that no date was entered. */
export function stageWords(s: KlStageFact, today: string): string {
  const some = s.of && s.n !== null && s.n > 0 && s.n < s.of ? `${s.n} of ${s.of}` : ''
  return s.on ? [shortDay(s.on, today), some].filter(Boolean).join(' · ') : s.blank ? 'No date' : some
}

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
const issued = (h: KlHbl) => h.status === 'Issued' || h.status === 'Released'
/** The House BL is with the customer: released, or issued in a form that needs no paper. */
const isOut = (h: KlHbl) => h.status === 'Released' || (h.status === 'Issued' && ['Surrender', 'Seaway', 'Express', 'RFS'].includes(h.type))
export const hblOut = (g: KlGlance): boolean => !!g.hbl_out || (g.hbl.length > 0 && g.hbl.every(isOut))
const doneDo = (g: KlGlance) => !!g.do || !!g.do_marked
const money = (g: KlGlance, door: 'bl' | 'do') => g.waits.filter((w) => w.part === 'money' && w[door])
const waits = (g: KlGlance, key: string) => g.waits.some((w) => w.key === key && (w.bl || w.do))

export interface HblStep { key: string; title: string; button: string; sub: string; tab: KlTab; mine: boolean }
/** What one House BL that is not issued needs. Asking the customer about the draft comes before the Admin, so a BL that is with the Admin or back from him is past it. */
const draftStep = (g: KlGlance, h: KlHbl): 'back' | 'issue' | 'send' | 'fix' | 'again' | 'ok' | 'sign' | 'wait' =>
  // the database takes neither the Admin's yes nor the issue without the customer's, so theirs comes first and a step ticked by hand says nothing
  h.draft && h.draft.is !== 'ok' ? ({ none: 'send', correction: 'fix', changed: 'again', sent: 'ok' } as const)[h.draft.is]
    : h.draft ? (h.approved ? 'issue' : h.waiting ? 'wait' : h.refused ? 'back' : 'sign')
    : h.approved ? 'issue' : h.waiting ? 'wait' : h.refused ? 'back' : !g.hbl_sent && !g.hbl_ok ? 'send' : !g.hbl_ok ? 'ok' : 'sign'
/** The next thing the House BL needs. `mine`: somebody here has to do it; false: we wait for somebody else. With several House BLs the one that needs a hand first, by its number. */
export function hblStep(g: KlGlance): HblStep | null {
  if (hblOut(g)) return null
  const s = (key: string, title: string, button: string, sub: string, tab: KlTab = 'documents', mine = true): HblStep => ({ key, title, button, sub, tab, mine })
  if (!g.hbl.length && g.stage_no >= 5) return s('hbl_mark', 'House BL not marked released', 'Tick House BL released', 'It was not made in the ERP', 'lifecycle')
  if (!g.hbl.length) return s('hbl_make', 'House BL draft not made', 'Make HBL draft', 'We issue it ourselves')
  const at = g.hbl.filter((h) => !isOut(h)).map((h) => ({ h, k: issued(h) ? 'release' as const : draftStep(g, h) }))
  const k = (['back', 'fix', 'issue', 'again', 'send', 'sign', 'release', 'ok', 'wait'] as const).find((x) => at.some((y) => y.k === x) && !(x === 'release' && money(g, 'bl').length))
  if (!k) return null
  const those = at.filter((y) => y.k === k).map((y) => y.h), many = those.length > 1
  const no = many ? 'House BLs' : g.hbl.length > 1 && those[0].no ? `House BL ${those[0].no}` : 'House BL', left = those.find((h) => h.type === 'Draft') ?? those[0]
  if (k === 'back') return s('hbl_back', `${no} ${many ? 'were' : 'was'} sent back`, 'Correct House BL', 'The Admin wrote why. Correct it and send it again')
  if (k === 'fix') return s('hbl_fix', `Customer asked for a correction on the ${no} draft`, 'Correct House BL', 'Open the BL, correct it and send the new draft')
  if (k === 'again') return s('hbl_again', `${no} ${many ? 'were' : 'was'} changed after the draft was sent`, 'Send new BL draft', 'Open the BL and send the draft again')
  if (k === 'send' && left.draft) return s('hbl_send', `${no} draft not sent`, 'Send BL draft', 'Open the BL and send the draft to the customer')
  if (k === 'ok' && left.draft) return s('hbl_ok', `Customer has not approved the ${no} draft`, 'Open House BL', `Sent on ${shortDay(left.draft.on, g.today)}. Tick it on the BL if they confirm on mail`, 'documents', false)
  if (k === 'send') return s('hbl_send', `${no} draft not sent`, 'Send HBL draft', 'Send it to the customer, then tick it on the Lifecycle')
  if (k === 'ok') return s('hbl_ok', `Customer has not approved the ${no} draft`, 'Tick HBL draft approved', `Sent on ${shortDay(g.hbl_sent, g.today)}`, 'lifecycle', false)
  if (k === 'sign') return s('hbl_sign', `${no} ${many ? 'need' : 'needs'} an Admin's approval`, 'Get approval', left.type === 'Draft' ? 'Choose Original, Surrender, Seaway or Express first' : 'Before it is issued')
  if (k === 'wait') return s('hbl_wait', `${no} ${many ? 'wait' : 'waits'} for an Admin's approval`, 'Approve House BL', 'Asked, not answered yet', 'documents', g.admin)
  if (k === 'issue') return s('hbl_issue', `${no} not issued`, 'Issue House BL', 'Approved, ready to issue')
  return s('hbl_release', `${no} not released`, 'Release House BL', 'Everything it waited for is here')
}

/** The one main button: the most pressing thing this person can do here, or null when there is nothing for them. */
export function klMainAction(g: KlGlance, may: KlMay): { label: string; tab: KlTab; make?: KlMake; /** which House BL work it is: its own page opens, not only the tab */ step?: string } | null {
  if (g.closed || g.cancelled || g.held) return null
  const h = hblStep(g), no = g.stage_no, sailed = no >= 3, arrived = no >= 5, imp = g.import, short = g.on_it < g.qty
  const due = !!g.empties.last_day && daysTo(g.empties.last_day, g.today) <= SOON
  const door = imp ? 'do' : 'bl' as const, dueMoney = imp ? arrived && !doneDo(g) : sailed && !hblOut(g)
  const bill = (key: string) => dueMoney && g.waits.some((w) => w.key === key && w[door])
  const expired = !!g.cro && !g.cro.used && !!g.cro.till && daysTo(g.cro.till, g.today) < 0
  const want: [boolean, string, KlTab][] = [
    // free days run out in money, so an empty that is due comes first, but only once the containers are out of our hands
    [imp && no >= 6 && due && g.empties.back < g.boxes, 'Enter empty returns', 'container'],
    [!imp && no === 0 && !g.cro, 'Issue CRO', 'container'],
    [!imp && no === 0 && expired, 'Issue CRO again', 'container'],
    [no === 0 && short, imp ? 'Attach containers' : 'Allocate containers', 'container'],
    [waits(g, 'terms'), 'Enter Prepaid or Collect', 'shipment'],
    [!!g.ask && g.boxes > 0, 'Enter dates', 'container'],
    [bill('freight'), 'Make freight invoice', 'invoicing'],
    [bill('local'), 'Make local invoice', 'invoicing'],
    [bill('agent'), 'Mark agent collected', 'documents'],
    [g.waits.some((w) => w.key.startsWith('inv:') && w[door]) && dueMoney, 'Record payment', 'invoicing'],
    [imp && arrived && no < LAST && !doneDo(g) && waits(g, 'line_do'), "Mark line's DO", 'documents'],
    [imp && arrived && no < LAST && !doneDo(g) && waits(g, 'hbl'), 'Mark House BL back', 'documents'],
    [imp && arrived && no < LAST && !doneDo(g) && !g.waits.some((w) => w.do), 'Issue DO', 'do_desk'],
    [!!h && h.mine && (no >= 1 || imp) && may.has('hbl'), h?.button ?? '', h?.tab ?? 'documents'],
    [no === 0 && g.boxes > 0 && !imp, 'Enter empty pickups', 'container'],
    [no === 1, 'Enter gate-in dates', 'container'],
    [no === 2, 'Enter sailing date', 'container'],
    [no >= 5 && no < 7, no === 5 ? 'Enter delivery dates' : 'Enter empty returns', 'container'],
    [no >= 7 && g.admin && !g.stops.length, 'Close booking', 'lifecycle'],
  ]
  for (const [on, label, tab] of want) if (on && may.has(tab) && (may.has('bill') || !/^Make .* invoice$/.test(label))) return tab === 'invoicing' && label.startsWith('Make ') ? { label, tab, make: label === 'Make local invoice' ? 'local' : 'freight' }
    : label.startsWith('Issue CRO') ? { label, tab, make: 'cro' } : label === 'Allocate containers' ? { label, tab, make: 'allocate' } : label === 'Attach containers' ? { label, tab, make: 'attach' }
    : h && label === h.button ? { label, tab, step: h.key } : { label, tab }
  return null
}

/** "What is left", the most pressing first. */
export function klWhatIsLeft(g: KlGlance, may: KlMay): KlTodo[] {
  if (g.cancelled) return []
  if (g.closed) return leftAfterClosing(g.to_invoice).map((x) => ({ ...x, ...(may.has('invoicing') ? { go: { label: 'Open', tab: 'invoicing' as const } } : {}) }))
  const out: (KlTodo & { rank: number })[] = [], t = g.today, no = g.stage_no, imp = g.import
  const go = (label: string, tab: KlTab, make?: KlForm) => (may.has(tab) ? { label, tab, ...(make ? { make } : {}) } : undefined)
  const make = (bill: KlBill) => (may.has('invoicing') && may.has('bill') ? { label: 'Make', tab: 'invoicing' as const, make: bill } : undefined), waitsFor = may.has('bill') || !may.size ? '' : '. Waiting for Accounts'
  const add = (rank: number, x: KlTodo) => out.push({ ...x, rank })
  const rest = g.boxes - g.empties.back, doOut = doneDo(g), blOut = hblOut(g)
  if (g.boxes > 0 && rest > 0 && no >= (imp ? 5 : 6)) {
    const chip = g.empties.last_day ? daysChip(g.empties.last_day, t) : undefined
    add(chip?.tone === 'red' ? 0 : chip?.tone === 'amber' ? 1 : 5, { key: 'empties', title: `${n(rest, 'empty', 'empties')} to return`, sub: g.empties.last_day ? `Last day ${shortDay(g.empties.last_day, t)}` : 'No last day yet', chip, ...(chip ? {} : { go: go('Open', 'container') }) })
  }
  if (g.ask) add(1.5, { key: 'ask', title: 'A date is missing', sub: g.ask, go: g.boxes ? go('Enter', 'container') : undefined })
  if (no === 0 && !imp) {
    if (!g.cro) add(1.2, { key: 'cro', title: 'Pickup order (CRO) not issued', sub: 'The depot needs it for the empties', go: go('Issue', 'container', 'cro') })
    else if (g.cro && !g.cro.used && g.cro.till && daysTo(g.cro.till, t) < 0) add(1, { key: 'cro', title: 'Pickup order (CRO) has expired', sub: `Valid till ${shortDay(g.cro.till, t)}, no container picked up`, go: go('Issue again', 'container', 'cro') })
  }
  if (g.on_it < g.qty && no === 0) add(2, { key: 'alloc', title: `${n(g.qty - g.on_it, 'container')} to ${imp ? 'attach' : 'allocate'}`, sub: `${g.on_it} of ${g.qty} on the booking`, go: go(imp ? 'Attach' : 'Allocate', 'container', imp ? 'attach' : 'allocate') })
  // what the House BL (export) or the DO (import) waits for. Once it is out these are only needed before closing
  const gone = imp ? doOut : blOut, soon = imp ? no >= 5 : no >= 3, what = imp ? 'the DO goes out' : 'the House BL is released'
  if (!gone) {
    // every empty is back: the DO itself has done its work, only the money is still asked for
    const over = no >= LAST, list = g.waits.filter((w) => (imp ? w.do : w.bl) && !(over && w.part === 'paper')), r = soon ? 2 : 6, sub = over ? 'Needed before closing' : `Needed before ${what}`
    for (const w of list) {
      if (w.key === 'terms') add(2, { key: w.key, title: 'Prepaid or Collect not set', sub: 'It decides who collects the freight', go: go('Enter', 'shipment') })
      else if (w.key === 'freight') add(r, { key: w.key, title: 'Freight invoice not made', sub: `${sub}${waitsFor}`, go: make('freight') })
      else if (w.key === 'local') add(r, { key: w.key, title: 'Local invoice not made', sub: `${sub}${waitsFor}`, go: make('local') })
      else if (w.key === 'agent') add(r, { key: w.key, title: "Agent's confirmation not marked", sub: `The agent collects this freight. ${sub}`, go: go('Mark', 'documents') })
      else if (w.key === 'hbl') add(r + 0.2, { key: w.key, title: 'Original House BL not back', sub: `Or surrendered, seaway or express. ${sub}`, go: go('Mark', 'documents') })
      else if (w.key === 'line_do') add(r + 0.1, { key: w.key, title: "Line's DO not received", sub, go: go('Mark', 'documents') })
      else if (w.key.startsWith('note:')) add(r, { key: w.key, title: 'A credit note waits for an Admin', sub: w.detail, go: go('Open', 'invoicing') })
    }
    const bills = list.filter((w) => w.key.startsWith('inv:'))
    if (bills.length) add(r, { key: 'pay', title: bills.length === 1 ? 'Customer has not paid' : `${bills.length} invoices not paid`, sub: bills.length === 1 ? bills[0].detail : sub, go: go('Open', 'invoicing') })
    if (imp && no >= 5 && !over && !list.length) add(1.8, { key: 'do', title: 'DO not issued', sub: 'Everything it waited for is here', go: go('Issue', 'do_desk') })
  }
  const h = hblStep(g)
  if (h && (no >= 1 || imp)) add(no >= 3 ? 3 : 4, { key: h.key, title: h.title, sub: h.sub, ...(h.mine ? { go: go(h.key === 'hbl_make' ? 'Make' : 'Open', h.tab), step: h.key } : {}) })
  // both stand on the Tax Invoice's list of papers, also after the DO went out
  if (imp && no >= 5 && g.can === false) add(3.4, { key: 'can', title: 'Arrival notice not sent', sub: 'The Tax Invoice needs it', go: go('Open', 'documents'), step: 'lc_can_sent' })
  if (imp && no >= 5 && g.igm === false) add(3.5, { key: 'igm', title: 'IGM no. not entered', sub: 'The Tax Invoice needs the number itself', go: go('Enter', 'shipment') })
  if (!imp && no >= 3 && !g.mbl_in && !g.mbl) add(4, { key: 'mbl', title: 'MBL not received from the line', sub: 'The ship has sailed', go: go('Open', 'lifecycle') })
  if (no >= 7) {
    g.stops.slice(0, 3).forEach((x, i) => add(6 + i / 10, { key: `stop${i}`, title: `${x[0].toUpperCase()}${x.slice(1)}`, sub: 'Needed before closing', go: go('Open', /detention/.test(x) ? 'dnd' : /free days|container|Customs/.test(x) ? 'container' : /invoice|repair/i.test(x) ? 'invoicing' : 'lifecycle') }))
    // what may stay open when it closes, an invoice never made among it, is said beside what stops it, not only once nothing does
    if (g.stops.length && g.open.length) add(6.5, { key: 'open', title: 'Also still open', sub: `${g.open.map((x) => `${x[0].toUpperCase()}${x.slice(1)}`).join('; ')}. It can be closed without, with a reason` })
    if (!g.stops.length) add(6, { key: 'close', title: 'Ready to close', sub: g.open.length ? `Still open: ${g.open.join('; ')}` : 'Everything is back, paid and settled', go: g.admin ? go('Close', 'lifecycle') : undefined })
  }
  return out.sort((a, b) => a.rank - b.rank).map(({ rank: _r, ...x }) => x)
}
/** Export, Import or Cross trade, as the list and the booking page say it. */
export const klKind = (g: Pick<KlGlance, 'import' | 'cross'>): 'export' | 'import' | 'cross trade' => (g.cross ? 'cross trade' : g.import ? 'import' : 'export')
/** The line's MBL in words: its number, or the day it was ticked as received; null when neither. */
export const mblWords = (g: Pick<KlGlance, 'mbl' | 'mbl_in' | 'today'>): string | null => g.mbl ?? (g.mbl_in ? `Received ${shortDay(g.mbl_in, g.today)}, no number typed` : null)
/** What needs somebody now, in one short line under the stages. Empty when nothing does. */
export function klAlertLine(g: KlGlance): string {
  if (g.closed || g.cancelled) return ''
  const late = g.empties.late > 0 ? `${n(g.empties.late, 'container')} past the last free day` : ''
  return [g.held ? '' : g.ask ?? '', late].filter(Boolean).join(' ')
}
