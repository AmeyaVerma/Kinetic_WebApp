import { companyKindFrom } from './company'
import { COMPANY_HEADER, tabCompanyKind } from './portalHost'
import { supabase } from './supabaseClient'
import { useAuthStore } from '../store/useAuthStore'

/**
 * The one way to the sign-document function. The call names the company on screen itself (x-sd-company, which the function and
 * auth_tenant_id take on every address), because the saved one is one for each login and another window may have moved it. The saved
 * one is not written: that other window goes by it, and would save into the wrong company.
 */
export async function callSignDocument(body: Record<string, unknown>) {
  const { companies, activeCompanyId } = useAuthStore.getState()
  const open = companies.find((c) => c.id === activeCompanyId)
  const kind = open ? companyKindFrom(open) : tabCompanyKind()
  return supabase.functions.invoke('sign-document', { body, ...(kind ? { headers: { [COMPANY_HEADER]: kind } } : {}) })
}

/** Our signature and stamp on a freight certificate that was just issued (SQL 4065). null: they are on it; else why not, in plain words. */
export async function signCertificate(path: string): Promise<string | null> {
  const { data, error } = await callSignDocument({ action: 'sign_certificate', path })
  if (!error) return (data as { state?: string } | null)?.state === 'on' ? null : 'The server did not answer.'
  const res = (error as { context?: unknown }).context
  const said = res instanceof Response ? ((await res.json().catch(() => null)) as { error?: string } | null)?.error : null
  return !said ? 'The server could not be reached.' : /restricted to administrators|Unknown action/.test(said) ? 'The server cannot do this yet.' : said
}
