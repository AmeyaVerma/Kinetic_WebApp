/**
 * Kinetic NVOCC cut-off alerts (21 Dec, task "SI, VGM and gate cut-off alerts").
 *
 * Each export booking carries its SI, VGM and gate cut-offs (bookings.planned_si_cutoff, planned_vgm_cutoff, planned_gate_close, with
 * planned_cy_cutoff standing in for the gate when gate close is empty). The vessel and voyage master fills and keeps these in sync, so
 * the alerts read the booking and never the master directly.
 *
 * A cut-off raises an alert from 3 days before it until its step is done:
 *   SI   -> lifecycle tick "SI received" (lc_si)
 *   VGM  -> lifecycle tick "VGM received" (lc_vgm), or every box on the booking has a declared VGM
 *   Gate -> every box on the booking is marked "Gated in at port"
 * Nothing is raised once the booking has sailed, is closed or cancelled, or is an import. A missed cut-off stays for 14 days.
 * This file has no reads, so the rules can be tested on their own (tests/cutoff/kl-cutoff.test.mjs).
 */

export type KlCutoffKind = 'si' | 'vgm' | 'gate'
/** missed = past and not done; d1 = within 24 hours; d2 = within 48 hours; d3 = within 72 hours */
export type KlCutoffStage = 'missed' | 'd1' | 'd2' | 'd3'

export interface KlCutoffBooking {
  id: string
  ref: string
  party: string
  vessel: string
  direction: string
  status: string
  cancelled: boolean
  si: string | null
  vgm: string | null
  gateClose: string | null
  cyCutoff: string | null
  /** box numbers on the booking (upper case, no spaces); may be fewer than boxQty while boxes are not yet nominated */
  boxNos: string[]
  boxQty: number
}

export interface KlCutoffFacts {
  ticks: Set<string>
  /** boxes marked gated in */
  gatedIn: Set<string>
  /** boxes with a declared VGM */
  vgmBoxes: Set<string>
  /** any box marked sailed */
  sailed: boolean
  /** box numbers allocated to the booking (read with the facts, joined to boxNos by the loader) */
  allocated?: string[]
}

export interface KlCutoffAlert {
  key: string
  bookingId: string
  ref: string
  party: string
  vessel: string
  kind: KlCutoffKind
  label: string
  stage: KlCutoffStage
  /** the moment the cut-off falls (date-only cut-offs count until 11:59 PM India time) */
  due: string
  dateOnly: boolean
  /** hours left (negative once missed), rounded down */
  hoursLeft: number
  /** what is still not done, in plain words */
  missing: string
}

export const KL_CUTOFF_LABEL: Record<KlCutoffKind, string> = { si: 'SI cut-off', vgm: 'VGM cut-off', gate: 'Gate cut-off' }
const STOP_STATUSES = new Set(['Sailed', 'BL released', 'Arrived', 'Delivered', 'Empty returned', 'Closed', 'Cancelled', 'Void', 'Voided'])
const HOUR = 3_600_000
const IST_MS = 5.5 * HOUR
const MISSED_KEEP_DAYS = 14

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * When a cut-off falls. A value with no time of day (saved as midnight UTC, or midnight India time) counts until the end of that day in
 * India, the same rule as the RKS gate-in cut-off (lib/rksCutoff.ts), so "22 Dec" never reads as missed at 5:30 AM on the 22nd.
 */
export function cutoffMoment(v: string | null | undefined): { at: number; dateOnly: boolean } | null {
  if (!v) return null
  const s = String(v).trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { at: Date.parse(`${s}T23:59:00+05:30`), dateOnly: true }
  const t = Date.parse(s)
  if (Number.isNaN(t)) return null
  const u = new Date(t)
  if (u.getUTCHours() === 0 && u.getUTCMinutes() === 0) {
    const day = `${u.getUTCFullYear()}-${pad(u.getUTCMonth() + 1)}-${pad(u.getUTCDate())}`
    return { at: Date.parse(`${day}T23:59:00+05:30`), dateOnly: true }
  }
  const i = new Date(t + IST_MS)
  if (i.getUTCHours() === 0 && i.getUTCMinutes() === 0) {
    const day = `${i.getUTCFullYear()}-${pad(i.getUTCMonth() + 1)}-${pad(i.getUTCDate())}`
    return { at: Date.parse(`${day}T23:59:00+05:30`), dateOnly: true }
  }
  return { at: t, dateOnly: false }
}

export function stageOf(hoursLeft: number): KlCutoffStage | null {
  if (hoursLeft < 0) return hoursLeft >= -MISSED_KEEP_DAYS * 24 ? 'missed' : null
  if (hoursLeft <= 24) return 'd1'
  if (hoursLeft <= 48) return 'd2'
  if (hoursLeft <= 72) return 'd3'
  return null
}

