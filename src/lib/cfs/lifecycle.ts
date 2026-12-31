import { addDays, istDay, type Container, type JobOrder } from './core'
import { isBlFile, isEdiFile } from './mail'
import { billCounts, billDue, billStands, SMALL, toReceive } from './money'

/**
 * Fedrex job order lifecycle (Siddharth 20 Dec, "make a proper lifecycle for a job order"): his process flow, in the order Sandesh
 * gave on 27 Dec 2026, grouped in five phases the RKS way (phase headers, one next step per phase). Each step has a planned date and a separate
 * tick. The job order's own data ticks a step by itself (dates, invoice, payment, NOC, CFS OUT); a person can set a planned date,
 * tick a step the data cannot prove, or untick one with a reason (cfs_jo_steps, SQL 2240). Pure maths: the screen and tests use it.
 */
export type Phase = 'A' | 'B' | 'C' | 'D' | 'E'
export const PHASES: { key: Phase; title: string }[] = [
  { key: 'A', title: 'Job order' }, { key: 'B', title: 'In the yard' }, { key: 'C', title: 'Billing and payment' },
  { key: 'D', title: 'Delivery, gate out and purchase' }, { key: 'E', title: 'Close' },
]
export type Role = 'Documentation' | 'Operations' | 'Accounts' | 'Admin'
/** `n` is the key a tick is saved under and never changes; `no` is the number shown, the place in the flow. */
export interface StepDef { n: number; no: number; phase: Phase; name: string; role: Role; hint: string; optional?: boolean }
const FLOW: Omit<StepDef, 'no'>[] = [
  { n: 1, phase: 'A', name: 'Job order comes in', role: 'Documentation', hint: 'The line, customer or CHA mails the BL copy or the EDI file' },
  { n: 2, phase: 'A', name: 'Fill the job order', role: 'Documentation', hint: 'Customer, line, BL or EDI ref, vessel, ETA, IGM, CHA, every box' },
  { n: 3, phase: 'A', name: 'Segregate', role: 'Documentation', hint: 'EDI is Enbloc; BL is DPD or Non-DPD' },
  { n: 4, phase: 'A', name: 'Attach BL and EDI', role: 'Documentation', hint: 'EDI container count checked against the job order' },
  { n: 5, phase: 'A', name: 'Save, then Send to CFS', role: 'Documentation', hint: 'Mail with the EDI file or BL copy to MSWC or DRT' },
  { n: 6, phase: 'B', name: 'Pipeline (pending)', role: 'Operations', hint: 'Boxes not yet at port, by vessel and ETA' },
  { n: 7, phase: 'B', name: 'Container at port', role: 'Operations', hint: 'Ticks when every box has its port-in date' },
  { n: 8, phase: 'B', name: 'Port pendency cleared', role: 'Operations', hint: 'Ticks when every box has left the port for the CFS' },
  { n: 9, phase: 'B', name: 'CFS IN (gate in, weighment)', role: 'Operations', hint: 'CFS IN is day 1 of the free days' },
  { n: 10, phase: 'B', name: 'Delivery documents', role: 'Documentation', hint: 'Bill of Entry, BL, duty paid proof, DO with validity' },
  { n: 11, phase: 'B', name: 'Customs action per container', role: 'Operations', hint: 'RMS, exam up to or above 25%, scanning; charges go to the draft' },
  { n: 12, phase: 'C', name: 'Proforma and tax invoice', role: 'Accounts', hint: 'On the customer’s tariff, storage up to the delivery date; the proforma is approved before it goes out' },
  { n: 14, phase: 'C', name: 'Receipt', role: 'Accounts', hint: 'DD, cheque or NEFT/RTGS, due on receipt' },
  { n: 15, phase: 'D', name: 'NOC for gate pass', role: 'Documentation', hint: 'Only after payment, papers and DO are fine; Admin override with a reason' },
  { n: 16, phase: 'D', name: 'CFS OUT (gate out)', role: 'Operations', hint: 'Full: every box out; partial: lot by lot. Extra storage days need a second invoice first' },
  { n: 13, phase: 'D', name: 'Purchase invoice', role: 'Accounts', hint: 'The CFS’s bill, linked to the job order' },
  { n: 17, phase: 'D', name: 'Empty return', role: 'Operations', hint: 'Dock destuff boxes only, within DO validity', optional: true },
  { n: 20, phase: 'E', name: 'Other billing', role: 'Accounts', hint: 'Only when there is any; ticks when a cost is added under Invoicing', optional: true },
  { n: 18, phase: 'E', name: 'Bill payment', role: 'Accounts', hint: 'Every vendor bill of the job order is paid' },
  { n: 19, phase: 'E', name: 'Job close', role: 'Admin', hint: 'Reopen needs an Admin and a reason' },
]
const PLACE = PHASES.map((p) => p.key)
export const STEPS: StepDef[] = [...FLOW].sort((a, b) => PLACE.indexOf(a.phase) - PLACE.indexOf(b.phase)).map((s, i) => ({ ...s, no: i + 1 }))

