/**
 * The top of the RKS booking page (mockup 5, RKS audit F176 and F185): what needs somebody, what is left, and the one next thing to do. The facts come from
 * rks_booking_glance (SQL 3395): words and dates, never an amount. Kinetic freight uses the same page (SQL 3680).
 */
export interface Glance {
  import: boolean; booked: string | null; sailed: boolean; sailed_on: string | null; arrived: boolean; arrived_on: string | null; eta: string | null
  pay: 'Paid' | 'Pending' | 'Not invoiced'; paid_on: string | null; freight_missing: boolean; local_missing: boolean
  do_on: string | null; do_skipped: boolean; do_in: boolean; do_valid: string | null
  bl_on: string | null; gated: number; gated_on: string | null; cutoff: string | null
  boxes: number; no_number: number; back: number; back_on: string | null; last_day: string | null; no_last_day: boolean
  closed_on: string | null; today: string
  /** Kinetic only (SQL 3680): the agent collects the freight (import on a Prepaid, export on a Collect House BL) and the day the agent confirmed it; the House BL says neither;
   *  a credit note waits for an Admin's yes. The DO waits for the same things. */
  agent_collects?: boolean; agent_on?: string | null; terms_missing?: boolean; credit_waiting?: boolean
  to_invoice?: ToInvoice
}
/** Kinetic only (SQL 3751): the booking is closed and still on the list of Accounts to invoice, in the words of that list. */
export interface ToInvoice { part: 'freight' | 'local' | 'both'; proforma: boolean; /** which of them has a proforma (SQL 4037); not there: not known */ proforma_parts?: string[] }
/** done: behind us. alert: needs somebody (late, or due within SOON days). now: the next one. todo: later. */
export type StopState = 'done' | 'alert' | 'now' | 'todo'
export interface Stop { key: string; label: string; sub: string; state: StopState }
export type TabName = 'shipment' | 'container' | 'documents' | 'lifecycle' | 'invoicing'
export interface Todo { key: string; title: string; sub: string; chip?: { text: string; tone: 'red' | 'amber' | 'grey' }; go?: { label: string; tab: TabName; /** opens the new invoice itself, of this type */ make?: 'freight' | 'local'; /** the Lifecycle step to bring into sight */ step?: string } }

