import { whoName, type DoPeople, type DoTurn, type MyLanes } from './deliveryOrders.ts'
import { byUrgency, gap, line, plural, shortDate, type Waiting, type WorkRow } from './myWork.ts'

/**
 * "My work today" at Kinetic, the NVOCC half (E1; SQL 3700). The same idea as lib/myWork.ts for freight: one line per open thing, most urgent first, each with
 * the button that opens where it is done; a line leaves by itself once the work is done. Pure rules, no database: the Home gives the facts it read. What holds a
 * BL or a DO is never decided here, it comes with the facts from the one release rule in the database. No amount passes through this file.
 */
export interface NvNeed { key: string; part: 'money' | 'paper'; bl: boolean; do: boolean; pass_bl: boolean; pass_do: boolean; label: string }
export interface NvBl { id: string; no: string | null; type: string; status: string; life: string | null; /** the Admin's yes to an Original, Surrender, Seaway or Express BL */ sign: 'none' | 'waiting' | 'approved' | 'rejected' | 'changed' | null }
export interface NvJob {
  id: string; ref: string; dir: string; customer: string | null; pol: string | null; pod: string | null; etd: string | null; eta: string | null; gate_open: string | null
  /** 0 Booked .. 6 Delivered (klStages) */ stage: number; held: boolean; /** the date the database asks for, in words */ ask: string | null; /** the day it sailed, once every container has (SQL 3754) */ sailed?: string | null
  boxes: number; qty: number; /** a House BL number from the old ERP */ old_hbl: boolean; cro: boolean; /** Lifecycle steps done, lc_... */ ticks: string[]
  arrived: string | null; /** the IGM no. is on the booking */ igm: boolean; /** the arrival notice went out */ can?: boolean; do_no: string | null; bls: NvBl[]; /** what a BL or a DO release still waits for */ needs: NvNeed[]
}
export interface NvRepair { id: string; job: string; no: string; stage: 'estimate_received' | 'to_recover'; ref: string | null; since: string }
/** One open booking's containers as MNR counts them: only what these lines need. */
export interface NvBoxes { ref: string; customer: string | null; n: number; /** days left of the container that is due first, minus = over */ left: number | null; /** containers on that last day, or over */ due: number; notChecked: number; missing: string[] }
export interface NvCut { ref: string; party: string; kind: 'si' | 'vgm' | 'gate'; due: string; missing: string }
export interface NvSurrender { ref: string; bl: string | null; state: string; eta: string | null }
/** The one unbilled list (rks_unbilled); `kind` says freight or NVOCC. */
export interface NvUnbilled { booking_id: string; ref: string; customer: string | null; sailed: string | null; days: number | null; proforma: boolean; kind?: 'freight' | 'nvocc' | null; missing_part?: 'freight' | 'local' | 'both' | null }
/** Where a proforma stands: not sent for approval, with the approvers, sent back by them, approved and waiting to be paid, or from the old system, which counts as paid. */
export interface NvProforma { booking_id: string; invoice_id: string; ref: string | null; parts: string[]; state: 'draft' | 'waiting' | 'rejected' | 'approved' | 'old' }
const PF_NEXT: [NvProforma['state'], string][] = [['rejected', 'Proforma was sent back: correct it and send it again'], ['draft', 'Send the proforma for approval'], ['old', 'Old proforma: make its Tax Invoice'], ['waiting', 'Proforma is waiting for approval'], ['approved', 'Waiting for payment, then make the Tax Invoice']]
/** What the booking still needs from Accounts, freight, local or both. */
export function stillMissing(u: Pick<NvUnbilled, 'booking_id' | 'kind' | 'missing_part'>, all: NvProforma[] | undefined): NvUnbilled['missing_part'] {
  // freight and local are both without a Tax Invoice, one of them has a proforma that somebody else has to move: the other is the work now
  const mine = (all ?? []).filter((p) => p.booking_id === u.booking_id)
  if (u.missing_part !== 'both' || u.kind !== 'nvocc' || !mine.length || mine.some((p) => !p.parts.length || p.state !== 'waiting' && p.state !== 'approved')) return u.missing_part
  const has = (k: string) => mine.some((p) => p.parts.includes(k))
  return has('freight') === has('local') ? 'both' : has('freight') ? 'local' : 'freight'
}
/** The next step of a booking that is billed on proformas only: the least advanced proforma of the missing part. null: no proforma for that part, so it is still to be made. undefined: not known. */
export function proformaNext(u: Pick<NvUnbilled, 'booking_id' | 'proforma' | 'missing_part'>, all: NvProforma[] | undefined): { title: string; id: string; ref: string | null } | null | undefined {
  if (!u.proforma || !all) return undefined
  const mine = all.filter((p) => p.booking_id === u.booking_id)
  if (!mine.length) return undefined
  const those = u.missing_part === 'freight' || u.missing_part === 'local' ? mine.filter((p) => !p.parts.length || p.parts.includes(u.missing_part!)) : mine
  for (const [state, title] of PF_NEXT) { const p = those.find((x) => x.state === state); if (p) return { title, id: p.invoice_id, ref: p.ref } }
  return null
}
export interface KlFacts {
  today: string; me: MyLanes; people: DoPeople
  jobs: NvJob[]; repairs: NvRepair[]; boxes: NvBoxes[]; cuts: NvCut[]; surrenders: NvSurrender[]; unbilled: NvUnbilled[]
  /** containers that are back with days over and no detention invoice yet, per booking; raised: the days are charged already, only the invoice is left */ detention: { ref: string; customer: string | null; n: number; raised?: boolean }[]
  /** proformas paid in full whose Tax Invoice is still to be made */ toTax?: { id: string; ref: string; customer: string | null; no: string | null; /** papers the Tax Invoice still waits for */ missing?: string[] }[]
  /** the proformas of the bookings in `unbilled` and where each stands (SQL 4037); undefined: not known */ proformas?: NvProforma[]
  /** already asked for by another line (a purchase invoice is in), so the same booking does not ask twice */ billed?: Set<string>
  /** the customer portal rules are on */ customerAnswers?: boolean
}