export interface StepRow { step: number; planned_date: string | null; done: boolean | null; done_at: string | null; done_by_name: string | null; untick_reason: string | null; note: string | null }
export interface LcFacts {
  jo: Pick<JobOrder, 'created_at' | 'status' | 'jo_type' | 'mailed_at' | 'eta' | 'invoiced' | 'closed' | 'closed_at' | 'doc_boe' | 'doc_bl' | 'doc_duty' | 'doc_do' | 'hold'> & { delivery_type?: string | null }
  cs: Pick<Container, 'port_in_date' | 'cfs_in_date' | 'cfs_out_date' | 'customs_status' | 'rms' | 'scan_done' | 'delivery_type' | 'empty_date'>[]
  files: { kind: string }[]
  invoices: { status: string; total: number; paid_amount: number; invoice_date: string; paid_on: string | null; credit?: number }[]
  bills: { total: number; paid_amount: number; bill_date: string; status?: string | null; net_payable?: number | null }[]
  nocs: { noc_at: string; cancelled_at?: string | null }[]
  /** days of the other billing entries; not given to anyone but an Admin, and then the step is not there at all */
  other?: string[]
  /** the ETA at Nhava Sheva */
  eta?: string | null
}
export interface LcStep extends StepDef { auto: boolean; done: boolean; doneOn: string | null; planned: string | null; late: boolean; byHand: boolean; row?: StepRow; na: boolean; /** optional and not done: not counted and never the next step, but it can be ticked */ skip: boolean }

const d10 = (s: string | null | undefined) => (s ? istDay(s) : null)
const maxD = (xs: (string | null | undefined)[]) => { const v = xs.map(d10).filter(Boolean) as string[]; return v.length ? v.sort().at(-1)! : null }
const minD = (xs: (string | null | undefined)[]) => { const v = xs.map(d10).filter(Boolean) as string[]; return v.length ? v.sort()[0] : null }

/** What the data proves for each step: done and the day it was done (null when not proven). */
export function autoDone(f: LcFacts): Record<number, string | null | false> {
  const { jo, cs } = f
  const all = (k: keyof LcFacts['cs'][number]) => cs.length > 0 && cs.every((c) => !!c[k])
  const issued = f.invoices.filter((i) => i.status === 'issued')
  const paid = issued.length > 0 && issued.every((i) => toReceive({ id: 'x', ...i }, new Map([['x', i.credit ?? 0]])) < SMALL)
  const bills = f.bills.filter(billStands)
  const billsPaid = bills.every((b) => billCounts(b) && billDue(b) < SMALL)
  const nocs = f.nocs.filter((n) => !n.cancelled_at)
  const cleared = cs.length > 0 && cs.every((c) => c.customs_status === 'Cleared' || (!c.customs_status && (c.rms || c.scan_done)))
  const dock = cs.filter((c) => (c.delivery_type ?? jo.delivery_type) === 'destuff')
  const hasPaper = f.files.some((x) => isBlFile(x.kind) || isEdiFile(x.kind))
  const created = d10(jo.created_at)
  return {
    1: created,
    2: jo.status === 'ready' ? created : false,
    3: jo.status === 'ready' && !!jo.jo_type ? created : false,
    4: hasPaper ? created : false,
    5: jo.mailed_at ? d10(jo.mailed_at) : false,
    6: cs.some((c) => c.port_in_date || c.cfs_in_date) ? minD(cs.map((c) => c.port_in_date ?? c.cfs_in_date)) : false,
    7: all('port_in_date') || all('cfs_in_date') ? maxD(cs.map((c) => c.port_in_date ?? c.cfs_in_date)) : false,
    8: all('cfs_in_date') ? maxD(cs.map((c) => c.cfs_in_date)) : false,
    9: all('cfs_in_date') ? maxD(cs.map((c) => c.cfs_in_date)) : false,
    10: jo.doc_boe && jo.doc_bl && jo.doc_duty && jo.doc_do ? null : false,
    11: cleared ? null : false,
    12: jo.invoiced || issued.length ? minD(issued.map((i) => i.invoice_date)) : false,
    13: bills.length ? minD(bills.map((b) => b.bill_date)) : false,
    14: paid ? maxD(issued.map((i) => i.paid_on)) : false,
    15: nocs.length ? minD(nocs.map((n) => d10(n.noc_at))) : false,
    16: all('cfs_out_date') ? maxD(cs.map((c) => c.cfs_out_date)) : false,
    17: dock.length === 0 ? null : dock.every((c) => c.empty_date) ? maxD(dock.map((c) => c.empty_date)) : false,
    18: bills.length > 0 && billsPaid ? null : false,
    20: f.other?.length ? maxD(f.other) : false,
    19: jo.closed ? d10(jo.closed_at) : false,
  }
}

