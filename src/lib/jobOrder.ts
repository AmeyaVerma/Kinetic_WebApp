/** R6: the job order mail to the CFS (spec section 4). Pure text helpers; the mail itself is composed in JobOrderDialog. */

export interface CfsMail {
  id: string
  name: string
  code: string | null
  mail_to: string | null
  mail_cc: string | null
  contact_names: string | null
  mail_body: string | null
}

export interface JobOrderStatus {
  sent: boolean
  sent_at?: string
  sent_by?: string | null
  cfs_id?: string | null
  cfs_name?: string | null
  containers?: number
  now_cfs_id?: string | null
  now_containers?: number
  changed?: boolean
}

/** 20, 40 or 45 from a container type such as "20GP", "40' HC" or "40HC". */
export function sizeOfType(t: string | null | undefined): number | null {
  const m = (t ?? '').match(/(20|40|45)/)
  return m ? Number(m[1]) : null
}

/** [[20, 8]] or [[20, 2], [40, 3]]; containers with no readable size are counted under 0. */
export function sizeCounts(types: (string | null | undefined)[]): [number, number][] {
  const by = new Map<number, number>()
  for (const t of types) { const s = sizeOfType(t) ?? 0; by.set(s, (by.get(s) ?? 0) + 1) }
  return [...by.entries()].sort((a, b) => a[0] - b[0])
}

/** "8X20'CONT" or "2X20'+3X40'CONT" (subject line). */
export function subjectBoxes(types: (string | null | undefined)[]): string {
  const parts = sizeCounts(types).map(([s, n]) => (s ? `${n}X${s}'` : `${n}X`))
  return `${parts.join('+')}CONT`
}

/** "8 x 20'" or "2 x 20' + 3 x 40'" (body). */
export function bodyBoxes(types: (string | null | undefined)[]): string {
  return sizeCounts(types).map(([s, n]) => (s ? `${n} x ${s}'` : `${n} x`)).join(' + ')
}

const dmy = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split('-'); return `${d}.${m}.${y}` }

export interface JobOrderFacts {
  vessel?: string | null
  voyage?: string | null
  blNo?: string | null
  eta?: string | null
  types: (string | null | undefined)[]
  cfsId?: string | null
}

/** What is still missing before the mail can be built. */
export function jobOrderMissing(f: JobOrderFacts, cfs: CfsMail | null): string[] {
  const out: string[] = []
  if (!f.cfsId) out.push('CFS (pick it in Shipment details)')
  else if (cfs && !(cfs.mail_to ?? '').trim()) out.push('the CFS mail address (Admin sets it in Master Data > CFS)')
  if (!(f.vessel ?? '').trim()) out.push('vessel')
  if (!(f.voyage ?? '').trim()) out.push('voyage')
  if (!(f.blNo ?? '').trim()) out.push('BL number')
  if (!f.eta) out.push('ETA')
  if (f.types.length === 0) out.push('containers')
  return out
}

/** JOB ORDER FOR {vessel} VOY - {voyage} //{8X20'CONT}//B/L NO. {BL}//ETA ; {dd.mm.yyyy}. */
export function jobOrderSubject(f: JobOrderFacts, revised: boolean): string {
  const s = `JOB ORDER FOR ${(f.vessel ?? '').trim()} VOY - ${(f.voyage ?? '').trim()} //${subjectBoxes(f.types)}//B/L NO. ${(f.blNo ?? '').trim()}//ETA ; ${f.eta ? dmy(f.eta) : ''}`
  return revised ? `REVISED ${s}` : s
}

/** Fills the CFS template: its own words are kept, only the {tokens} are replaced. */
export function jobOrderBody(template: string, cfs: CfsMail, types: (string | null | undefined)[], sender: { name: string; phone: string }): string {
  return template
    .replace(/\{count\} x \{size\}'/g, bodyBoxes(types))
    .replace(/\{CFS short code\}/g, cfs.code || cfs.name)
    .replace(/\{CFS contact names\}/g, cfs.contact_names || 'Team')
    .replace(/\{count\}/g, String(types.length))
    .replace(/\{size\}/g, sizeCounts(types).map(([s]) => s).join('/'))
    .replace(/\{sender name\}/g, sender.name)
    .replace(/\{sender phone\}/g, sender.phone)
}

export const splitAddrs = (v: string) => v.split(/[;,]/).map((a) => a.trim()).filter(Boolean)

/** An Outlook / default-mail link. It cannot carry attachments (the dialog says so) and long bodies are cut by some mail programs. */
export function mailtoLink(to: string, cc: string, subject: string, body: string): string {
  const q = [`subject=${encodeURIComponent(subject)}`, `body=${encodeURIComponent(body.replace(/\n/g, '\r\n'))}`]
  const ccs = splitAddrs(cc).join(';')
  if (ccs) q.unshift(`cc=${encodeURIComponent(ccs)}`)
  return `mailto:${splitAddrs(to).join(';')}?${q.join('&')}`
}