/** From this many days before arrival a paper for an import is ours to chase; before that nothing is late. */
export const PAPER_DAYS = 7
const at = (ref: string, tab: string) => `/nvocc/${encodeURIComponent(ref)}?tab=${tab}`
const istDay = (v: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(v))
/** What still holds one door, without what an Admin has passed. */
export const openNeeds = (needs: NvNeed[], door: 'BL' | 'DO') => needs.filter((n) => (door === 'DO' ? n.do && !n.pass_do : n.bl && !n.pass_bl))
const isInvoice = (n: NvNeed) => n.key === 'freight' || n.key === 'local'

/** Whose turn an NVOCC delivery order is. Our own invoices first, then the customer or the agent, then the papers. Issued only through kl_issue_do. */
export function nvDoTurn(needs: NvNeed[], o: { issued: boolean; held?: boolean; /** the ship is still on its way, as on the DO desk: not marked arrived and the ETA is not here yet */ arriving?: boolean }): DoTurn {
  if (o.issued) return { who: 'containers', text: 'empties', act: 'containers' }
  if (o.held) return { who: 'hold', text: 'on hold', act: 'open' }
  const left = openNeeds(needs, 'DO'), has = (k: string) => left.some((n) => n.key === k)
  if (has('terms')) return { who: 'documents', text: 'choose Prepaid or Collect', act: 'open' }
  const inv = left.filter(isInvoice)
  if (inv.length) return { who: 'accounts', text: inv.length > 1 ? 'make our invoices' : `make our ${inv[0].key} invoice`, act: 'invoice' }
  if (left.some((n) => n.key.startsWith('inv:'))) return { who: 'customer', text: 'payment', act: 'open' }
  if (left.some((n) => n.key.startsWith('note:'))) return { who: 'admin', text: 'yes to the credit note', act: 'open' }
  if (has('agent')) return { who: 'agent', text: 'confirm the collection', act: 'open' }
  if (has('hbl')) return { who: 'documents', text: 'get the original House BL back', act: 'upload' }
  if (has('line_do')) return { who: 'documents', text: "get the line's DO", act: 'upload' }
  if (left.length) return { who: left[0].part === 'money' ? 'accounts' : 'documents', text: left[0].label.toLowerCase(), act: 'open' }
  if (o.arriving) return { who: 'documents', text: 'mark it arrived first', act: 'open' }
  return { who: 'documents', text: 'issue the DO', act: 'release' }
}

