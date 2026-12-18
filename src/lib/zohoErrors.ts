/**
 * Zoho data: plain-words errors for the Zoho screens, so a missing database part or an undeployed function is named
 * instead of the screen going blank or saying "not connected".
 */

/** True when the database has no such function or table yet (its SQL file has not been applied). */
export function isMissingInDb(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string }
  return e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42883' || e.code === '42P01'
    || /could not find the function|could not find the table|does not exist/i.test(String(e.message ?? ''))
}

/** True when the database refused the read for this person (not allowed), as opposed to a missing part. */
export function isNotAllowed(error: unknown): boolean {
  const e = (error ?? {}) as { code?: string; message?: string }
  return e.code === '42501' || /not allowed|permission denied|insufficient/i.test(String(e.message ?? ''))
}

/** The text of an error from the zoho-invoice function: the function's own message when it sent one, otherwise a plain reason. */
export async function zohoFunctionError(error: unknown): Promise<string> {
  const e = error as { name?: string; message?: string; context?: Response }
  let body: string | undefined
  let status: number | undefined
  try {
    status = e.context?.status
    const b = await e.context?.clone().json()
    if (b?.error) body = String(b.error)
  } catch { /* no JSON body */ }
  if (body) return body
  if (e.name === 'FunctionsFetchError' || status === 404) return 'The Zoho function is not reachable (it may not be deployed yet). Nothing was done.'
  return e.message ?? 'The Zoho function failed.'
}
