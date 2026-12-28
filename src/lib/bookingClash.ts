/** Two people on one booking (audit F145): which of the fields being saved now hold something else than this person saw when they pressed Edit. */
export interface Clash { label: string; now: string; mine: string }
const inOrder = (v: unknown): unknown => Array.isArray(v) ? v.map(inOrder) : v && typeof v === 'object'
  ? Object.fromEntries(Object.entries(v).filter(([, x]) => x != null && x !== '' && x !== false).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, inOrder(x)])) : v
export const flat = (v: unknown): string => {
  if (v == null || v === '' || v === false) return ''
  // the database hands an object back with its fields in its own order, and an empty one says nothing
  if (typeof v === 'object') { const j = JSON.stringify(inOrder(v)); return j === '[]' || j === '{}' ? '' : j }
  const s = String(v).trim()
  if (/^\d{4}-\d\d-\d\d([T ]|$)/.test(s)) return s.slice(0, 10)
  return /^-?\d+(\.\d+)?$/.test(s) ? String(Number(s)) : s
}
const show = (v: unknown): string => { const s = flat(v); return /^\d{4}-\d\d-\d\d$/.test(s) ? s.split('-').reverse().join('/') : s === 'true' ? 'yes' : s || 'empty' }
const LABEL: Record<string, string> = { destination: 'POD', port_of_loading: 'POL', fpod: 'FPOD', origin: 'Port of receipt', customer_name: 'Booking party', mbl_no: 'MBL no.', hbl_no: 'HBL no.', pol_etd: 'ETD', pod_eta: 'ETA', free_days: 'Free days', hs_code: 'HS codes', volume_m3: 'Volume', do_valid_upto: 'DO valid upto', un_number: 'UN number', imo_class: 'IMO class', hazmat_status: 'Hazardous' }
export const labelOf = (k: string) => LABEL[k] ?? k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** keys: the columns being saved. A column that only holds an id is not named when its own name field is there too. */
export function clashes(keys: string[], seen: (column: string) => unknown, now: Record<string, unknown>, mine: Record<string, unknown>): Clash[] {
  return keys.filter((k) => k in now && flat(now[k]) !== flat(seen(k)) && flat(now[k]) !== flat(mine[k]) && !(k.endsWith('_id') && keys.length > 1))
    .map((k) => ({ label: labelOf(k), now: show(now[k]), mine: show(mine[k]) }))
}

/** How many containers the booking says it has: "5", "5 x 20GP" or "2x20GP, 3x40HC". Null when it does not say. */
export function saidContainers(text: string | number | null | undefined): number | null {
  const s = String(text ?? '').trim()
  if (!s) return null
  const parts = [...s.matchAll(/(\d+)\s*[x×*]\s*\d{2}/gi)].map((m) => Number(m[1]))
  if (parts.length) return parts.reduce((a, b) => a + b, 0)
  const n = /^\d+/.exec(s)
  return n ? Number(n[0]) : null
}
export function containerCountNote(said: number | null, rows: number): string {
  if (said == null || !rows || said === rows) return ''
  return `The booking says ${said} container${said === 1 ? '' : 's'}, but ${rows} ${rows === 1 ? 'is' : 'are'} listed here. ${rows < said ? 'Add the missing ones' : 'Remove the extra ones'}, or correct the number on the Shipment tab.`
}
