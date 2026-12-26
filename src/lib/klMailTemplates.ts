/**
 * Part 7 (18 Dec): Kinetic's NVOCC mail templates (CRO, arrival notice, DO). Pure text helpers; nothing here sends anything.
 * The templates are kept in kl_settings under one key (Admin writes, staff read), so no new table is needed. A missing or
 * blank template falls back to the default below. The booking's Send menu fills the {placeholders} and opens the mail in
 * Outlook for a person to check, attach and send.
 */

export type KlMailKind = 'cro' | 'arrival' | 'do'

export interface KlMailTemplate { to: string; cc: string; subject: string; body: string }
export type KlMailTemplates = Record<KlMailKind, KlMailTemplate>

/** The kl_settings key the three templates are saved under. */
export const KL_MAIL_SETTING_KEY = 'mail_templates'

export const KL_MAIL_KINDS: { kind: KlMailKind; label: string; who: string }[] = [
  { kind: 'cro', label: 'CRO', who: 'to the depot or transporter' },
  { kind: 'arrival', label: 'Arrival notice', who: 'to the consignee and notify party' },
  { kind: 'do', label: 'DO', who: 'to the consignee or CHA' },
]

/** Every placeholder the templates can use, with what it is filled with. */
export const KL_MAIL_PLACEHOLDERS: [string, string][] = [
  ['{booking no}', 'the NVOCC booking number'],
  ['{HBL}', 'the house BL number'],
  ['{line}', 'the shipping line'],
  ['{vessel}', 'vessel name'],
  ['{voyage}', 'voyage number'],
  ['{ETA}', 'arrival date'],
  ['{POL}', 'port of loading'],
  ['{POD}', 'port of discharge'],
  ['{containers}', 'container numbers with their type, one a line'],
  ['{container count}', "count and type, for example 2 x 40HC"],
  ['{free days till}', 'last free day (import) or the free days (export)'],
  ['{depot}', 'the depot on the CRO or booking'],
  ['{CRO no}', 'the current CRO number'],
  ['{consignee}', 'consignee name'],
  ['{notify party}', 'notify party name'],
  ['{shipper}', 'shipper name'],
  ['{sender name}', 'your name'],
]

export const KL_MAIL_DEFAULTS: KlMailTemplates = {
  cro: {
    to: '', cc: '',
    subject: 'CRO {CRO no} // {booking no} // {container count} // {vessel} {voyage}',
    body: 'Dear Sir or Madam,\n\nPlease release the following empty containers against booking {booking no}.\n\nCRO no: {CRO no}\nDepot: {depot}\nContainers: {container count}\n{containers}\nVessel / voyage: {vessel} / {voyage}\nPOL: {POL}\nPOD: {POD}\n\nKindly confirm the release.\n\nRegards,\n{sender name}\nKinetic Line',
  },
  arrival: {
    to: '', cc: '',
    subject: 'Arrival notice // HBL {HBL} // {vessel} {voyage} // ETA {ETA}',
    body: 'Dear Sir or Madam,\n\nPlease note the arrival details of your shipment.\n\nHBL no: {HBL}\nShipping line: {line}\nVessel / voyage: {vessel} / {voyage}\nETA: {ETA}\nPOL: {POL}\nPOD: {POD}\nContainers: {container count}\n{containers}\nFree days till: {free days till}\n\nPlease arrange the documents and clearance in time. Detention applies after the free days.\n\nRegards,\n{sender name}\nKinetic Line',
  },
  do: {
    to: '', cc: '',
    subject: 'Delivery order // HBL {HBL} // {vessel} {voyage}',
    body: 'Dear Sir or Madam,\n\nPlease find the delivery order for the shipment below attached.\n\nHBL no: {HBL}\nShipping line: {line}\nVessel / voyage: {vessel} / {voyage}\nETA: {ETA}\nContainers: {container count}\n{containers}\nFree days till: {free days till}\nEmpty return depot: {depot}\n\nPlease return the empty containers to the depot within the free days.\n\nRegards,\n{sender name}\nKinetic Line',
  },
}

