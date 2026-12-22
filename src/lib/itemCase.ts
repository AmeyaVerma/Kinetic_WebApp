/**
 * Item names on invoices in proper case, not block letters (Siddharth, 22 Dec 2026: "whatever items we put in the invoice, it should be
 * properly alphabeted, not block letters"). "ENERGY SURCHARGE" prints as "Energy Surcharge"; "ISPS CHARGES" as "ISPS Charges".
 * Only a name typed wholly in capitals is changed: a name with any small letter is printed as it was typed. Words with a digit (20GP, 40HC,
 * HSN codes) and the trade abbreviations below stay in capitals. Display only: the saved invoice is not changed.
 */
const KEEP = new Set(
  ('ACD ADC AMC AMS AWB B2B BL BNSF CC CFS CO2 CRO CTR CY DDP DG DO DPD EAL EDI EGM ENS ETA ETD EXW FAP FCL FOB FC GP GST GSTIN GTA HB HBL HC HMF ' +
   'HP HSN HSS ICD ID IGM IGST IMCO IMO INR IOR ISF ISPS ITR LCL LC LDD LOLO LUT MBL MPF MSC MTD MUC NOC NVOCC ODC OGS OOG OT OWS PAN POA POD POL ' +
   'PTI RFID ROC SAC SCMT SEZ SGST CGST SMTP SOB SSL SSR TDS TEU THC TRML UV VAT VDS VGM VTS WRSC USD EUR GBP AED SGD CNY JPY UK USA UAE')
    .split(' '),
)
const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'of', 'on', 'or', 'per', 'the', 'to', 'via', 'with'])

export function itemCase(name: string): string {
  if (!name || /[a-z]/.test(name) || !/[A-Z]/.test(name)) return name
  let first = true
  return name.replace(/[A-Za-z0-9]+/g, (w) => {
    const isFirst = first
    first = false
    if (/\d/.test(w) || KEEP.has(w)) return w
    const low = w.toLowerCase()
    if (!isFirst && SMALL.has(low)) return low
    return low.charAt(0).toUpperCase() + low.slice(1)
  })
}
