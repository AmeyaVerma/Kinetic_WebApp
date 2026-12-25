/** The reason a request was refused or failed, as the person saw it, for the error log (F197). Pure; tested in tests/health/run.mjs. */
export function reasonText(body: string): string | null {
  const raw = body.trim()
  if (!raw) return null
  try {
    const j = JSON.parse(raw) as { message?: unknown; error?: unknown; msg?: unknown; details?: unknown; hint?: unknown; code?: unknown } | null
    const say = [j?.message, j?.error, j?.msg].find((x) => typeof x === 'string' && x.trim()) as string | undefined
    if (!say) return null
    const more = [j?.details, j?.hint].filter((x): x is string => typeof x === 'string' && !!x.trim())
    // our own rules (P0001, 23514...) read as written; any other code helps whoever repairs it
    const code = typeof j?.code === 'string' && !/^(P0001|42501|23514|23001)$/.test(j.code) ? ` (${j.code})` : ''
    return `${[say.trim(), ...more].join(' · ')}${code}`.slice(0, 1000)
  } catch {
    // a page from the server in between, not our own answer
    return raw.startsWith('<') ? 'The server answered with an error page.' : raw.slice(0, 300)
  }
}
export async function reasonOf(res: Response): Promise<string | null> {
  try { return reasonText(await res.text()) } catch { return null }
}
/** What was tried, without any value: "POST rpc/tick_ff_step", "PATCH ff_shipments". */
export function refusedKey(url: string, method: string): string {
  let path = url
  try { path = new URL(url).pathname } catch { /* keep */ }
  return `${method.toUpperCase()} ${path.replace(/^\/rest\/v1\//, '').replace(/^\/storage\/v1\/object\/([^/]+).*$/, 'file $1')}`.slice(0, 200)
}
