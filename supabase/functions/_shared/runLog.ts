// kr/026: one row in job_log for each run of a server function: which, which company, how long, ok or the error. Admins read it under Settings, System health.
// A failure to write the row never changes the answer. Nothing a person typed is kept, only the action's name and the error text.
import { createClient } from 'npm:@supabase/supabase-js@2'

/** Wraps a function's handler. A refusal of what a person asked (4xx) is no failure and is not written; a refused call of a timed job is (it means the key is wrong). */
export function logged(name: string, run: (req: Request) => Promise<Response> | Response) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== 'POST') return run(req)
    const start = Date.now()
    const timed = !!(req.headers.get('x-sync-key') || req.headers.get('x-push-key') || req.headers.get('x-cron-key'))
    const asked = req.clone().json().catch(() => null) as Promise<{ action?: unknown; tenant_id?: unknown } | null>
    let res: Response | null = null
    let thrown: unknown
    try { res = await run(req) } catch (e) { thrown = e }
    const bad = !res || res.status >= 500 || (timed && res.status >= 400)
    if (bad || (res && res.status < 400)) {
      try {
        const body = await asked
        let error: string | null = null
        if (bad) {
          const b = res ? await res.clone().json().catch(() => null) as { error?: unknown; message?: unknown } | null : null
          error = String(res ? b?.error ?? b?.message ?? `Answered ${res.status}` : thrown instanceof Error ? thrown.message : 'It stopped.').slice(0, 400)
        }
        const action = typeof body?.action === 'string' && /^[a-z_]{2,60}$/.test(body.action) ? body.action : null
        const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
        let tenant = typeof body?.tenant_id === 'string' && /^[0-9a-f-]{36}$/i.test(body.tenant_id) ? body.tenant_id : null
        const company = req.headers.get('x-sd-company') ?? ''
        if (!tenant && /^[a-z]{2,12}$/.test(company)) tenant = ((await db.from('tenants').select('id').eq('portal_code', company).maybeSingle()).data as { id: string } | null)?.id ?? null
        // which company it was is not known: every company's Admin sees the row, so the words are left out
        if (bad && !timed && !tenant) error = `It failed (${res?.status ?? 'stopped'}).`
        await db.from('job_log').insert({ name, action, tenant_id: tenant, started_at: new Date(start).toISOString(), ms: Date.now() - start, ok: !bad, error }).abortSignal(AbortSignal.timeout(5000))
      } catch { /* the log is not worth an error */ }
    }
    if (!res) throw thrown
    return res
  }
}
