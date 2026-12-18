/**
 * 17 Dec (Siddharth): GST treatment and customer type on a party, with Zoho Books' own list and wording.
 * `value` is the code Zoho Books uses for the contact's gst_treatment, so the ERP and Zoho hold the same thing.
 * The first four codes are in Zoho's API documentation; the other six follow Zoho's naming and are to be checked on
 * a live contact (the Parties ledger shows Zoho's own value beside ours, so a difference is visible).
 * Kept free of the database and of React so a unit test can load it.
 */
export interface GstTreatment { value: string; label: string; desc: string; /** a GSTIN is expected */ gstin: 'required' | 'none' | 'optional' }

export const GST_TREATMENTS: GstTreatment[] = [
  { value: 'business_gst', label: 'Registered Business - Regular', desc: 'Business that is registered under GST', gstin: 'required' },
  { value: 'business_registered_composition', label: 'Registered Business - Composition', desc: 'Business that is registered under the Composition Scheme in GST', gstin: 'required' },
  { value: 'business_none', label: 'Unregistered Business', desc: 'Business that has not been registered under GST', gstin: 'none' },
  { value: 'consumer', label: 'Consumer', desc: 'A customer who is a regular consumer', gstin: 'none' },
  { value: 'overseas', label: 'Overseas', desc: 'Persons with whom you do import or export of supplies outside India', gstin: 'none' },
  { value: 'business_sez', label: 'Special Economic Zone', desc: 'Business (Unit) that is located in a Special Economic Zone (SEZ) of India or a SEZ Developer', gstin: 'required' },
  { value: 'deemed_export', label: 'Deemed Export', desc: 'Supply of goods to an Export Oriented Unit or against Advanced Authorization/Export Promotion Capital Goods.', gstin: 'required' },
  { value: 'tax_deductor', label: 'Tax Deductor', desc: 'Departments of the State/Central government, governmental agencies or local authorities', gstin: 'required' },
  { value: 'sez_developer', label: 'SEZ Developer', desc: 'A person/organisation who owns at least 26% of the equity in creating business units in a Special Economic Zone (SEZ)', gstin: 'required' },
  { value: 'input_service_distributor', label: 'Input Service Distributor', desc: 'Input Service Distributor (ISD) is an office that receives tax invoices for services used by the company in different states under the same PAN.', gstin: 'required' },
]

export const CUSTOMER_TYPES = ['Business', 'Individual'] as const
export type CustomerType = (typeof CUSTOMER_TYPES)[number]

export const gstTreatmentOf = (v: string | null | undefined) => GST_TREATMENTS.find((t) => t.value === v) ?? null
export const gstTreatmentLabel = (v: string | null | undefined) => gstTreatmentOf(v)?.label ?? (v ? v : '')

const isIndia = (country: string | null | undefined) => !String(country ?? '').trim() || /^(india|in|ind)$/i.test(String(country).trim())

/** The treatment a party most likely has, from what is already on it: abroad = Overseas; a GSTIN = Regular; else Unregistered, or Consumer for an individual. */
export function suggestGstTreatment(p: { country?: string | null; gstin?: string | null; customerType?: string | null }): string {
  if (!isIndia(p.country)) return 'overseas'
  if (String(p.gstin ?? '').trim()) return 'business_gst'
  return p.customerType === 'Individual' ? 'consumer' : 'business_none'
}

/** A plain warning when the treatment and the GSTIN do not fit together, or null. */
export function gstTreatmentProblem(treatment: string | null | undefined, gstin: string | null | undefined, country?: string | null): string | null {
  const t = gstTreatmentOf(treatment)
  if (!t) return null
  const has = !!String(gstin ?? '').trim()
  if (t.gstin === 'required' && !has) return `${t.label} needs a GSTIN on the party.`
  if (t.value === 'overseas' && isIndia(country) && String(country ?? '').trim()) return 'Overseas is for a party outside India, but the country is India.'
  if ((t.value === 'consumer' || t.value === 'business_none') && has) return `${t.label} usually has no GSTIN, but this party has one. Registered Business - Regular may fit better.`
  return null
}

/** TDS sections a vendor's bills usually fall under (for the vendor's ledger and for Zoho). */
export const TDS_SECTIONS: { value: string; label: string }[] = [
  { value: '194C', label: '194C · Contractors (transport, handling) 1% / 2%' },
  { value: '194J', label: '194J · Professional or technical fees 2% / 10%' },
  { value: '194H', label: '194H · Commission or brokerage 2%' },
  { value: '194I', label: '194I · Rent 2% / 10%' },
  { value: '194Q', label: '194Q · Purchase of goods 0.1%' },
  { value: '195', label: '195 · Payment to a non-resident' },
  { value: 'none', label: 'No TDS' },
]