type BlStep = { who: 'documents' | 'approval' | 'customer' | 'accounts'; title: string; button: string }
/** The next step of one House BL until it is released; null when nothing is to be done. */
export function nvBlStep(b: NvBl, j: Pick<NvJob, 'ticks' | 'needs' | 'stage'>, /** the customer answers on the BL itself (SQL 3820), so a step ticked by hand says nothing */ answers = false): BlStep | null {
  if (b.status === 'Released' || b.status === 'Cancelled') return null
  if (b.status === 'Issued') {
    if (['Surrender', 'Seaway', 'Express', 'RFS'].includes(b.type) || j.stage < 3) return null
    return openNeeds(j.needs, 'BL').length ? { who: 'accounts', title: 'House BL waits for payment', button: 'Open' } : { who: 'documents', title: 'Release the House BL', button: 'Open BL' }
  }
  if (b.sign === 'waiting') return { who: 'approval', title: 'House BL', button: 'Open' }
  if (b.sign === 'approved') return { who: 'documents', title: 'Issue the House BL', button: 'Open BL' }
  if (b.sign === 'rejected') return { who: 'documents', title: 'House BL was sent back: correct it and ask again', button: 'Open BL' }
  const ticks = answers ? [] : j.ticks
  if (b.life === 'Approved' || ticks.includes('lc_hbl_draft_approved')) return { who: 'documents', title: 'Send the House BL to an Admin for approval', button: 'Open BL' }
  if (b.life === 'Awaiting approval' || ticks.includes('lc_hbl_draft_sent')) return { who: 'documents', title: 'Get the House BL draft approved by the customer', button: 'Open BL' }
  return { who: 'documents', title: 'Send the House BL draft to the customer', button: 'Open BL' }
}

