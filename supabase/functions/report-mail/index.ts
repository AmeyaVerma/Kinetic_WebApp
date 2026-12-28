// "Report a problem" by email (Ameya, 18 Dec): every new report is mailed to the owner, with a second person in cc.
// The report itself is saved by the app first (problem_reports, SQL 1102); this function only mails it.
//
// UNPLUGGED: it mails nothing until ALL of these edge-function secrets are set (never in code):
//   REPORT_MAIL_SEND=on
//   REPORT_MAIL_TO=<address>            (comma-separated for several)
//   REPORT_MAIL_CC=<address>            (optional, comma-separated)
//   REPORT_MAIL_FROM="ShippingDesk <reports@your-domain>"
//   RESEND_API_KEY=<key>
// Resend is the placeholder sender, as in login-otp; to use Gmail/SMTP instead, change only sendMail() below.
//
// verify_jwt stays on. The caller must be the person who filed the report, and only within 10 minutes of filing it,
// so nobody can use this to mail old reports again or to mail reports of other people.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import { logged } from '../_shared/runLog.ts'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const list = (v: string | undefined) => (v ?? '').split(',').map((x) => x.trim()).filter(Boolean)
const senderConnected = () => Deno.env.get('REPORT_MAIL_SEND') === 'on' && !!Deno.env.get('RESEND_API_KEY') && !!Deno.env.get('REPORT_MAIL_FROM') && list(Deno.env.get('REPORT_MAIL_TO')).length > 0
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

async function sendMail(to: string[], cc: string[], subject: string, text: string, html: string): Promise<string | null> {
  const r = await fetch('https://api.resend.com/emails', {
    signal: AbortSignal.timeout(20_000), // kr/025
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('REPORT_MAIL_FROM'), to, ...(cc.length ? { cc } : {}), subject, text, html }),
  })
  return r.ok ? null : `The mail service refused it (${r.status}).`
}

Deno.serve(logged('report-mail', async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let body: { report_id?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }
  const id = String(body.report_id ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'Bad request.' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
  const { data: u, error: ue } = await asCaller.auth.getUser()
  if (ue || !u.user) return json({ error: 'Sign in first.' }, 401)

  // Read with the service key (staff cannot read reports back), then check it is the caller's own, fresh report.
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: rep } = await svc.from('problem_reports').select('id, tenant_id, user_id, page, note, screenshot_path, browser, created_at').eq('id', id).maybeSingle()
  if (!rep || rep.user_id !== u.user.id) return json({ error: 'Not found.' }, 404)
  if (Date.now() - Date.parse(rep.created_at) > 10 * 60 * 1000) return json({ error: 'Too late to mail this report.' }, 409)

  if (!senderConnected()) return json({ sent: false, sender: false })

  const [{ data: who }, { data: co }] = await Promise.all([
    svc.from('profiles').select('name, email').eq('id', rep.user_id).maybeSingle(),
    svc.from('tenants').select('name, portal_code').eq('id', rep.tenant_id).maybeSingle(),
  ])
  // A private screenshot: a link that works for 7 days.
  let shot = ''
  // only a screenshot in the reporter's own folder is linked
  if (rep.screenshot_path?.startsWith(`${rep.tenant_id}/${rep.user_id}/`) && !rep.screenshot_path.includes('..')) {
    const { data: s } = await svc.storage.from('problem-reports').createSignedUrl(rep.screenshot_path, 7 * 24 * 3600)
    shot = s?.signedUrl ?? ''
  }
  const company = co?.name ?? 'Unknown company'
  const host = co?.portal_code ? `https://${co.portal_code}.shippingdesk.in` : 'https://www.shippingdesk.in'
  const when = new Date(rep.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })
  const person = `${who?.name ?? 'Someone'}${who?.email ? ` (${who.email})` : ''}`
  const note = String(rep.note ?? '').trim() || '(no note, screenshot only)'
  const subject = `Problem report · ${company} · ${String(rep.page).slice(0, 60)}`
  const lines: [string, string][] = [['Company', company], ['From', person], ['Page', `${host}${rep.page}`], ['When', when], ['Browser', String(rep.browser ?? '')]]
  const text = `${note}\n\n${lines.map(([k, v]) => `${k}: ${v}`).join('\n')}${shot ? `\nScreenshot (link works 7 days): ${shot}` : ''}\n\nAll reports: ${host}/settings (Problem reports tab, Admins only).`
  const html = `<p style="white-space:pre-wrap;font-size:15px">${esc(note)}</p><table style="font-size:13px;border-collapse:collapse">${lines.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#666">${k}</td><td>${esc(v)}</td></tr>`).join('')}</table>${shot ? `<p><a href="${esc(shot)}">Open the screenshot</a> (link works 7 days)</p>` : ''}<p style="color:#666;font-size:12px">All reports: Settings &gt; Problem reports in ${esc(company)} (Admins only).</p>`

  const err = await sendMail(list(Deno.env.get('REPORT_MAIL_TO')), list(Deno.env.get('REPORT_MAIL_CC')), subject, text, html)
  return err ? json({ sent: false, error: err }, 502) : json({ sent: true })
}))
