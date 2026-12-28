// Fedrex Terminals: "Send to CFS" on a job order (26 Dec 2026). Mails the job order with its attachments to the CFS.
//
// UNPLUGGED: it mails nothing until ALL of these edge-function secrets are set (never in code):
//   CFS_MAIL_SEND=on
//   CFS_MAIL_FROM="Fedrex Terminals <docs@your-domain>"
//   RESEND_API_KEY=<key>
// Resend is the sender used by the other mail functions; for Gmail or SMTP change only sendMail() below.
//
// Two locks. The secrets above, and the switch mail_sending in the Fedrex settings (cfs_config). While the switch is not "on",
// a mail goes ONLY to the test address of Settings, whatever the caller typed.
//
// verify_jwt stays on. Everything is read as the caller, so the tick "Send to CFS" and the company walls of the database decide.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { encodeBase64 } from 'https://deno.land/std@0.224.0/encoding/base64.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAIL = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>"]+$/
const MAX_FILES = 10
const MAX_BYTES = 20 * 1024 * 1024
const mails = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 30 && v.every((x) => typeof x === 'string' && MAIL.test(x)) ? (v as string[]) : null)

async function sendMail(to: string[], cc: string[], subject: string, text: string, attachments: { filename: string; content: string }[]): Promise<string | null> {
  // kr/025: a call without an answer says so; the mail may have gone, so nobody sends it twice without looking
  let r: Response
  try { r = await fetch('https://api.resend.com/emails', {
    signal: AbortSignal.timeout(20_000), // kr/025
    method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('CFS_MAIL_FROM'), to, ...(cc.length ? { cc } : {}), subject, text, attachments }),
  }) } catch { return 'The mail service did not answer. The mail may have gone out: check with the CFS before you send it again.' }
  return r.ok ? null : `The mail service refused it (${r.status}). Nothing was sent.`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let b: { job_order_id?: unknown; to?: unknown; cc?: unknown; subject?: unknown; body?: unknown; files?: unknown }
  try { b = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }
  const id = String(b.job_order_id ?? ''); const to = mails(b.to); const cc = mails(b.cc ?? [])
  const subject = String(b.subject ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 250); const text = String(b.body ?? '').slice(0, 50_000)
  const files = Array.isArray(b.files) && b.files.length <= MAX_FILES && b.files.every((f) => typeof f === 'string') ? (b.files as string[]) : null
  if (!UUID.test(id) || !to?.length || !cc || !subject || !files) return json({ error: 'Bad request.' }, 400)

  // the company the person is working in travels in x-sd-company, as on every other call of the app
  const company = req.headers.get('x-sd-company')
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth, ...(company ? { 'x-sd-company': company } : {}) } }, auth: { persistSession: false } })
  const { data: u, error: ue } = await db.auth.getUser()
  if (ue || !u.user) return json({ error: 'Sign in first.' }, 401)
  const [{ data: may }, { data: jo }] = await Promise.all([db.rpc('can', { p_key: 'cfs.jo.mail.use' }), db.from('cfs_job_orders').select('id, tenant_id, status, closed, cancelled_at').eq('id', id).maybeSingle()])
  if (may !== true) return json({ error: 'You have not been given Send to CFS.' }, 403)
  if (!jo) return json({ error: 'Job order not found.' }, 404)
  if (jo.status !== 'ready' || jo.cancelled_at || jo.closed) return json({ sent: false, error: 'Only a live job order that is Ready can be mailed.' })

  // only files of this job order; the list of the job order is the proof, not the typed path
  const { data: own } = await db.from('cfs_jo_files').select('file_name, storage_path').eq('job_order_id', id)
  const known = new Map((own ?? []).map((f) => [f.storage_path as string, f.file_name as string]))
  if (files.some((f) => !known.has(f) || !f.startsWith(`${jo.tenant_id}/${id}/`) || f.includes('..'))) return json({ sent: false, error: 'A file is not attached to this job order. Nothing was sent.' })

  const { data: cfg } = await db.from('cfs_config').select('key, value').eq('tenant_id', jo.tenant_id).in('key', ['mail_sending', 'test_mail_to'])
  const set = Object.fromEntries((cfg ?? []).map((x) => [x.key, String(x.value ?? '').trim()]))
  const live = set.mail_sending === 'on'
  if (!live && !MAIL.test(set.test_mail_to ?? '')) return json({ sent: false, error: 'Sending is switched off and there is no test address. Nothing was sent.' })
  if (Deno.env.get('CFS_MAIL_SEND') !== 'on' || !Deno.env.get('RESEND_API_KEY') || !Deno.env.get('CFS_MAIL_FROM')) return json({ sent: false, error: 'The mail account is not connected yet. Nothing was sent.' })

  const attachments: { filename: string; content: string }[] = []; let size = 0
  for (const f of files) {
    const { data, error } = await db.storage.from('cfs-files').download(f)
    if (error || !data) return json({ sent: false, error: `${known.get(f)} could not be read. Nothing was sent.` })
    size += data.size
    if (size > MAX_BYTES) return json({ sent: false, error: 'The attachments are over 20 MB together. Nothing was sent.' })
    attachments.push({ filename: known.get(f)!, content: encodeBase64(new Uint8Array(await data.arrayBuffer())) })
  }
  const err = live ? await sendMail(to, cc, subject, text, attachments) : await sendMail([set.test_mail_to], [], `[TEST] ${subject}`, text, attachments)
  return err ? json({ sent: false, error: err }) : json({ sent: true, test: !live })
})