export function klWork(f: KlFacts): WorkRow[] {
  const { today, me } = f, out: WorkRow[] = [], billed = new Set(f.billed ?? [])
  const go = (key: string, days: number | null, title: string, sub: string, button: string, to: string) => out.push({ key: `nv:${key}`, days, title, sub, button, act: { kind: 'go', to }, to })
  const until = (d: string | null) => (d ? gap(today, d) : null)

  for (const j of f.jobs) {
    if (j.held) continue
    const imp = j.dir === 'Import', route = [j.pol, j.pod].filter(Boolean).join(' to '), left = imp ? openNeeds(j.needs, 'DO') : openNeeds(j.needs, 'BL')
    const comes = until(j.arrived ?? j.eta), near = !!j.arrived || comes !== null && comes <= PAPER_DAYS
    const when = j.arrived ? `arrived ${shortDate(j.arrived)}` : j.eta ? `${comes! < 0 ? 'arrival was due' : 'arrives'} ${shortDate(j.eta)}` : 'no arrival date'
    const sails = j.stage >= 3 ? (j.sailed || j.etd ? `sailed ${shortDate((j.sailed ?? j.etd)!)}` : 'sailed') : j.etd ? `${until(j.etd)! < 0 ? 'was due to sail' : 'sails'} ${shortDate(j.etd)}` : 'no sailing date'
    const facts = line(j.ref, j.customer, imp ? when : sails)

    if (me.documents) {
      // an export that has not gone anywhere yet; once its date is past, the date itself is asked for instead
      if (!imp && j.stage === 0 && !j.cro && !j.ask) go(`cro:${j.id}`, until(j.gate_open ?? j.etd), 'Issue the CRO', line(j.ref, j.customer, route), 'Issue CRO', `${at(j.ref, 'container')}&do=cro`)
      if (!j.bls.length && !j.old_hbl && !j.ticks.some((t) => t === 'lc_hbl_released' || t === 'lc_hbl_issued') && (imp ? j.stage >= 3 && j.stage < 6 : j.stage >= 1 && j.stage < 4)) {
        // an import that is here already had its House BL from elsewhere: only the tick is missing, as the booking page says
        if (imp && j.stage >= 5) go(`hbl:${j.id}`, comes, 'House BL not marked released', facts, 'Tick it', at(j.ref, 'lifecycle'))
        else go(`hbl:${j.id}`, imp ? comes : until(j.etd), 'Make the House BL', facts, 'Make the BL', at(j.ref, 'documents'))
      }
      for (const b of j.bls) { const s = nvBlStep(b, j, f.customerAnswers); if (s?.who === 'documents') go(`bl:${b.id}`, imp ? comes : until(j.etd), s.title, line(b.no ?? j.ref, b.no && j.ref, j.customer, imp ? when : sails), s.button, `/nvocc/${encodeURIComponent(j.ref)}/bl/${b.id}`) }
      if (left.some((n) => n.key === 'terms') && (imp ? near : j.stage >= 1)) go(`terms:${j.id}`, imp ? comes : until(j.etd), 'Choose Prepaid or Collect on the booking', facts, 'Open booking', at(j.ref, 'shipment'))
      // the agent's confirmation: only where an outside agent collects (the database leaves it out at our own ports)
      if (left.some((n) => n.key === 'agent') && (imp ? near : j.stage >= 5)) go(`agent:${j.id}`, comes === null ? null : Math.min(comes, 0) || comes, "Mark the agent's collection", line(j.ref, j.customer, 'the agent collects this freight', when), 'Open', at(j.ref, 'documents'))
      // the Tax Invoice needs both, so they stay after the DO went out too
      if (imp && near) {
        if (!j.can && !j.ticks.includes('lc_can_sent')) go(`can:${j.id}`, comes === null ? null : comes - 2, 'Send the arrival notice', facts, 'Open documents', `${at(j.ref, 'documents')}&step=lc_can_sent`)
        if (!j.igm) go(`igm:${j.id}`, comes === null ? null : comes - 1, j.ticks.includes('lc_igm_filed') ? 'IGM filed: enter its number' : 'IGM not filed', line(j.ref, 'the surveyor files it', when), 'Enter the no.', at(j.ref, 'shipment'))
      }
      if (imp && j.stage < 6 && !j.do_no) {
        if (near && left.some((n) => n.key === 'hbl')) go(`obl:${j.id}`, comes, 'Get the original House BL back', facts, 'Mark it', at(j.ref, 'documents'))
        if (near && left.some((n) => n.key === 'line_do')) go(`linedo:${j.id}`, comes, "Get the line's DO", facts, 'Mark it', at(j.ref, 'documents'))
        if (!left.length && comes !== null && comes <= 0) go(`do:${j.id}`, 0, 'DO can be issued now', line(j.ref, j.customer, 'nothing holds it'), 'Issue DO', `/documents?tab=do&sub=${encodeURIComponent('Ready to issue')}&open=${encodeURIComponent(j.ref)}`)
      }
    }
    if (me.containers) {
      // no container on it yet: there is nothing to date, so the containers are asked for first
      if (j.ask && !j.boxes) go(`alloc:${j.id}`, Math.min(-1, until(j.etd) ?? -1), imp ? 'Attach the containers, then enter the dates' : 'Allocate the containers, then enter the dates', line(j.ref, j.customer, route), imp ? 'Attach' : 'Allocate', `${at(j.ref, 'container')}&do=${imp ? 'attach' : 'allocate'}`)
      else if (j.ask) go(`ask:${j.id}`, Math.min(-1, until(j.stage < 3 ? j.etd : j.stage === 5 ? j.arrived ?? j.eta : j.eta) ?? -1), j.stage < 3 ? 'Did it sail? Enter the date' : j.stage === 5 ? 'Enter the discharged date' : 'Has it arrived? Enter the date', line(j.ref, j.customer, route), 'Enter date', `${at(j.ref, 'container')}&dates=${j.stage < 3 ? 'vessel_sailed' : 'discharge'}`)
      const short = j.qty - j.boxes
      if (!imp && j.stage === 0 && !j.ask && short > 0) go(`alloc:${j.id}`, until(j.gate_open ?? j.etd), `Allocate ${plural(short, 'container')}`, line(j.ref, j.customer, route), 'Allocate', `${at(j.ref, 'container')}&do=allocate`)
    }
    if (me.accounts && !billed.has(j.ref) && !f.unbilled.some((u) => u.kind === 'nvocc' && u.ref === j.ref)) {
      const inv = left.filter(isInvoice)
      // an export's invoice is wanted when it sails, an import's in the 15 days before it arrives
      if (inv.length && (imp ? comes !== null && comes <= 15 || !!j.arrived : j.stage >= 2)) go(`inv:${j.id}`, imp ? comes : until(j.etd), inv.length > 1 ? 'Make the freight and local invoices' : `Make the ${inv[0].key} invoice`, facts, 'Make invoice', `${at(j.ref, 'invoicing')}&new=sales&bill=${inv.some((n) => n.key === 'freight') ? 'freight' : 'local'}`)
      else if (!inv.length && left.some((n) => n.key.startsWith('inv:')) && (imp ? !!j.arrived || comes !== null && comes <= 0 : j.stage >= 3)) go(`pay:${j.id}`, 0, 'Payment to record or ask for', line(j.ref, j.customer, `the ${imp ? 'DO' : 'BL'} waits for it`), 'Open invoices', at(j.ref, 'invoicing'))
    }
  }

  if (me.accounts) {
    const paid = new Set((f.toTax ?? []).map((x) => x.ref))
    for (const x of f.toTax ?? []) if (x.missing?.length) go(`tax:${x.id}`, 0, `Proforma is paid. The Tax Invoice waits for: ${x.missing.join(', ')}`, line(x.ref, x.customer, x.no), 'Open Lifecycle', at(x.ref, 'documents'))
    else go(`tax:${x.id}`, 0, 'Proforma is paid: make the Tax Invoice', line(x.ref, x.customer, x.no), 'Open proforma', `${at(x.ref, 'invoicing')}&invoice=${x.id}`)
    for (const row of f.unbilled) { const u = { ...row, missing_part: stillMissing(row, f.proformas) }; if (!billed.has(u.ref) && !(u.proforma && paid.has(u.ref))) {
      const part = u.missing_part === 'freight' || u.missing_part === 'local' ? `${u.missing_part} ` : ''
      const to = u.kind === 'nvocc' ? at(u.ref, 'invoicing') : `/freight/${u.booking_id}?tab=invoicing`
      const pf = proformaNext(u, f.proformas), since = u.days === null ? null : -Math.max(0, u.days)
      if (pf) { go(`unb:${u.booking_id}`, since, pf.title, line(u.ref, u.customer, pf.ref, u.sailed && `since ${shortDate(u.sailed)}`), 'Open proforma', `${to}&invoice=${pf.id}`); continue }
      const only = u.proforma && pf !== null // a proforma is there; what it waits for is not known
      go(`unb:${u.booking_id}`, since, only ? 'Make the tax invoice once it is paid' : `Make the ${part}invoice`, line(u.ref, u.customer, u.sailed && `since ${shortDate(u.sailed)}`), only ? 'Open invoices' : 'Make invoice', only ? to : `${to}&new=sales${u.kind === 'nvocc' ? `&bill=${part ? u.missing_part : 'freight'}` : ''}`)
    } }
    for (const d of f.detention) d.raised ? go(`det:${d.ref}`, null, `Detention charged, invoice to make: ${plural(d.n, 'container')}`, line(d.ref, d.customer), 'Make invoice', `${at(d.ref, 'invoicing')}&put=detention`)
      : go(`det:${d.ref}`, null, `Detention to charge: ${plural(d.n, 'container')}`, line(d.ref, d.customer), 'Open detention', '/free-days?tab=dnd')
    for (const r of f.repairs) if (r.stage === 'to_recover') go(`rec:${r.id}`, null, 'Repair to invoice', line(r.no, r.ref, r.job), 'Open', r.ref ? at(r.ref, 'invoicing') : '/free-days?tab=repairs')
  }
  if (me.containers || me.documents) for (const b of f.boxes) {
    const to = at(b.ref, 'container')
    if (b.left !== null && b.left <= 3) go(`free:${b.ref}`, b.left, b.left < 0 ? `Past the last free day: ${plural(b.due, 'container')} still out` : b.left === 0 ? `Last free day: ${plural(b.due, 'container')} still out` : `Free days end in ${plural(b.left, 'day')}: ${plural(b.due, 'container')} still out`, line(b.ref, b.customer, `${b.due} of ${plural(b.n, 'container')}`), 'Open containers', to)
    if (b.notChecked) go(`check:${b.ref}`, null, 'Free days to check', line(b.ref, `${plural(b.notChecked, 'container')} on free days that are not set or not checked`), 'Check', to)
  }
  if (me.containers) {
    for (const b of f.boxes) if (b.missing.length) go(`miss:${b.ref}`, null, 'Container dates missing', line(b.ref, b.missing.slice(0, 2).join(', '), b.missing.length > 2 && `${b.missing.length - 2} more`), 'Enter dates', `${at(b.ref, 'container')}&dates=1`)
    for (const r of f.repairs) if (r.stage === 'estimate_received') go(`rep:${r.id}`, gap(today, r.since) < 0 ? gap(today, r.since) : 0, 'Repair estimate to price', line(r.no, r.ref, r.job), 'Open repairs', '/free-days?tab=repairs')
  }
  for (const c of f.cuts) if (c.kind === 'gate' ? me.containers : me.documents)
    go(`cut:${c.kind}:${c.ref}`, gap(today, istDay(c.due)), c.kind === 'si' ? 'SI due' : c.kind === 'vgm' ? 'VGM due' : 'Gate cut-off', line(c.ref, c.party, c.missing), 'Open', at(c.ref, c.kind === 'gate' ? 'container' : 'documents'))
  // only for a booking that is still open: once it is closed there is nobody left to tell
  const open = new Set(f.jobs.map((j) => j.ref))
  if (me.documents) for (const s of f.surrenders) if (s.state === 'Send to agent' && open.has(s.ref)) go(`sur:${s.ref}:${s.bl}`, s.eta ? gap(today, istDay(s.eta)) : 0, 'Tell the agent the BL is surrendered', line(s.bl, s.ref, s.eta && `${gap(today, istDay(s.eta)) < 0 ? 'arrival was due' : 'arrives'} ${shortDate(istDay(s.eta))}`), 'Open', '/documents?tab=bl&sub=surrendered')
  return out
}