export const SOON = 5
const ms = (d: string) => Date.parse(`${d.slice(0, 10)}T00:00:00Z`)
export const daysTo = (d: string, today: string): number => Math.round((ms(d) - ms(today)) / 86_400_000)
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "4 Dec", with the year only when it is not this one. */
export const shortDay = (d: string | null | undefined, today: string): string => (d ? `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}${d.slice(0, 4) === today.slice(0, 4) ? '' : ` ${d.slice(0, 4)}`}` : '')
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`
/** "today", "4 days", "2 days late" */
export const daysChip = (d: string, today: string): { text: string; tone: 'red' | 'amber' | 'grey' } => {
  const k = daysTo(d, today)
  return k < 0 ? { text: `${n(-k, 'day')} late`, tone: 'red' } : k === 0 ? { text: 'Today', tone: 'red' } : { text: n(k, 'day'), tone: k <= SOON ? 'amber' : 'grey' }
}

/** Every customer invoice is made and paid. A booking with only one of the two invoices made is not paid yet. */
export const fullyPaid = (g: Glance): boolean => g.pay === 'Paid' && !g.freight_missing && !g.local_missing
/** Nothing but the payments holds the DO back (Kinetic: the agent's confirmation, the freight terms, a credit note). Always true at RKS. */
const doClear = (g: Glance): boolean => !g.import || (!(g.agent_collects && !g.agent_on) && !g.terms_missing && !g.credit_waiting)
const payWords = (g: Glance): string => (g.pay === 'Pending' ? 'Not paid yet' : g.freight_missing && g.local_missing ? 'No invoice yet' : g.freight_missing ? 'Freight invoice missing' : 'Local invoice missing')

/** `quiet`: a booking that is cancelled or on hold. Its stops say where it is and ask for nothing, except empties that are due: detention runs on during a hold. */
export function stopsOf(g: Glance, quiet = false): Stop[] {
  const t = g.today, day = (d: string | null) => shortDay(d, t)
  const paid = fullyPaid(g), released = !!g.do_on || g.do_skipped, allBack = g.boxes > 0 && g.back >= g.boxes
  const emptiesDue = !!g.last_day && daysTo(g.last_day, t) <= SOON
  const s = (key: string, label: string, done: boolean, sub: string, alert = false): Stop => ({ key, label, sub, state: done ? 'done' : alert ? 'alert' : 'todo' })
  const booked = s('booked', 'Booked', true, day(g.booked))
  const sailed = s('sailed', 'Sailed', g.sailed, g.sailed_on ? (g.sailed ? day(g.sailed_on) : `ETD ${day(g.sailed_on)}`) : 'No ETD', !g.sailed && !!g.sailed_on && daysTo(g.sailed_on, t) < 0)
  const arrived = s('arrived', 'Arrived', g.arrived, g.arrived ? day(g.arrived_on ?? g.eta) : g.eta ? `ETA ${day(g.eta)}` : 'No ETA', !g.arrived && g.sailed && (!g.eta || daysTo(g.eta, t) < 0))
  const pay = s('paid', 'Paid', paid, paid ? day(g.paid_on) : payWords(g), g.arrived)
  const closed = s('closed', 'Closed', !!g.closed_on, day(g.closed_on))
  const list = g.import ? [
    booked, sailed, arrived, pay,
    s('do', 'DO released', released, g.do_on ? day(g.do_on) : g.do_skipped ? 'Not needed' : g.do_in ? 'DO is here' : '', !!g.do_in && paid && doClear(g)),
    s('empties', 'Empties back', allBack, allBack ? day(g.back_on) : g.boxes ? `${g.back} of ${g.boxes}${g.last_day ? ` · by ${day(g.last_day)}` : ''}` : '', emptiesDue),
    closed,
  ] : [
    booked,
    // an export that has sailed was gated in, whether or not each container's date was typed
    s('gate', 'Gated in', g.sailed || (g.boxes > 0 && g.gated >= g.boxes), g.gated_on ? day(g.gated_on) : g.boxes && !g.sailed ? `${g.gated} of ${g.boxes}${g.cutoff ? ` · by ${day(g.cutoff)}` : ''}` : '', !!g.cutoff && daysTo(g.cutoff, t) <= 2),
    sailed, s('bl', 'BL released', !!g.bl_on, day(g.bl_on)), arrived, pay, closed,
  ]
  if (quiet || g.closed_on) { for (const x of list) if (x.state === 'alert' && (g.closed_on || x.key !== 'empties')) x.state = 'todo'; return list }
  if (!list.some((x) => x.state === 'alert')) { const next = list.find((x) => x.state === 'todo'); if (next) next.state = 'now' }
  return list
}

const NOT_YET: Record<string, string> = { sailed: 'Not sailed yet', arrived: 'Not arrived yet' }
/** What needs somebody now, in one short line under the phases: "Empties back: 10 of 13, by 25 Dec". Empty when nothing does. */
export function alertLine(g: Glance, quiet = false): string {
  // the first word goes small after the colon, but ETD, ETA and DO stay as they are
  const small = (t: string) => (/^[A-Z][a-z]/.test(t) || /^No /.test(t) ? t[0].toLowerCase() + t.slice(1) : t)
  return stopsOf(g, quiet).filter((x) => x.state === 'alert').map((x) => (x.key === 'do' ? 'DO is here, not released yet' : [NOT_YET[x.key] ?? x.label, small(x.sub.replace(' · ', ', '))].filter(Boolean).join(': '))).join(' · ')
}

/** What each lifecycle step asks for, as a button of two to four words, and the tab it is done on. */
const STEP_BUTTON: Record<string, [string, TabName]> = {
  imp_request: ['Enter booking request date', 'lifecycle'], exp_request: ['Enter booking request date', 'lifecycle'], exp_enquiry: ['Tick enquiry', 'lifecycle'], exp_quote: ['Tick quote shared', 'lifecycle'],
  exp_line_confirmed: ['Upload booking copy', 'documents'], exp_etd_vessel: ['Confirm ETD and vessel', 'lifecycle'], imp_stuffing: ['Mark stuffing done', 'lifecycle'],
  exp_empty_pickup: ['Enter empty pickups', 'container'], exp_stuffing: ['Enter stuffing dates', 'container'], exp_gate_in: ['Enter gate-in dates', 'container'], exp_sailed: ['Enter sailing date', 'container'],
  imp_bl_draft: ['Upload BL drafts', 'documents'], exp_bl_draft: ['Upload BL drafts', 'documents'], imp_bl_confirm: ['Confirm BL drafts', 'lifecycle'], imp_bl_final: ['Finalise MBL and HBL', 'lifecycle'], imp_freight_cert: ['Send freight certificate', 'lifecycle'],
  exp_si: ['Upload SI', 'documents'], exp_vgm: ['Upload VGM', 'documents'], exp_si_check: ['Check SI against HBL', 'documents'], exp_bl_approved: ['Confirm BL drafts', 'lifecycle'],
  exp_sb: ['Upload shipping bill', 'documents'], exp_leo: ['Upload LEO', 'documents'], exp_eta_confirmed: ['Confirm the ETA', 'lifecycle'], exp_bl_released: ['Release the BL', 'lifecycle'], exp_cust_bl_released: ['Tick customer BL release', 'lifecycle'], exp_pre_alert: ['Send pre-alert', 'lifecycle'],
  imp_on_board: ['Mark on board', 'lifecycle'], exp_arrived_fpod: ['Mark arrival at FPOD', 'lifecycle'], imp_obl_received: ['Mark original BL received', 'lifecycle'], exp_si_confirmed: ['Confirm the SI', 'lifecycle'],
  imp_pol_eta: ['Confirm POL ETA', 'lifecycle'], imp_job_order: ['Send job order', 'lifecycle'], imp_odex_filing: ['File on Odex', 'lifecycle'], imp_arrival_notice: ['Send arrival notice', 'lifecycle'],
  imp_discharged: ['Enter arrival dates', 'container'], imp_fpod_arrived: ['Mark arrival at FPOD', 'lifecycle'], imp_odex: ['Raise DO request', 'lifecycle'], imp_do_received: ['Upload the DO', 'documents'], imp_cha: ['Enter the CHA', 'lifecycle'], imp_do_release_cha: ['Release the DO', 'lifecycle'],
  imp_port_out: ['Enter port-out dates', 'container'], imp_cfs_in: ['Enter CFS in dates', 'container'], imp_cfs_out: ['Enter CFS out dates', 'container'], imp_empty_drop: ['Enter empty returns', 'container'],
  imp_line_freight_inv: ['Add line freight invoice', 'lifecycle'], exp_line_freight_inv: ['Add line freight invoice', 'lifecycle'], imp_line_local_inv: ['Add line local invoice', 'lifecycle'], exp_line_local_inv: ['Add line local invoice', 'lifecycle'],
  imp_cust_freight_inv: ['Make freight invoice', 'invoicing'], exp_freight_invoice: ['Make freight invoice', 'invoicing'], imp_cust_local_inv: ['Make local invoice', 'invoicing'], exp_local_invoice: ['Make local invoice', 'invoicing'],
  imp_payment: ['Record payment', 'invoicing'], exp_payment: ['Record payment', 'invoicing'],
}
export interface NextStep { code: string | null; name: string | null; planned: string | null }
/** The tabs this person can work on. A button never leads to a place where they can change nothing. */
export type May = ReadonlySet<TabName>

/** "Make freight invoice" and "Make local invoice" open the new invoice itself, of that type. */
const makes = (label: string): { make?: 'freight' | 'local' } => (label === 'Make freight invoice' ? { make: 'freight' } : label === 'Make local invoice' ? { make: 'local' } : {})

/** The one main button: the most pressing thing this person can do here, or null when there is nothing for them. */
export function mainAction(g: Glance, next: NextStep | null, may: May, state: { hold: boolean; cancelled: boolean; locked: boolean }): { label: string; tab: TabName; make?: 'freight' | 'local'; /** the lifecycle step to bring into sight */ step?: string } | null {
  if (state.hold || state.cancelled || state.locked || g.closed_on) return null
  const want: [boolean, string, TabName][] = [
    // free days run out in money, so an empty that is due comes first, but only once the containers are out of our hands
    [g.import && g.arrived && g.back < g.boxes && !!g.last_day && daysTo(g.last_day, g.today) <= SOON && (!!g.do_on || g.do_skipped), 'Enter empty returns', 'container'],
    [g.sailed && g.freight_missing, 'Make freight invoice', 'invoicing'],
    [g.sailed && g.local_missing && !g.freight_missing && g.arrived, 'Make local invoice', 'invoicing'],
    [g.import && g.arrived && !!g.agent_collects && !g.agent_on && !g.do_on && !g.do_skipped, 'Mark agent collected', 'lifecycle'],
    [g.import && fullyPaid(g) && doClear(g) && g.do_in && !g.do_on && !g.do_skipped, 'Release the DO', 'lifecycle'],
  ]
  for (const [on, label, tab] of want) if (on && may.has(tab)) return label === 'Release the DO' ? { label, tab, step: 'imp_do_release_cha' } : { label, tab, ...makes(label) }
  // on a booking that goes on to an ICD these two steps carry the ICD's name (SQL 4037)
  const own = next?.name && (next.code === 'imp_cfs_in' || next.code === 'imp_cfs_out') ? `Enter ${next.name} dates` : ''
  const step: [string, TabName] | undefined = own ? [own, 'container'] : next?.code ? STEP_BUTTON[next.code] : undefined
  if (step && may.has(step[1])) return { label: step[0], tab: step[1], ...makes(step[0]) }
  if (g.import && g.arrived && g.boxes > g.back && may.has('container')) return { label: 'Enter empty returns', tab: 'container' }
  return next?.name && may.has('lifecycle') ? { label: 'Open next step', tab: 'lifecycle' } : null
}

/** What a closed booking still asks for: its page says the same as the list of Accounts. */
export const leftAfterClosing = (x: ToInvoice | undefined): { key: string; title: string; sub: string }[] => (x ? [{
  key: 'to_invoice', ...toInvoiceWords(x),
}] : [])
/** A part whose proforma is there needs its Tax Invoice and never a second invoice; which parts have one comes with SQL 4037. */
function toInvoiceWords(x: ToInvoice): { title: string; sub: string } {
  const has = x.proforma_parts ?? [], shut = 'The booking is closed, but Accounts still has it to invoice'
  if (x.part === 'freight' || x.part === 'local') return x.proforma && has.includes(x.part) ? { title: 'Tax Invoice not made', sub: `The booking is closed and the ${x.part} proforma is there. Only its Tax Invoice is left` }
    : { title: x.part === 'freight' ? 'Freight invoice not made' : 'Local invoice not made', sub: shut }
  if (x.proforma && has.length === 1) return { title: 'Invoices not finished', sub: `The booking is closed. The ${has[0]} proforma is there without its Tax Invoice, the ${has[0] === 'freight' ? 'local' : 'freight'} invoice is not made` }
  return x.proforma ? { title: 'Tax Invoice not made', sub: `${shut}. Only the proforma is there` } : { title: 'No invoice is made', sub: shut }
}

const COVERED = /^(imp_do_release_cha|imp_empty_drop|(imp|exp)_payment|imp_cust_(freight|local)_inv|exp_(freight|local)_invoice|(imp|exp)_close)$/
/** "What is left": the most pressing first. `docs`: the mandatory documents not in yet, by name. */
export function whatIsLeft(g: Glance, next: NextStep | null, docs: string[], may: May): Todo[] {
  if (g.closed_on) return leftAfterClosing(g.to_invoice).map((x) => ({ ...x, ...(may.has('invoicing') ? { go: { label: 'Open', tab: 'invoicing' as const } } : {}) }))
  const out: (Todo & { rank: number })[] = [], t = g.today
  const go = (label: string, tab: TabName, step?: string) => (may.has(tab) ? { label, tab, ...(step ? { step } : {}) } : undefined)
  const make = (bill: 'freight' | 'local') => (may.has('invoicing') ? { label: 'Make', tab: 'invoicing' as const, make: bill } : undefined)
  const add = (rank: number, x: Todo) => out.push({ ...x, rank })
  const rest = g.boxes - g.back
  if (g.import && g.arrived && rest > 0) {
    const chip = g.last_day ? daysChip(g.last_day, t) : undefined
    add(chip?.tone === 'red' ? 0 : chip?.tone === 'amber' ? 1 : 5, { key: 'empties', title: `${n(rest, 'empty', 'empties')} to return`, sub: g.last_day ? `Last day ${shortDay(g.last_day, t)}` : g.no_last_day ? 'Free days not set, so the last day cannot be counted' : 'No last day yet', chip, ...(chip ? {} : { go: go('Open', 'container') }) })
  }
  if (!g.sailed && !g.arrived && g.sailed_on && daysTo(g.sailed_on, t) < 0) add(2, { key: 'sail', title: 'ETD has passed', sub: `ETD was ${shortDay(g.sailed_on, t)}. Has it sailed?`, go: go('Check', 'lifecycle') })
  if (g.sailed && !g.arrived && !g.eta) add(2, { key: 'eta', title: 'ETA missing', sub: 'The booking has sailed', go: go('Enter', 'shipment') })
  if (!g.import && !g.sailed && g.cutoff && g.gated < g.boxes) add(1, { key: 'gate', title: `${n(g.boxes - g.gated, 'container')} to gate in`, sub: `Cut-off ${shortDay(g.cutoff, t)}`, chip: daysChip(g.cutoff, t) })
  if (g.freight_missing) add(g.sailed ? 2 : 7, { key: 'freight', title: 'Freight invoice not made', sub: g.import ? 'Needed before the DO is released' : 'Needed before closing', go: make('freight') })
  if (g.local_missing) add(g.arrived ? 2 : 7, { key: 'local', title: 'Local invoice not made', sub: g.import ? 'Needed before the DO is released' : 'Needed before closing', go: make('local') })
  if (g.pay === 'Pending') add(g.arrived ? 2 : 6, { key: 'pay', title: 'Customer has not paid everything', sub: g.import ? 'The DO goes out once the freight and local invoices are paid' : 'Needed before closing', go: go('Open', 'invoicing') })
  if (g.import && !g.do_on && !g.do_skipped) {
    if (g.terms_missing) add(g.arrived ? 2 : 6, { key: 'terms', title: 'House BL not marked Prepaid or Collect', sub: 'It decides who collects the freight. Needed before the DO is released', go: go('Enter', 'shipment') })
    if (g.agent_collects && !g.agent_on) add(g.arrived ? 2 : 6, { key: 'agent', title: "Agent's confirmation not marked", sub: 'The House BL is Prepaid, so the agent collects the freight. The DO waits for the confirmation', go: go('Mark', 'lifecycle') })
    if (g.credit_waiting) add(2, { key: 'credit', title: 'A credit note waits for an Admin', sub: 'Needed before the DO is released', go: go('Open', 'invoicing') })
  }
  if (g.import && g.arrived && !g.do_on && !g.do_skipped) add(3, { key: 'do', title: 'DO not released to the CHA', sub: g.do_in ? `The DO is here${g.do_valid ? `, valid up to ${shortDay(g.do_valid, t)}` : ''}` : 'The DO has not come from the line yet', go: go('Open', 'lifecycle', g.do_in ? 'imp_do_release_cha' : 'imp_do_received') })
  if (next?.name && !(next.code && COVERED.test(next.code))) {
    const late = !!next.planned && daysTo(next.planned, t) < 0
    add(late ? 3 : 4, { key: 'next', title: next.name, sub: next.planned ? `Next step, planned for ${shortDay(next.planned, t)}` : 'Next step', ...(late ? { chip: daysChip(next.planned!, t) } : { go: go('Open', 'lifecycle') }) })
  }
  docs.slice(0, docs.length > 3 ? 2 : 3).forEach((d, i) => add(5 + i / 10, { key: `doc${i}`, title: `${d} missing`, sub: 'Not uploaded yet', go: go('Upload', 'documents') }))
  if (docs.length > 3) add(5.9, { key: 'docs', title: `${docs.length - 2} more documents missing`, sub: docs.slice(2).join(', '), go: go('Open', 'documents') })
  if (g.no_number > 0 && (g.sailed || g.no_number < g.boxes)) add(5.95, { key: 'nos', title: `${n(g.no_number, 'container number')} missing`, sub: 'Type them, or let the BL fill them', go: go('Enter', 'container') })
  return out.sort((a, b) => a.rank - b.rank).map(({ rank: _r, ...x }) => x)
}
