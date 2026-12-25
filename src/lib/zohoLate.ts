/** F199: the words of the red Zoho note. Pure; tested in tests/health/run.mjs. */
export interface ZohoLateState { last_ok: string | null; reason: string | null }
export function zohoLateText(z: ZohoLateState, now: number): string {
  const t = z.last_ok ? Date.parse(z.last_ok) : NaN
  if (!Number.isFinite(t)) return 'Nothing has been read from Zoho yet.'
  const h = Math.floor((now - t) / 3_600_000)
  return `Nothing has been read from Zoho for ${h < 48 ? `${h} hours` : `${Math.floor(h / 24)} days`}. Payments and invoice status from Zoho may be out of date.`
}