/** Freight and NVOCC in one order. */
export const oneList = (...lists: WorkRow[][]): WorkRow[] => byUrgency(lists.flat())

/** What waits on somebody else on the NVOCC side: approval of a BL, the customer's payment, the agent, or a colleague. */
export function klWaiting(f: Pick<KlFacts, 'today' | 'customerAnswers' | 'me' | 'people' | 'jobs' | 'surrenders'>): Waiting[] {
  const out: Waiting[] = [], mine = (w: string) => w === 'documents' ? f.me.documents : w === 'accounts' ? f.me.accounts : w === 'containers' ? f.me.containers : false
  if (!f.me.documents && !f.me.accounts) return out
  for (const j of f.jobs) {
    if (j.held) continue
    if (f.me.documents) for (const b of j.bls) if (nvBlStep(b, j, f.customerAnswers)?.who === 'approval') out.push({ key: `nvbl:${b.id}`, title: `${b.no ?? j.ref} · House BL`, sub: 'Sent to an Admin for approval', who: 'Approval', to: `/nvocc/${encodeURIComponent(j.ref)}/bl/${b.id}` })
    const comes = j.arrived ? 0 : j.eta ? gap(f.today, j.eta) : null
    if (j.dir !== 'Import' || j.do_no || comes === null || comes > PAPER_DAYS) continue
    const t = nvDoTurn(j.needs, { issued: false, arriving: comes > 0 })
    if (mine(t.who) || t.who === 'agent' && f.me.documents) continue
    out.push({ key: `nvdo:${j.id}`, title: `${j.ref} · DO`, sub: t.who === 'customer' ? 'Our invoice is unpaid' : t.text.charAt(0).toUpperCase() + t.text.slice(1), who: whoName(t.who, f.people), to: at(j.ref, 'documents') })
  }
  if (f.me.documents) for (const s of f.surrenders) if (s.state === 'Waiting for agent' && f.jobs.some((j) => j.ref === s.ref)) out.push({ key: `nvs:${s.ref}:${s.bl}`, title: `${s.bl ?? s.ref} · Surrender`, sub: 'The agent has not confirmed yet', who: 'Agent', to: '/documents?tab=bl&sub=surrendered' })
  return out
}
