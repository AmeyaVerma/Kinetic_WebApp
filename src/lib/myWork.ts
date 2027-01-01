import { doOrder, doTurn, isMine, whoName, type DoPeople, type DoRow, type MyLanes } from './deliveryOrders.ts'

/**
 * "My work today" (RKS audit F167, F182, F190; mockup 3): one list for a staff login, most urgent first, each line with the button that does it. A line is here
 * only while the work is open, so it leaves by itself. Pure rules, no database: the Home gives the facts it read, the test gives its own.
 */
export type WorkTone = 'danger' | 'warn' | 'muted'
/** What the button does. 'go' opens a page; the rest are done on the spot. */
export type WorkAct = { kind: 'go'; to: string } | { kind: 'release' | 'filed' | 'line_paid'; id: string } | { kind: 'free_days'; id: string; days: number } | { kind: 'done'; passId: string }
export interface WorkRow { key: string; /** days left (minus = late); null = no day of its own */ days: number | null; title: string; sub: string; button: string; act: WorkAct; /** also opens the booking when the line itself is pressed */ to?: string }

export interface Pass { id: string; ff_id: string | null; /** a Kinetic NVOCC booking */ booking_id?: string | null; ref: string; what: string; note: string | null; due_at: string | null; to_me: boolean; from_name: string | null; to_name: string | null; status: string; created_at: string; done_at: string | null }
export interface FreeBox { ffId: string; ref: string; customer: string; line: string; discharged: string | null; returned: string | null; left: number | null }
interface DueShip { id: string; ref: string; customer: string; eta: string }
export interface CountLine { key: string; title: string; n: number; one: string; to: string; urgent?: boolean }

/** A28: how many of RKS's own proformas stand where (lib/proformaState). `unpaid` are approved, with money still to come. */
export interface OpenProformas { unsent: number; unpaid: number }
/** The Status of the Invoicing list that holds the approved ones still to be paid, whether due, overdue or part paid. */
export const PF_TO_PAY = 'Proforma to be paid'
export function countProformas(words: (string | null)[]): OpenProformas {
  return { unsent: words.filter((w) => w === 'Not sent for approval').length, unpaid: words.filter((w) => w === 'Unpaid' || w === 'Overdue' || w === 'Part paid').length }
}
/** Two grouped lines of "My work today", never one for each proforma. */
export const proformaLines = (p: OpenProformas | null | undefined): CountLine[] => (p ? [
  { key: 'pfunsent', title: 'Proformas not sent for approval', n: p.unsent, one: 'proforma', to: '/accounts?type=Proforma&status=Not%20sent%20for%20approval' },
  { key: 'pfunpaid', title: 'Approved proformas, not paid yet', n: p.unpaid, one: 'proforma', to: `/accounts?type=Proforma&status=${encodeURIComponent(PF_TO_PAY)}` },
] : [])

/** Line and vendor invoices of a booking that hang on no sales invoice (sales_yet_to_make). `billed` (SQL 4037): the sales invoices and proformas already there for freight or local charges. */
export interface ToMake { ff_id: string | null; /** a Kinetic NVOCC booking */ booking_ref?: string | null; ref: string; customer: string | null; freight: number; local: number; other: number; billed?: Billed[] }
/** One that is there: `waiting` is a proforma with the approvers, which takes no purchase before they answer. */
export interface Billed { id: string; ref: string; kinds: string[]; proforma?: boolean; waiting?: boolean }
/** Those that bill this kind; a proforma counts only while there is no invoice, for it is the same bill on its way. */
const billing = (r: ToMake, kind: string): Billed[] => { const all = (r.billed ?? []).filter((b) => b.kinds.includes(kind)), made = all.filter((b) => !b.proforma); return made.length ? made : all }
const openOnes = (l: Billed[]) => l.filter((b) => !b.waiting)
/** What an uploaded purchase of a freight booking without a type (freight or local) can go on: every sales invoice of the booking for freight or local charges. */
const anyBill = (r: ToMake): Billed[] => { const all = [...billing(r, 'freight'), ...billing(r, 'local')]; return all.filter((b, i) => all.findIndex((x) => x.id === b.id) === i) }
/**
 * Is a sales invoice still to be made for them, or are these charges billed already, so the purchase only has to be connected? `make` holds what has no sales invoice of its
 * kind yet, `connect` how many go on one that is there, `on` those invoices.
 */
