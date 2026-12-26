import type { PortalStatus } from '../../../../lib/portalStatus'

/** The words and checks of the agent portal (docs/KINETIC_PORTAL_RULES.md, Agent portal). Plain helpers, so tests/portal can run them in node. */

/** The moves an agent may report, in the words the depot uses. */
export const GATE_MOVES: { key: string; label: string }[] = [
  { key: 'discharge', label: 'Discharged from vessel' },
  { key: 'gate_out_port', label: 'Gate out full (to consignee)' },
  { key: 'gate_in_depot', label: 'Gate in empty (at depot)' },
  { key: 'gate_out_depot', label: 'Gate out empty (to shipper)' },
  { key: 'gate_in_port', label: 'Gate in full (at port)' },
  { key: 'survey_sound', label: 'Survey: sound' },
  { key: 'survey_damaged', label: 'Survey: damaged' },
]
const OTHER_MOVES: Record<string, string> = { load: 'Loaded on vessel', ts_load: 'Loaded on vessel', ts_discharge: 'Discharged for transhipment', cancel_pickup: 'Pick-up cancelled', repair_passed: 'Repaired', on_hire: 'On hire', repo_in: 'Empty in', repo_out: 'Empty out' }
const plain = (v: string) => { const t = v.replace(/_/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : '' }
export const moveLabel = (k: string | null | undefined): string => (k ? GATE_MOVES.find((m) => m.key === k)?.label ?? OTHER_MOVES[k] ?? plain(k) : '')

const BOX_STATE: Record<string, PortalStatus> = {
  on_vessel: { label: 'On board', tone: 'blue' }, in_transshipment: { label: 'In transhipment', tone: 'blue' }, discharged: { label: 'Discharged', tone: 'purple' },
  full_out: { label: 'With consignee', tone: 'blue' }, empty_out: { label: 'With shipper', tone: 'blue' }, full_in: { label: 'Full at port', tone: 'grey' },
  empty_returned: { label: 'Empty, to survey', tone: 'amber' }, available: { label: 'Empty in depot', tone: 'green' }, returned: { label: 'Empty returned', tone: 'green' }, damaged: { label: 'Damaged', tone: 'red' }, hold: { label: 'On hold', tone: 'red' },
}
/** An amount as people type it: 1250.5, 1,250.50 or, in India, 1,25,050. A comma counts only as a thousands mark; NaN for 1250,50, which could be read as 125,050. */
export function typedAmount(s: string): number {
  const t = s.trim()
  return /^(\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})+,\d{3})(\.\d*)?$/.test(t) ? Number(t.replace(/,/g, '')) : NaN
}
const BY_LABEL = new Map(Object.values(BOX_STATE).map((x) => [x.label.toLowerCase(), x]))
/** Where a container is. Takes our own code or the word itself. */
export function boxState(state: string | null | undefined): PortalStatus {
  const k = (state ?? '').trim()
  return BOX_STATE[k] ?? BY_LABEL.get(k.toLowerCase()) ?? { label: plain(k) || 'Not known yet', tone: 'grey' }
}

/** Free days of a container: only days, never an amount. */
export function freeText(left: number | null | undefined): { text: string; tone: 'ok' | 'warn' | 'bad' } | null {
  if (left == null) return null
  const d = (n: number) => `${n} day${n === 1 ? '' : 's'}`
  if (left < 0) return { text: `${d(-left)} over free time`, tone: 'bad' }
  return { text: left === 0 ? 'Last free day today' : `${d(left)} left`, tone: left <= 2 ? 'warn' : 'ok' }
}

export type Release = 'Hold' | 'Release' | 'Original' | null
/** Rule 7: may the cargo go out? Never says why not. */
export function releaseSign(r: Release): PortalStatus | null {
  if (r === 'Hold') return { label: 'Hold', tone: 'red' }
  if (r === 'Release') return { label: 'Release', tone: 'green' }
  if (r === 'Original') return { label: 'Release against original BL', tone: 'amber' }
  return null
}

