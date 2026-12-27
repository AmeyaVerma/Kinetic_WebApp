// kr/026: mails the owner when a timed job or server function fails or stands still, and once more when it works again. Called by the database job system-health.
// It reads what is new to tell from the database (_health_to_mail) and marks it told only after the mail service took the mail.
//
// UNPLUGGED: it mails nothing until ALL of these secrets are set (never in code):
//   HEALTH_MAIL_TO=<address>[,<address>]
//   REPORT_MAIL_FROM="ShippingDesk <...>"   (the same sender as the problem reports)
//   RESEND_API_KEY=<key>
// verify_jwt is OFF: the call is checked by the cron key in public.push_config, as push-send does.
import { createClient } from 'npm:@supabase/supabase-js@2'

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
interface Row { name: string; label: string; state: string; since: string | null; last_ok: string | null; last_error: string | null }

function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}
const ist = (s: string | null) => (s ? new Date(s).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'never')

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: k } = await db.from('push_config').select('value').eq('key', 'cron_key').maybeSingle()
  if (!same(req.headers.get('x-push-key') ?? '', k?.value ?? '')) return json({ error: 'Not allowed' }, 401)
  const { data, error } = await db.rpc('_health_to_mail')
  if (error) return json({ error: error.message }, 500)
  const rows = (data as Row[]) ?? []
  if (!rows.length) return json({ sent: 0 })
  const done = (note: string | null) => db.rpc('system_health_mailed', { p_names: rows.map((r) => r.name), p_note: note })

  const to = list(Deno.env.get('HEALTH_MAIL_TO')); const from = Deno.env.get('REPORT_MAIL_FROM'); const key = Deno.env.get('RESEND_API_KEY')
  if (!to.length || !from || !key) { await done('No mail sender is connected.'); return json({ sent: 0, sender: false }) }
  const bad = rows.filter((r) => r.state === 'failing' || r.state === 'stale'); const good = rows.filter((r) => !bad.includes(r))
  const lines = [
    ...bad.map((r) => `${r.label}: ${r.state === 'failing' ? 'failing' : 'standing still'} since ${ist(r.since)}. Last good run: ${ist(r.last_ok)}.${r.last_error ? `\n  ${r.last_error}` : ''}`),
    ...good.map((r) => `${r.label}: works again.`),
  ]
  const subject = bad.length ? `ShippingDesk: ${bad.length === 1 ? `${bad[0].label} needs a look` : `${bad.length} jobs need a look`}` : `ShippingDesk: ${good.length === 1 ? `${good[0].label} works again` : 'all works again'}`
  let note: string | null
  try {
    const r = await fetch('https://api.resend.com/emails', {
      signal: AbortSignal.timeout(20_000), method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text: `${lines.join('\n\n')}\n\nSettings, System health: https://www.shippingdesk.in/settings?tab=health` }),
    })
    note = r.ok ? null : `The mail service refused it (${r.status}).`
  } catch { note = 'The mail service did not answer.' }
  await done(note)
  return note ? json({ error: note }, 502) : json({ sent: rows.length })
})