export function salesNeed(r: ToMake): { make: { freight: number; local: number; other: number } | null; connect: number; on: { id: string; ref: string }[] } {
  const fr = r.freight ? billing(r, 'freight') : [], lo = r.local ? billing(r, 'local') : [], frOn = openOnes(fr), loOn = openOnes(lo), otOn = r.other && r.ff_id ? openOnes(anyBill(r)) : []
  const make = { freight: fr.length ? 0 : r.freight, local: lo.length ? 0 : r.local, other: otOn.length ? 0 : r.other }
  const seen = [...frOn, ...loOn, ...otOn], all = seen.filter((b, i) => seen.findIndex((x) => x.id === b.id) === i).map((b) => ({ id: b.id, ref: b.ref }))
  return { make: make.freight || make.local || make.other ? make : null, connect: (frOn.length ? r.freight : 0) + (loOn.length ? r.local : 0) + (otOn.length ? r.other : 0), on: all }
}
/** Something to do now: a bill to make or a purchase to connect. Not while its proforma is with the approvers. */
export const toMakeNow = <T extends ToMake>(rows: T[]): T[] => rows.filter((r) => { const n = salesNeed(r); return !!n.make || n.connect > 0 })
/** The same on the booking's own Invoicing tab: which purchases go on which sales invoice, freight and local apart. */
export function toConnect(r: ToMake, docs: { id: string; kind?: string | null; confirmed: boolean; same_as?: string | null; sales?: unknown[] | null }[]): { kind: 'freight' | 'local'; docs: string[]; on: { id: string; ref: string }[] }[] {
  return (['freight', 'local'] as const).map((kind) => ({
    kind, on: openOnes(billing(r, kind)).map((b) => ({ id: b.id, ref: b.ref })),
    docs: r[kind] ? docs.filter((d) => d.kind === kind && d.confirmed && !d.same_as && !d.sales?.length).map((d) => d.id) : [],
  })).filter((g) => g.on.length > 0 && g.docs.length > 0)
}
/** The purchases of a freight booking that were kept without a type, and the sales invoices each type can go on. */
export function toType<D extends { id: string; kind?: string | null; confirmed: boolean; same_as?: string | null; sales?: unknown[] | null }>(r: ToMake, docs: D[]): { docs: D[]; on: Record<'freight' | 'local' | 'other', { id: string; ref: string }[]> } | null {
  const short = (l: Billed[]) => openOnes(l).map((b) => ({ id: b.id, ref: b.ref })), any = short(anyBill(r))
  const mine = r.ff_id && r.other && any.length ? docs.filter((d) => (d.kind ?? 'other') === 'other' && d.confirmed && !d.same_as && !d.sales?.length) : []
  return mine.length ? { docs: mine, on: { freight: short(billing(r, 'freight')), local: short(billing(r, 'local')), other: any } } : null
}
/** Freight or local, from what was read on the file or from its name; empty when it cannot be told. */
export function typeGuess(d: { file_name?: string | null; inv?: { charges?: { name: string }[] | null } | null }): 'freight' | 'local' | '' {
  const names = (d.inv?.charges ?? []).map((c) => c.name)
  if (names.some((n) => /\b(sea|ocean) ?freight\b/i.test(n))) return 'freight'
  return names.length || /(^|[^a-z])locals?([^a-z]|$)/i.test(d.file_name ?? '') ? 'local' : ''
}
/** "INV1", or "a sales invoice" when there is more than one to choose from */
export const connectTo = (on: { ref: string }[]): string => (on.length === 1 ? on[0].ref : 'a sales invoice')

