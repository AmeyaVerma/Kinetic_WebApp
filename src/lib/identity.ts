import { supabase } from './supabaseClient'

/**
 * R1 (8 Dec 2026): the invoice identity (address, LUT, terms, bank, account number, IFSC) is not readable by table access any more.
 * - Printing reads it through print_identity(): the server hands the values only to people who hold the "print_identity" item (Admin, Finance by default).
 *   17 Dec (SQL 1278): anyone with the Invoices view tick gets them too, so their invoice PDFs carry the bank box and the terms.
 *   Everyone else gets empty values, so their documents print without those lines.
 * - The Settings page (Admin) reads and saves it through admin_invoice_identity() / a direct update.
 * Until migration 0267 is applied the functions do not exist; the fallback reads the columns the old way, so nothing breaks in between.
 */
export interface Identity {
  invoice_address: string | null
  lut_number: string | null
  invoice_terms: string[] | null
  bank_name: string | null
  bank_account: string | null
  bank_ifsc: string | null
}
const EMPTY: Identity = { invoice_address: null, lut_number: null, invoice_terms: null, bank_name: null, bank_account: null, bank_ifsc: null }
const missingFn = (m: string) => /could not find the function|does not exist|schema cache/i.test(m)

async function read(fn: 'print_identity' | 'admin_invoice_identity'): Promise<Identity> {
  const { data, error } = await supabase.rpc(fn)
  if (!error) return ((Array.isArray(data) ? data[0] : data) as Identity | null) ?? EMPTY
  if (missingFn(error.message)) {
    const { data: old } = await supabase.from('company_settings').select('invoice_address, lut_number, invoice_terms, bank_name, bank_account, bank_ifsc').limit(1).maybeSingle()
    return (old as Identity | null) ?? EMPTY
  }
  return EMPTY
}
/** For printing: empty values when this person may not have them. */
export const loadPrintIdentity = () => read('print_identity')
/** For the Settings page: Admin only (the server refuses anyone else). */
export const loadAdminIdentity = () => read('admin_invoice_identity')

/** Every company_settings column that is still readable by table access (all except the six above). Use this instead of select('*'). */
export const COMPANY_PUBLIC_COLS =
  'id, tenant_id, legal_name, principal_name, tagline, corporate_address, gst_address, tel, email, website, mto_registration, place_of_issue, logo_path, stamp_path, stamp_grey_path, signature_path, signature_grey_path, surrender_stamp_path, surrender_stamp_grey_path, bl_backside_path, asset_placement, created_at, updated_at, logo_grey_path, gstin, pan, cin, tan, state, state_code, invoice_series, bl_series, booking_series, portal_terms, discount_approval_pct, brand_mark_path, registered_office, docs_email, doc_logo_path, require_employee_kyc, maintenance_on, maintenance_message, maintenance_ends_at, ff_booking_series, proforma_series, credit_note_series, debit_note_series'