/** What we answered: a move or a request. The database may send its own word or the outside one. */
export function answerSign(status: string): PortalStatus {
  if (/^(accepted|approved)$/i.test(status)) return { label: 'Accepted', tone: 'green' }
  if (/^(not accepted|rejected)$/i.test(status)) return { label: 'Not accepted', tone: 'red' }
  return { label: 'With Kinetic', tone: 'amber' }
}
export function soaSign(status: string): PortalStatus {
  if (status === 'Approved') return { label: 'Approved', tone: 'green' }
  if (status === 'Changed') return { label: 'Corrected by Kinetic', tone: 'blue' }
  return { label: 'With Kinetic', tone: 'amber' }
}

/** "Jebel Ali to Nhava Sheva" */
export const routeText = (from: string | null | undefined, to: string | null | undefined): string => [from, to].filter(Boolean).join(' to ') || '-'
/** Container number as the depot prints it: DEMU 100001 1 */
export const boxNo = (n: string): string => (/^[A-Z]{4}\d{7}$/.test(n) ? `${n.slice(0, 4)} ${n.slice(4, 10)} ${n.slice(10)}` : n)
export const cleanNo = (n: string): string => n.toUpperCase().replace(/[^A-Z0-9]/g, '')

// Files ---------------------------------------------------------------------------------------------------------------
export const AGENT_FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png']
const MAX = 10 * 1024 * 1024
/** Plain reason a file cannot go, or null. The database takes the same kinds. */
export function agentFileProblem(f: { name: string; type: string; size: number }, photo = false): string | null {
  if (photo ? !/^image\/(jpeg|png)$/.test(f.type) : !AGENT_FILE_TYPES.includes(f.type)) return `${f.name}: choose ${photo ? 'a JPG or PNG photo' : 'a PDF, JPG or PNG file'}.`
  if (f.size > MAX) return `${f.name} is over 10 MB.`
  return f.size === 0 ? `${f.name} is empty.` : null
}
export const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }
/** The name a file is stored under: plain letters, and the ending of its kind. */
export const storedName = (f: { name: string; type: string }): string => `${f.name.replace(/\.[^.]*$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || 'file'}.${EXT[f.type] ?? 'pdf'}`

// Gate move (rule 4) --------------------------------------------------------------------------------------------------
export interface MoveForm { no: string; event: string; date: string; time: string; depot: string; condition: string; note: string }
export const needsEir = (event: string): boolean => event.startsWith('gate_')
export const needsPhotos = (event: string, condition: string): boolean => event === 'survey_damaged' || condition === 'damaged'
export function moveProblem(f: MoveForm, hasEir: boolean, photos: number, now: number): string | null {
  if (cleanNo(f.no).length < 4 || !f.date || !f.time) return 'Fill in the container, the date and the time.'
  if (!f.event) return 'Choose the move.'
  const at = new Date(`${f.date}T${f.time}:00`).getTime()
  if (Number.isNaN(at)) return 'The date or the time is not right.'
  if (at > now + 5 * 60_000) return 'The move cannot be in the future.'
  if (f.event === 'gate_in_depot' && !f.depot.trim()) return 'Type the depot the container came back to.'
  if (needsEir(f.event) && !hasEir) return 'Attach the EIR. This move cannot go without it.'
  if (needsPhotos(f.event, f.condition) && !photos) return 'Attach photos of the damage.'
  return null
}

// SOA (rule 5) --------------------------------------------------------------------------------------------------------
export function monthText(m: string): string {
  const d = new Date(`${m.slice(0, 7)}-01T00:00:00`)
  return Number.isNaN(d.getTime()) ? m : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}
/** The months an SOA can still be sent for: this month and the 11 before it, without those we have decided. */
export function openMonths(today: string, soas: { month: string; status: string }[]): string[] {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1
  const done = new Set(soas.filter((s) => s.status !== 'Waiting').map((s) => s.month.slice(0, 7)))
  return Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(y, m - i, 1)).toISOString().slice(0, 7)).filter((x) => !done.has(x)).map((x) => `${x}-01`)
}

// Home ----------------------------------------------------------------------------------------------------------------
/** Moves we did not accept in the last 30 days that were not sent again. */
export function movesToRedo<T extends { no: string; event: string; status: string; sent_at: string }>(moves: T[], now: number): T[] {
  return moves.filter((m) => answerSign(m.status).label === 'Not accepted' && now - new Date(m.sent_at).getTime() < 30 * 86_400_000
    && !moves.some((x) => x.no === m.no && x.event === m.event && x.sent_at > m.sent_at))
}
