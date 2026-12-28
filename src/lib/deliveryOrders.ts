import { firstName } from './firstName.ts'

/**
 * Delivery orders (RKS audit F187; SQL 3383): where each DO stands and whose turn it is. Pure rules, no database, so the page, the staff Home and the test
 * agree. The facts are yes, no and dates, never an amount. The release itself keeps its own block in the database.
 */
export type DoLane = 'documents' | 'accounts' | 'containers'
export type DoWho = DoLane | 'customer' | 'agent' | 'line' | 'approval' | 'admin' | 'hold'
export interface DoPerson { id: string | null; name: string | null; known_as?: string | null }
export type DoPeople = Partial<Record<DoLane, DoPerson>>
export interface DoRow {
  id: string; ref: string; customer: string | null; eta: string | null; arrived_on: string | null; boxes: string | null
  /** the line's local invoice (the one the DO waits for) and its freight invoice: the day each came in */
  line_inv_on: string | null; line_freight_on: string | null
  /** our sales invoices that do not exist yet: freight, local */
  missing: string[]; approval: boolean; unsent: boolean
  /** paid: the freight and the main local invoice. extra_open: additional local invoices still to be paid, which the DO does not wait for (SQL 4016) */
  extra_open?: string | null
  paid: boolean; credit_wait: boolean; may_release: boolean
  /** the HBL says Prepaid, so there is no freight invoice and only an admin releases this DO, with a reason */
  prepaid?: boolean
  line_paid_on: string | null; line_paid_mark: boolean
  do_in_on: string | null; do_out_on: string | null
  last_free_day: string | null; started: boolean; n: number; back: number
  on_hold: boolean; hold_reason: string | null
  /** Kinetic only (SQL 3702): the agent collects this freight and has not confirmed yet; Prepaid or Collect is not chosen on the House BL */
  agent_wait?: boolean; no_terms?: boolean
}
export interface DoList { people: DoPeople; rows: DoRow[]; may_mark_paid: boolean; may_release: boolean }

/** From this many days before arrival a missing line invoice is ours to ask for; before that the line is only awaited. */
export const ASK_LINE_DAYS = 7
const daysTo = (today: string, day: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)

export type DoAct = 'release' | 'upload' | 'line_paid' | 'invoice' | 'containers' | 'open'
export interface DoTurn { who: DoWho; text: string; act: DoAct }

/** The one next move. A DO already in no longer waits for the line's invoice or payment: the line gave it. */
export function doTurn(r: DoRow, today: string): DoTurn {
  if (r.do_out_on) return { who: 'containers', text: r.back ? `empties, ${r.back} of ${r.n} back` : 'empties', act: 'containers' }
  if (r.on_hold) return { who: 'hold', text: r.hold_reason || 'on hold', act: 'open' }
  if (r.do_in_on && r.may_release) return { who: 'documents', text: 'release', act: 'release' }
  if (!r.line_inv_on && !r.do_in_on) {
    const near = !!r.arrived_on || (!!r.eta && daysTo(today, r.eta) <= ASK_LINE_DAYS)
    return near ? { who: 'documents', text: 'ask line for invoice', act: 'upload' } : { who: 'line', text: 'invoice', act: 'open' }
  }
  if (r.no_terms) return { who: 'documents', text: 'choose Prepaid or Collect', act: 'open' }
  if (r.missing.length) return { who: 'accounts', text: r.missing.length > 1 ? 'make our invoices' : `make our ${r.missing[0]} invoice`, act: 'invoice' }
  if (r.approval) return { who: 'approval', text: 'proforma', act: 'open' }
  if (r.unsent) return { who: 'accounts', text: 'send the proforma', act: 'invoice' }
  if (!r.paid) return { who: 'customer', text: 'payment', act: 'open' }
  if (r.credit_wait) return { who: 'admin', text: 'yes to the credit note', act: 'open' }
  if (r.agent_wait) return { who: 'agent', text: 'confirm the collection', act: 'open' }
  if (!r.do_in_on) return r.line_paid_on ? { who: 'documents', text: 'get the DO from the line', act: 'upload' } : { who: 'accounts', text: 'pay the line', act: 'line_paid' }
  if (r.prepaid) return { who: 'admin', text: 'release, freight is Prepaid', act: 'open' }
  return { who: 'documents', text: 'release', act: 'release' }
}

/** How a colleague is called: the office's own words, else the first name, else the job. */
export const LANE_WORD: Record<DoLane, string> = { documents: 'Documents', accounts: 'Accounts', containers: 'Containers' }
export const calledName = (p: DoPerson | undefined, lane: DoLane): string => p?.known_as?.trim() || (p?.name ? firstName(p.name) : '') || LANE_WORD[lane]
export function whoName(who: DoWho, people: DoPeople): string {
  if (who === 'documents' || who === 'accounts' || who === 'containers') return calledName(people[who], who)
  return { customer: 'Customer', agent: 'Agent', line: 'Line', approval: 'Approval', admin: 'Admin', hold: 'On hold' }[who]
}

/** Which of the three jobs are this person's. An admin answers for the credit note only; the rest of the list belongs to the staff. */
export interface MyLanes { documents: boolean; accounts: boolean; containers: boolean; admin: boolean }
export const isMine = (who: DoWho, me: MyLanes): boolean => who === 'documents' ? me.documents : who === 'accounts' ? me.accounts : who === 'containers' ? me.containers : who === 'admin' || who === 'approval' ? me.admin : false

/** Red from 2 days before the last free day, amber before that; nothing counted before discharge. */
export const freeDayTone = (day: string | null, today: string): 'danger' | 'warn' | null => (!day ? null : daysTo(today, day) <= 2 ? 'danger' : 'warn')

/** What is urgent stands first: by last free day, then by arrival. */
export const doOrder = (a: DoRow, b: DoRow): number =>
  (a.last_free_day ?? '9999').localeCompare(b.last_free_day ?? '9999') || (a.eta ?? '9999').localeCompare(b.eta ?? '9999') || a.ref.localeCompare(b.ref)

export interface DoChip { key: string; label: string; n: number; mine: boolean }
/** The filter chips: All, Mine, then everybody else who is being waited on. */
export function doChips(rows: DoRow[], people: DoPeople, me: MyLanes, today: string): DoChip[] {
  const count = new Map<DoWho, number>()
  for (const r of rows) { const w = doTurn(r, today).who; count.set(w, (count.get(w) ?? 0) + 1) }
  const mine = [...count].filter(([w]) => isMine(w, me)).reduce((t, [, n]) => t + n, 0)
  const order: DoWho[] = ['documents', 'accounts', 'approval', 'customer', 'agent', 'line', 'admin', 'containers', 'hold']
  return [{ key: 'all', label: 'All', n: rows.length, mine: false }, ...(mine ? [{ key: 'mine', label: 'Mine', n: mine, mine: true }] : []),
    ...order.filter((w) => count.get(w) && !isMine(w, me)).map((w) => ({ key: w, label: whoName(w, people), n: count.get(w)!, mine: false }))]
}

/** Arrived and not released: the figure of the MD Home and of Everything, and the list it opens. */
export const doNotOut = (r: Pick<DoRow, 'arrived_on' | 'do_out_on'>) => !!r.arrived_on && !r.do_out_on
