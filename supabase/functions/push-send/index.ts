// Phone notifications (Web Push) for RKS. Brief: docs/briefs/MOBILE_AND_PUSH.md, Part 2. Migration 0209.
// The database job `push-run` (every 2 minutes) finds NEW alerts / mentions / tasks for each subscribed person and writes them to
// public.push_queue (status Queued; one row per person and alert, so nothing is sent twice). It then calls this function, which sends
// every Queued row to that person's devices and marks it Sent / Failed / Skipped.
// verify_jwt is OFF: the function authenticates the call itself with the cron key kept in public.push_config (only the server can read it).
// Secrets (Supabase function secrets, never in the repo): VAPID_PRIVATE_KEY (required), VAPID_PUBLIC_KEY (optional, defaults to the public key
// the app uses), VAPID_SUBJECT (optional contact for the push services). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
// The text sent is short and plain and carries no money, customer names or other private detail; the details open inside the app.
// A subscription the push service says is gone (404 / 410) is deleted. Every send is logged in notification_outbox (channel push).
import { createClient } from 'npm:@supabase/supabase-js@2'
import webpush from 'npm:web-push@3.6.7'
import { logged } from '../_shared/runLog.ts'

const PUBLIC_KEY = 'BL_qArs_8kT1T00kvexXEzGYvUy9q-c3NQtRnMHwrrHRGADGC633VDAI1wjo10itQlxRhtFFGPKhVnML8dDVO0U'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface QRow { id: string; tenant_id: string; user_id: string; ref_key: string; kind: string; title: string; body: string | null; url: string; attempts: number }
interface Sub { id: string; user_id: string; endpoint: string; p256dh: string; auth: string }

/** Compares two keys in constant time, so a wrong key cannot be narrowed down by timing. */
function same(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

Deno.serve(logged('push-send', async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: k } = await db.from('push_config').select('value').eq('key', 'cron_key').maybeSingle()
  const given = req.headers.get('x-push-key') ?? ''
  if (!same(given, k?.value ?? '')) return json({ error: 'Not allowed' }, 401)

  const priv = Deno.env.get('VAPID_PRIVATE_KEY')
  if (!priv) return json({ error: 'VAPID_PRIVATE_KEY is not set' }, 500)
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:pricing@rks-global.com', Deno.env.get('VAPID_PUBLIC_KEY') ?? PUBLIC_KEY, priv)

  const { data: rows, error } = await db.from('push_queue').select('id, tenant_id, user_id, ref_key, kind, title, body, url, attempts').eq('status', 'Queued').lt('attempts', 3).order('created_at').limit(200)
  if (error) return json({ error: error.message }, 500)
  const queue = (rows as QRow[]) ?? []
  if (queue.length === 0) return json({ sent: 0 })

  const users = Array.from(new Set(queue.map((r) => r.user_id)))
  const { data: subRows } = await db.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth').in('user_id', users)
  const subs = new Map<string, Sub[]>()
  for (const s of (subRows as Sub[]) ?? []) subs.set(s.user_id, [...(subs.get(s.user_id) ?? []), s])

  let sent = 0; let failed = 0; let skipped = 0
  for (const r of queue) {
    const mine = subs.get(r.user_id) ?? []
    if (mine.length === 0) { await db.from('push_queue').update({ status: 'Skipped', last_error: 'No device' }).eq('id', r.id); skipped++; continue }
    const payload = JSON.stringify({ title: r.title, body: r.body ?? '', url: r.url, tag: r.ref_key })
    let ok = 0; let lastErr = ''
    for (const s of mine) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: 'high', timeout: 10_000 })
        ok++
        await db.from('push_subscriptions').update({ last_used_at: new Date().toISOString() }).eq('id', s.id)
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode
        lastErr = `${code ?? ''} ${(e as Error).message ?? ''}`.trim().slice(0, 200)
        if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id) // the browser says this device is gone
      }
    }
    if (ok > 0) {
      await db.from('push_queue').update({ status: 'Sent', sent_at: new Date().toISOString(), attempts: r.attempts + 1, last_error: null }).eq('id', r.id)
      await db.from('notification_outbox').insert({ tenant_id: r.tenant_id, event_type: `push.${r.kind}`, channel: 'push', recipient_user: r.user_id, subject: r.title, body: r.body ?? '', entity_type: 'push_queue', entity_id: r.id, status: 'Sent', attempts: 1, provider: 'webpush', sent_at: new Date().toISOString() })
      sent++
    } else {
      const attempts = r.attempts + 1
      await db.from('push_queue').update({ status: attempts >= 3 ? 'Failed' : 'Queued', attempts, last_error: lastErr || 'Not sent' }).eq('id', r.id)
      if (attempts >= 3) await db.from('notification_outbox').insert({ tenant_id: r.tenant_id, event_type: `push.${r.kind}`, channel: 'push', recipient_user: r.user_id, subject: r.title, body: r.body ?? '', entity_type: 'push_queue', entity_id: r.id, status: 'Failed', attempts, last_error: lastErr, provider: 'webpush' })
      failed++
    }
  }
  return json({ sent, failed, skipped })
}))
