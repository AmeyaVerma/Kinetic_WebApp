import type { CanPayload } from './pdf/templates/RksDocuments'
import { needsJobOrder } from './jobOrders.ts'
import { isoFromTyped } from './typedDay.ts'

/**
 * siddharth, 30 Dec: what is changed on the arrival notice is changed on the booking too. Pure rules here; ff/IssueDocumentDialog saves them.
 * Only what the person typed in this window goes: an older notice opened again may hold an older ETA than the booking, and that never overwrites it.
 */
type Notice = Pick<CanPayload, 'eta_pod' | 'etd_pol' | 'igm' | 'igm_item' | 'free_days_n' | 'cfs' | 'empty_yard' | 'hbl_no' | 'hbl_terms' | 'containers'> & Partial<Pick<CanPayload, 'pod' | 'place_of_delivery'>>
export interface NoticeChanges {
  /** columns of the booking */ booking: Record<string, string | number | null>
  /** ETD and ETA: on a voyage of the vessel list they are the voyage's */ dates: { pol_etd?: string; pod_eta?: string }
  /** columns of a container, by its number */ boxes: { no: string; set: Record<string, string | number | null> }[]
  /** what is said before Issue is pressed */ says: string[]
}
const t = (v: string | undefined | null) => (v ?? '').trim()
const FILLER = /^(to be advised|as per do|—|-)$/i
const num = (v: string): number | null => { const n = Number(v.replace(/,/g, '')); return v && Number.isFinite(n) ? n : null }

export function noticeChanges(now: Notice, opened: Notice, booking: Notice): NoticeChanges {
  const out: NoticeChanges = { booking: {}, dates: {}, boxes: [], says: [] }
  const typed = (k: keyof Omit<Notice, 'containers'>): string | null => {
    const v = t(now[k])
    return v && !FILLER.test(v) && v !== t(opened[k]) && v !== t(booking[k]) ? v : null
  }
  const say = (label: string, v: string) => out.says.push(`${label} ${v}`)
  const day = (k: 'eta_pod' | 'etd_pol', col: 'pod_eta' | 'pol_etd', label: string) => {
    const v = typed(k), iso = v && isoFromTyped(v)
    if (iso && iso !== isoFromTyped(booking[k])) { out.dates[col] = iso; say(label, v!) }
  }
  day('eta_pod', 'pod_eta', 'ETA at POD'); day('etd_pol', 'pol_etd', 'ETD at POL')
  const igm = typed('igm')
  if (igm) {
    const m = /^(\d+)\s*(?:\/\s*(.+))?$/.exec(igm), on = m?.[2] ? isoFromTyped(m[2].trim()) : ''
    if (m && (!m[2] || on)) { out.booking.igm_no = m[1]; if (on) out.booking.igm_date = on; say('IGM', igm) }
  }
  const text: [keyof Omit<Notice, 'containers'>, string, string][] = [['igm_item', 'igm_item_no', 'IGM item'], ['cfs', 'cfs_name', 'CFS'], ['empty_yard', 'empty_container_yard_origin', 'empty yard'], ['hbl_no', 'hbl_no', 'HBL no.']]
  // January change 12: the booking keeps a CFS only when it goes to Nhava Sheva; elsewhere what is typed stays on the notice
  const ours = needsJobOrder(booking.place_of_delivery, booking.pod)
  for (const [k, col, label] of text) { const v = typed(k); if (v && (k !== 'cfs' || ours)) { out.booking[col] = v; say(label, v) } }
  const terms = typed('hbl_terms'), pc = terms && (/^prepaid$/i.test(terms) ? 'Prepaid' : /^collect$/i.test(terms) ? 'Collect' : null)
  if (pc && pc !== booking.hbl_terms) { out.booking.hbl_freight_terms = pc; say('HBL freight', pc) }
  const free = typed('free_days_n')
  if (free && /^\d{1,3}$/.test(free)) { out.booking.free_days = Number(free); say('free days', free) }
  const cols: ['seal' | 'packages' | 'gross' | 'net' | 'description', string, string, boolean][] = [['seal', 'seal_no', 'seal', false], ['packages', 'packages', 'packages', false], ['gross', 'gross_weight_kg', 'gross weight', true], ['net', 'net_weight_kg', 'net weight', true], ['description', 'description', 'description', false]]
  for (const c of now.containers) {
    const no = t(c.no).toUpperCase(), of = (n: Notice) => n.containers.find((x) => t(x.no).toUpperCase() === no)
    const base = no ? of(booking) : undefined
    if (!base) continue // a container the booking does not have is added on the booking, not here
    const was = of(opened) ?? base, set: Record<string, string | number | null> = {}
    for (const [k, col, label, isNum] of cols) {
      const v = t(c[k])
      if (!v || v === t(was[k]) || v === t(base[k])) continue
      const n = isNum ? num(v) : null
      if (isNum && (n === null || n < 0 || n === num(t(base[k])))) continue
      set[col] = isNum ? n : v; say(`${no} ${label}`, v)
    }
    if (Object.keys(set).length) out.boxes.push({ no, set })
  }
  return out
}