const boxTotal = (b: KlCutoffBooking) => Math.max(b.boxQty || 0, b.boxNos.length)
const boxWord = (n: number) => (n === 1 ? 'box' : 'boxes')

/** What is still not done for one cut-off, or null when it is done. */
export function missingFor(kind: KlCutoffKind, b: KlCutoffBooking, f: KlCutoffFacts): string | null {
  if (kind === 'si') return f.ticks.has('lc_si') ? null : 'SI not received yet'
  const total = boxTotal(b)
  if (kind === 'vgm') {
    if (f.ticks.has('lc_vgm')) return null
    const have = b.boxNos.filter((n) => f.vgmBoxes.has(n)).length
    if (total > 0 && b.boxNos.length >= total && have >= total) return null
    if (total === 0) return 'VGM not received yet'
    return have === 0 ? `VGM not received for any of the ${total} ${boxWord(total)}` : `VGM for ${have} of ${total} ${boxWord(total)}`
  }
  const gated = b.boxNos.filter((n) => f.gatedIn.has(n)).length
  if (total > 0 && b.boxNos.length >= total && gated >= total) return null
  if (total === 0) return 'no boxes on the booking yet'
  const left = total - gated
  return `${left} of ${total} ${boxWord(total)} not gated in`
}

/** The alerts for a set of bookings, soonest and missed first. */
export function klCutoffAlerts(rows: KlCutoffBooking[], facts: Map<string, KlCutoffFacts>, now: number = Date.now()): KlCutoffAlert[] {
  const empty: KlCutoffFacts = { ticks: new Set(), gatedIn: new Set(), vgmBoxes: new Set(), sailed: false }
  const out: KlCutoffAlert[] = []
  for (const b of rows) {
    if (b.cancelled || b.direction !== 'Export' || STOP_STATUSES.has(b.status)) continue
    const f = facts.get(b.id) ?? empty
    if (f.sailed || f.ticks.has('lc_close')) continue
    const dates: [KlCutoffKind, string | null][] = [['si', b.si], ['vgm', b.vgm], ['gate', b.gateClose ?? b.cyCutoff]]
    for (const [kind, raw] of dates) {
      const m = cutoffMoment(raw)
      if (!m) continue
      const hoursLeft = Math.floor((m.at - now) / HOUR)
      const stage = stageOf((m.at - now) / HOUR)
      if (!stage) continue
      const missing = missingFor(kind, b, f)
      if (!missing) continue
      out.push({
        // the stage is in the key, so a line read at 3 days comes back unread at 1 day and again once missed
        key: `kl:cut:${b.id}:${kind}:${stage}`,
        bookingId: b.id, ref: b.ref, party: b.party, vessel: b.vessel, kind, label: KL_CUTOFF_LABEL[kind], stage,
        due: new Date(m.at).toISOString(), dateOnly: m.dateOnly, hoursLeft, missing,
      })
    }
  }
  return out.sort((a, b) => Date.parse(a.due) - Date.parse(b.due))
}

const fmtIst = (iso: string, withTime: boolean) => new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(withTime ? { hour: 'numeric', minute: '2-digit', hour12: true } : {}),
}).format(new Date(iso))

/** "today", "tomorrow", "in 5 hours", "missed" and the like, for one alert. */
export function whenText(a: KlCutoffAlert, now: number = Date.now()): string {
  if (a.stage === 'missed') return `missed on ${fmtIst(a.due, !a.dateOnly)}`
  const dayOf = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(t))
  const today = dayOf(now)
  const dueDay = dayOf(Date.parse(a.due))
  const tomorrow = dayOf(now + 24 * HOUR)
  if (!a.dateOnly && a.hoursLeft < 12) return a.hoursLeft <= 0 ? `due within the hour (${fmtIst(a.due, true)})` : `in ${a.hoursLeft} ${a.hoursLeft === 1 ? 'hour' : 'hours'} (${fmtIst(a.due, true)})`
  const at = a.dateOnly ? '' : `, ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(a.due))}`
  if (dueDay === today) return `today${at}`
  if (dueDay === tomorrow) return `tomorrow${at}`
  return `on ${fmtIst(a.due, !a.dateOnly)}`
}

/** One line for the bell: "SI cut-off tomorrow: SI not received yet". */
export function alertLine(a: KlCutoffAlert, now: number = Date.now()): string {
  return `${a.label} ${whenText(a, now)}: ${a.missing}`
}

/** 0 = urgent (missed or within a day), 1 = within two days, 2 = within three days. */
export const sevOf = (s: KlCutoffStage): 0 | 1 | 2 => (s === 'missed' || s === 'd1' ? 0 : s === 'd2' ? 1 : 2)