/** The saved value read back as three complete templates; anything missing or blank takes the default. */
export function klMailTemplatesFrom(value: unknown): KlMailTemplates {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, Partial<KlMailTemplate> | undefined>
  const one = (k: KlMailKind): KlMailTemplate => {
    const s = v[k] ?? {}
    const d = KL_MAIL_DEFAULTS[k]
    return {
      to: typeof s.to === 'string' ? s.to : d.to,
      cc: typeof s.cc === 'string' ? s.cc : d.cc,
      subject: typeof s.subject === 'string' && s.subject.trim() ? s.subject : d.subject,
      body: typeof s.body === 'string' && s.body.trim() ? s.body : d.body,
    }
  }
  return { cro: one('cro'), arrival: one('arrival'), do: one('do') }
}

export interface KlMailFacts {
  bookingNo: string
  hbl?: string | null
  line?: string | null
  vessel?: string | null
  voyage?: string | null
  eta?: string | null
  pol?: string | null
  pod?: string | null
  /** one entry per box: number and type */
  boxes: { no: string; type: string | null }[]
  /** used when no box is allocated yet: the booking's own count and type */
  bookedQty?: number | null
  bookedType?: string | null
  freeDaysTill?: string | null
  depot?: string | null
  croNo?: string | null
  consignee?: string | null
  notifyParty?: string | null
  shipper?: string | null
  senderName?: string | null
}

const dmy = (iso: string | null | undefined): string => {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso ?? '')
}

/** "2 x 40HC + 1 x 20GP" from the boxes, or the booked count and type when none is allocated yet. */
export function klContainerCount(f: Pick<KlMailFacts, 'boxes' | 'bookedQty' | 'bookedType'>): string {
  if (f.boxes.length) {
    const by = new Map<string, number>()
    for (const b of f.boxes) { const t = (b.type ?? '').trim() || 'box'; by.set(t, (by.get(t) ?? 0) + 1) }
    return [...by.entries()].map(([t, n]) => `${n} x ${t}`).join(' + ')
  }
  const n = Number(f.bookedQty ?? 0)
  return n > 0 ? `${n} x ${(f.bookedType ?? '').trim() || 'box'}` : ''
}

/** Last free day, counting the start day: an import box discharged on the 1st with 14 free days is free till the 14th. */
export function klFreeDaysTill(start: string | null | undefined, freeDays: number | null | undefined): string | null {
  const m = String(start ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m || freeDays == null || !(freeDays > 0)) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + (freeDays - 1) * 86400000
  return new Date(t).toISOString().slice(0, 10)
}

/** Fills every {placeholder}. A value that is not known yet is left blank, so staff see the gap when they check the mail. */
export function fillKlMail(text: string, f: KlMailFacts): string {
  const values: Record<string, string> = {
    '{booking no}': f.bookingNo ?? '',
    '{HBL}': f.hbl ?? '',
    '{line}': f.line ?? '',
    '{vessel}': f.vessel ?? '',
    '{voyage}': f.voyage ?? '',
    '{ETA}': f.eta ? dmy(f.eta) : '',
    '{POL}': f.pol ?? '',
    '{POD}': f.pod ?? '',
    '{containers}': f.boxes.map((b) => `${b.no}${b.type ? ` (${b.type})` : ''}`).join('\n'),
    '{container count}': klContainerCount(f),
    '{free days till}': f.freeDaysTill ? (/^\d{4}-\d{2}-\d{2}/.test(f.freeDaysTill) ? dmy(f.freeDaysTill) : f.freeDaysTill) : '',
    '{depot}': f.depot ?? '',
    '{CRO no}': f.croNo ?? '',
    '{consignee}': f.consignee ?? '',
    '{notify party}': f.notifyParty ?? '',
    '{shipper}': f.shipper ?? '',
    '{sender name}': f.senderName ?? '',
  }
  // customers see the shipping line, never the Master BL number (D14): a saved template that still asks for it loses that line
  let out = text.split('\n').filter((l) => !/^[^{}]*\{MBL\}\s*$/.test(l)).join('\n').split('{MBL}').join('')
  for (const [k, v] of Object.entries(values)) out = out.split(k).join(v)
  return out
}

/** Placeholders the template uses that have no value on this booking yet (shown to staff before they open the mail). */
export function klMailGaps(t: KlMailTemplate, f: KlMailFacts): string[] {
  const blank = (k: string) => fillKlMail(k, f).trim() === ''
  const used = KL_MAIL_PLACEHOLDERS.map(([k]) => k).filter((k) => (t.subject + t.body).includes(k))
  return used.filter((k) => k !== '{sender name}' && blank(k))
}
