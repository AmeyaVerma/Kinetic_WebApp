import { supabase } from './supabaseClient'
import { assertActiveCompany } from '../store/useAuthStore'

/**
 * The one way to the sign-document function. It signs for the company that is open, and a call to a function does not carry the company of
 * this tab, so the saved one is put back to it first: another tab or device may have moved it, and then a BL of the company on screen was
 * refused as "not in the company you have open", and a new PIN was noted at the other company.
 */
export async function callSignDocument(body: Record<string, unknown>) {
  await assertActiveCompany()
  return supabase.functions.invoke('sign-document', { body })
}
