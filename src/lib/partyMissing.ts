/**
 * 17 Dec (Siddharth): "remove need for IEC and GSTIN when creating a booking, make the GSTIN only needed before creating an invoice.
 * You can send warnings about pending IEC and GSTIN and other details in parties and show who's details are missing".
 *
 * Which details a party is missing, in one place, for the Parties list (chips, column, Excel), the party's own page and the
 * warning under the customer on a new booking. Nothing here blocks anything: only the invoice check in the database
 * (SQL 1275, party_gstin_gap) refuses, and its GSTIN rule is the same as `gstin` below.
 * Kept free of the database and of React so a unit test can load it.
 */
export type MissingKey = 'gstin' | 'iec' | 'address' | 'state' | 'email'

export interface MissingDetail { key: MissingKey; label: string; why: string }

export const MISSING_KEYS: { key: MissingKey; label: string }[] = [
  { key: 'gstin', label: 'GSTIN' },
  { key: 'iec', label: 'IEC' },
  { key: 'address', label: 'Address' },
  { key: 'state', label: 'State' },
  { key: 'email', label: 'Email' },
]

export interface MissingInput {
  gstin?: string | null
  iec?: string | null
  country?: string | null
  state?: string | null
  address?: string | null
  email?: string | null
  /** parties.roles: Customer, Shipper, Consignee, Notify ... */
  tags?: string[] | null
  customerType?: string | null
  gstTreatment?: string | null
  /** parties.gst_none_confirmed_at (SQL 1275): someone confirmed the party has no GSTIN */
  gstNoneConfirmedAt?: string | null
  partyType?: string | null
}

const blank = (v: string | null | undefined) => !String(v ?? '').trim()
const isIndia = (c: string | null | undefined) => blank(c) || /^(india|in|ind|bharat)$/i.test(String(c).trim())

/** Overseas for GST: the GST treatment says so, or (no treatment yet) the country is outside India. */
export const isOverseasParty = (p: MissingInput) => p.gstTreatment === 'overseas' || (!p.gstTreatment && !isIndia(p.country))

/** The same rule as the database's invoice check: an Indian party needs a GSTIN unless someone confirmed it has none. */
export function needsGstinForInvoice(p: MissingInput): boolean {
  if (!blank(p.gstin) || isOverseasParty(p)) return false
  if ((p.gstTreatment === 'business_none' || p.gstTreatment === 'consumer') && p.gstNoneConfirmedAt) return false
  return true
}

const IEC_ROLES = ['Customer', 'Shipper', 'Consignee']

export function missingDetails(p: MissingInput): MissingDetail[] {
  if (p.partyType === 'Control') return []
  const out: MissingDetail[] = []
  const overseas = isOverseasParty(p)
  if (needsGstinForInvoice(p)) out.push({ key: 'gstin', label: 'GSTIN', why: 'Needed before an invoice can be made' })
  const tags = p.tags ?? []
  const iecRole = !tags.length || tags.some((t) => IEC_ROLES.includes(t))
  if (!overseas && blank(p.iec) && iecRole && p.customerType !== 'Individual' && p.gstTreatment !== 'consumer') {
    out.push({ key: 'iec', label: 'IEC', why: 'Needed for customs filing on imports and exports' })
  }
  if (blank(p.address)) out.push({ key: 'address', label: 'Address', why: 'Prints on invoices and shipping documents' })
  if (!overseas && blank(p.gstin) && blank(p.state)) out.push({ key: 'state', label: 'State', why: 'With no GSTIN, the state sets the GST type on an invoice' })
  if (blank(p.email)) out.push({ key: 'email', label: 'Email', why: 'Needed to send notices and invoices' })
  return out
}

/** "GSTIN, IEC and Email" */
export function missingText(list: MissingDetail[]): string {
  const l = list.map((m) => m.label)
  return l.length <= 1 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`
}