/** Planned dates that follow the job (RKS 1122): from the day it came in, the ETA, then CFS IN. A date set by hand wins. */
export function plannedDates(f: LcFacts): Record<number, string | null> {
  const created = d10(f.jo.created_at)!
  const eta = d10(f.eta ?? f.jo.eta)
  const cfsIn = maxD(f.cs.map((c) => c.cfs_in_date)) ?? (eta ? addDays(eta, 2) : null)
  const out = maxD(f.cs.map((c) => c.cfs_out_date))
  const p = (base: string | null, n: number) => (base ? addDays(base, n) : null)
  return {
    1: created, 2: created, 3: created, 4: created, 5: p(created, 1),
    6: eta, 7: eta, 8: p(eta, 2), 9: p(eta, 2),
    10: p(cfsIn, 2), 11: p(cfsIn, 3), 12: p(cfsIn, 4), 13: p(cfsIn, 7), 14: p(cfsIn, 5),
    15: p(cfsIn, 6), 16: p(cfsIn, 6), 17: p(out ?? (cfsIn ? addDays(cfsIn, 6) : null), 2), 18: p(cfsIn, 35), 19: p(cfsIn, 35), 20: null,
  }
}

export function lifecycle(f: LcFacts, rows: StepRow[], today: string): LcStep[] {
  const auto = autoDone(f); const plan = plannedDates(f)
  const flow = f.other ? STEPS : STEPS.filter((s) => s.n !== 20).map((s, i) => ({ ...s, no: i + 1 }))
  return flow.map((s) => {
    const row = s.n === 20 ? undefined : rows.find((r) => r.step === s.n)
    const a = auto[s.n]
    const na = s.n === 17 && a === null && f.cs.length > 0 && !f.cs.some((c) => (c.delivery_type ?? f.jo.delivery_type) === 'destuff')
    const autoOk = a !== false
    // a hand untick wins over the data until the data changes the step again; a hand tick fills what the data cannot prove
    const done = row?.done === false ? false : row?.done === true ? true : autoOk
    const doneOn = done ? (row?.done === true ? d10(row.done_at) : typeof a === 'string' ? a : d10(row?.done_at ?? null)) : null
    const planned = row?.planned_date ?? plan[s.n]
    return { ...s, auto: autoOk && row?.done !== true, done, doneOn, planned, late: !done && !na && s.n !== 20 && !!planned && planned < today, byHand: row?.done === true || row?.done === false, row, na, skip: s.n === 20 && !done }
  })
}

export interface LcSummary { done: number; total: number; current: LcStep | null; next: LcStep | null; phaseNext: Record<Phase, LcStep | null> }
export function summary(steps: LcStep[]): LcSummary {
  const counted = steps.filter((s) => !s.na && !s.skip)
  const open = counted.filter((s) => !s.done)
  const phaseNext = Object.fromEntries(PHASES.map((p) => [p.key, counted.find((s) => s.phase === p.key && !s.done) ?? null])) as Record<Phase, LcStep | null>
  return { done: counted.filter((s) => s.done).length, total: counted.length, current: open[0] ?? null, next: open[1] ?? null, phaseNext }
}