export interface WorkFacts {
  /** Kinetic: its freight lifecycle has no BL release step, so a line about the release BL goes with the DO received tick */ kl?: boolean
  today: string; me: MyLanes; people: DoPeople
  dos: DoRow[]
  odex: (DueShip & { pod: string })[]
  jobs: (DueShip & { pod: string })[]
  /** arrived imports with no release BL yet */
  releaseBl: { ff_id: string; ref: string; customer: string; days_since_arrival: number; agent_hold: boolean }[]
  /** freight invoices due and not raised */
  freight: (DueShip & { /** the invoice is in the ERP already, only its Lifecycle step is open */ made?: boolean })[]
  /** line or vendor invoices with no sales invoice */
  toMake: (ToMake & { days: number })[]
  /** proformas that came back to the maker */
  sentBack: { id: string; invoice_id: string; ff_id: string | null; ref: string | null; party: string | null; status: string }[]
  boxes: FreeBox[]
  /** usual free days by line name (lower case), from Master data */
  usual: Map<string, number>
  passes: Pass[]
  counts: CountLine[]
}

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`
export const gap = (today: string, day: string): number => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
const istDay = (v: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(v))
/** "27 Dec", as the agreed mockups write a day */
export const shortDate = (day: string): string => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
const arrives = (today: string, eta: string, pod: string) => `${gap(today, eta) < 0 ? 'arrival was due' : 'arrives'} ${shortDate(eta)}${pod ? ` at ${pod}` : ''}`
export const line = (...x: (string | null | undefined | false)[]) => x.filter(Boolean).join(' · ')

/** The chip in front of a line: "Today", "2 days", "This week". Two days or less is red, a week amber. */
export function whenChip(days: number | null): { label: string; tone: WorkTone } {
  if (days === null) return { label: 'This week', tone: 'muted' }
  if (days < 0) return { label: `${plural(-days, 'day')} late`, tone: 'danger' }
  if (days === 0) return { label: 'Today', tone: 'danger' }
  return { label: plural(days, 'day'), tone: days <= 2 ? 'danger' : days <= 7 ? 'warn' : 'muted' }
}
export const isUrgent = (r: Pick<WorkRow, 'days'>): boolean => whenChip(r.days).tone === 'danger'

/** The booking a passed job belongs to. */
export const passTo = (p: Pick<Pass, 'ff_id' | 'booking_id' | 'ref'>): string => (p.ff_id ? `/freight/${p.ff_id}` : `/nvocc/${encodeURIComponent(p.ref)}`)

export function myWork(f: WorkFacts): WorkRow[] {
  const { today, me } = f
  const out: WorkRow[] = []
  const billed = new Set<string>() // a booking asks Accounts for its invoice once, whichever list it stands on

  // containers: the last free day, counted from each container's own day (documents and containers both answer for it)
  if (me.containers || me.documents) {
    const by = new Map<string, FreeBox[]>()
    for (const b of f.boxes) { const l = by.get(b.ffId) ?? []; l.push(b); by.set(b.ffId, l) }
    for (const [id, all] of by) {
      const out3 = all.filter((b) => !b.returned && b.discharged && b.left !== null && b.left <= 3)
      if (out3.length) {
        const left = Math.min(...out3.map((b) => b.left!))
        const same = out3.filter((b) => (left < 0 ? b.left! < 0 : b.left === left))
        out.push({ key: `free:${id}`, days: left, to: `/mnr-tracking/${id}`, button: 'Open containers', act: { kind: 'go', to: `/mnr-tracking/${id}` },
          title: left < 0 ? `Past the last free day: ${plural(same.length, 'container')} still out` : left === 0 ? `Last free day: ${plural(same.length, 'container')} still out` : `Free days end in ${plural(left, 'day')}: ${plural(same.length, 'container')} still out`,
          sub: line(all[0].ref, all[0].customer, `${same.length} of ${plural(all.length, 'container')}`) })
      }
      const unset = all.filter((b) => !b.returned && b.discharged && b.left === null)
      if (unset.length) {
        const usual = f.usual.get(all[0].line.trim().toLowerCase())
        out.push({ key: `unset:${id}`, days: null, to: `/mnr-tracking/${id}`, title: 'Free days not set',
          sub: line(all[0].ref, `${plural(unset.length, 'container')} here${usual ? `. Usual for this line: ${usual}` : ', the last day cannot be counted'}`),
          button: usual && me.documents ? `Set ${usual} days` : 'Set them', act: usual && me.documents ? { kind: 'free_days', id, days: usual } : { kind: 'go', to: me.documents ? `/freight/${id}?tab=shipment` : `/mnr-tracking/${id}` } })
      }
    }
  }

  if (me.accounts) {
    for (const r of f.sentBack) out.push({ key: `back:${r.id}`, days: 0, title: `Proforma sent back: ${r.ref ?? 'draft'}`, sub: line(r.party, r.status === 'Changed' ? 'changed after it was sent, send it again' : 'rejected, correct it and send it again'),
      button: 'Open proforma', act: { kind: 'go', to: r.ff_id ? `/freight/${r.ff_id}?tab=invoicing&invoice=${r.invoice_id}` : `/accounts?invoice=${r.invoice_id}` } })
    for (const r of f.toMake) {
      const nv = r.ff_id ? null : r.booking_ref
      if (!r.ff_id && !nv) continue
      billed.add(r.ff_id ?? nv!)
      const at = nv ? `/nvocc/${encodeURIComponent(nv)}?tab=invoicing` : `/freight/${r.ff_id}?tab=invoicing`
      const need = salesNeed(r), m = need.make
      if (m) out.push({ key: `make:${r.ff_id ?? nv}`, days: -Math.max(0, r.days), title: 'Make our invoice', sub: line(r.ref, r.customer, `${[m.freight && 'line freight', m.local && plural(m.local, 'line local', 'line local'), m.other && 'other purchase'].filter(Boolean).join(', ')} invoice is in`),
        to: at, button: 'Make invoice', act: { kind: 'go', to: `${at}&new=sales` } })
      // billed already: a second sales invoice would be wrong, the purchase only has to hang on the one that is there
      else out.push({ key: `connect:${r.ff_id ?? nv}`, days: -Math.max(0, r.days), title: `Connect ${plural(need.connect, r.other ? 'purchase invoice' : 'line invoice')} to ${connectTo(need.on)}`, sub: line(r.ref, r.customer, `billed already on ${need.on.map((x) => x.ref).join(', ')}`), to: at, button: 'Connect', act: { kind: 'go', to: `${at}&connect=1` } })
    }
    for (const r of f.freight) if (!billed.has(r.id)) { billed.add(r.id); out.push({ key: `freight:${r.id}`, days: gap(today, r.eta), title: r.made ? 'Freight invoice is made: tick it once it is sent' : f.kl ? 'Freight invoice: make it, or tick it once it is sent' : 'Make the freight invoice', sub: line(r.ref, r.customer, arrives(today, r.eta, '')), ...(r.made ? { to: `/freight/${r.id}?tab=lifecycle`, button: 'Open lifecycle', act: { kind: 'go' as const, to: `/freight/${r.id}?tab=lifecycle` } } : { to: `/freight/${r.id}?tab=invoicing`, button: 'Make invoice', act: { kind: 'go' as const, to: `/freight/${r.id}?tab=invoicing&new=sales` } }) }) }
  }

  // delivery orders whose next move is mine; a DO with containers here cannot wait
  for (const r of [...f.dos].sort(doOrder)) {
    const t = doTurn(r, today)
    if (!isMine(t.who, me) || t.who === 'containers' || (t.act === 'invoice' && billed.has(r.id))) continue
    const days = t.act === 'release' ? 0 : r.arrived_on ? Math.min(0, r.last_free_day ? gap(today, r.last_free_day) : 0) || 0 : r.eta ? gap(today, r.eta) : null
    const base = { key: `do:${r.id}`, days, to: `/freight/${r.id}?tab=lifecycle` }
    const facts = line(r.ref, r.customer, r.arrived_on ? `arrived ${shortDate(r.arrived_on)}` : r.eta && arrives(today, r.eta, ''))
    if (t.act === 'release') out.push({ ...base, title: 'DO can be released now', sub: line(r.ref, r.line_paid_on ? 'freight and local paid, line paid' : 'freight and local paid, DO is with us'), button: 'Release DO', act: { kind: 'release', id: r.id } })
    else if (t.act === 'line_paid') out.push({ ...base, title: 'Pay the line', sub: line(r.ref, r.customer, 'customer has paid, the DO waits for this'), button: 'Line is paid', act: { kind: 'line_paid', id: r.id } })
    else if (t.act === 'upload') out.push({ ...base, title: t.text.startsWith('get') ? 'Get the DO from the line' : 'Ask the line for its invoice', sub: facts, button: 'Upload', act: { kind: 'go', to: `/freight/${r.id}?tab=documents` } })
    else if (t.act === 'invoice') out.push({ ...base, title: t.text.startsWith('send') ? 'Send the proforma for approval' : `Make ${t.text.slice(5)}`, sub: facts, button: 'Open invoices', act: { kind: 'go', to: `/freight/${r.id}?tab=invoicing` } })
    else out.push({ ...base, title: `Delivery order: ${t.text}`, sub: facts, button: 'Open', act: { kind: 'go', to: `/freight/${r.id}?tab=lifecycle` } })
  }

  if (me.documents) {
    for (const r of f.odex) out.push({ key: `odex:${r.id}`, days: gap(today, r.eta), title: 'File on Odex', sub: line(r.ref, arrives(today, r.eta, r.pod)), to: `/freight/${r.id}?tab=lifecycle`, button: 'Mark filed', act: { kind: 'filed', id: r.id } })
    for (const r of f.releaseBl) out.push({ key: `rbl:${r.ff_id}`, days: r.agent_hold ? null : 0, title: r.agent_hold ? 'Release BL held by the agent' : 'Release BL not received', sub: line(r.ref, r.customer, r.days_since_arrival > 0 ? `arrived ${plural(r.days_since_arrival, 'day')} ago` : 'arrived today'), button: f.kl ? 'Tick DO received' : 'Open documents', act: { kind: 'go', to: `/freight/${r.ff_id}?tab=${f.kl ? 'lifecycle' : 'documents'}` } })
  }
  if (me.documents || me.containers) for (const r of f.jobs) out.push({ key: `job:${r.id}`, days: gap(today, r.eta), title: 'Send job order to the CFS', sub: line(r.ref, r.customer, arrives(today, r.eta, r.pod)), button: 'Check and send', act: { kind: 'go', to: `/freight/${r.id}?tab=lifecycle` } })

  for (const p of f.passes) if (p.to_me && p.status === 'Open') out.push({ key: `pass:${p.id}`, days: p.due_at ? gap(today, istDay(p.due_at)) : null, title: `Passed to you by ${p.from_name ?? 'a colleague'}`, sub: line(p.ref, `"${p.what}"`, p.note), to: passTo(p), button: 'Done', act: { kind: 'done', passId: p.id } })
  for (const c of f.counts) if (c.n > 0) out.push({ key: `n:${c.key}`, days: c.urgent ? 0 : null, title: c.title, sub: plural(c.n, c.one), button: 'Open', act: { kind: 'go', to: c.to } })

  return byUrgency(out)
}

/**
 * Most urgent first; the lists' own order holds between equals. Lines with a day more than a week off stand with "This week". What is more than a week late is
 * mostly a step nobody ticked: it stays, right after today's lines, so it does not bury a DO that can go or a container on its last day; the oldest of them first. A container past its free
 * days costs money every day and always stands first.
 */
export function byUrgency(rows: WorkRow[]): WorkRow[] {
  const at = (r: WorkRow) => (r.days === null ? 8 : r.days < -7 && !/^(nv:)?free:/.test(r.key) ? 0.5 : r.days)
  return rows.map((r, i) => ({ r, i })).sort((a, b) => at(a.r) - at(b.r) || (at(a.r) === 0.5 ? (a.r.days ?? 0) - (b.r.days ?? 0) : 0) || a.i - b.i).map((x) => x.r)
}

export interface Waiting { key: string; title: string; sub: string; who: string; to: string }
/** "Waiting on someone else": the DOs this person has a part in, invoices sent for approval, and what they passed on. */
export function waitingOnOthers(f: Pick<WorkFacts, 'today' | 'me' | 'people' | 'dos' | 'passes'>, approvals: { id: string; ff_id: string | null; invoice_id: string; ref: string | null; party: string | null; sent: string; comments: number }[] = []): Waiting[] {
  const out: Waiting[] = []
  for (const p of f.passes) if (!p.to_me) out.push({ key: `p:${p.id}`, title: `${p.ref} · ${p.what}`, sub: p.status === 'Done' ? 'Done' : p.due_at ? `Asked for by ${shortDate(istDay(p.due_at))}` : `Passed on ${shortDate(istDay(p.created_at))}`, who: p.to_name ?? '', to: passTo(p) })
  for (const a of approvals) out.push({ key: `a:${a.id}`, title: `${a.ref ?? 'Draft'} · Proforma`, sub: line(a.party, a.sent, a.comments > 0 && plural(a.comments, 'comment')), who: 'Approval', to: a.ff_id ? `/freight/${a.ff_id}?tab=invoicing&invoice=${a.invoice_id}` : `/accounts?invoice=${a.invoice_id}` })
  if (f.me.documents || f.me.accounts) for (const r of [...f.dos].sort(doOrder)) {
    const t = doTurn(r, f.today)
    if (isMine(t.who, f.me) || t.who === 'containers' || t.who === 'hold' || (t.who === 'approval' && approvals.some((a) => a.ff_id === r.id))) continue
    out.push({ key: `d:${r.id}`, title: `${r.ref} · DO`, sub: t.who === 'customer' ? 'Our invoice is unpaid' : t.who === 'line' ? "Line's invoice not in yet" : t.text.charAt(0).toUpperCase() + t.text.slice(1), who: whoName(t.who, f.people), to: `/freight/${r.id}?tab=lifecycle` })
  }
  return out
}
