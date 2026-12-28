// Sign-in code by email. NOT DEPLOYED. The sender is UNPLUGGED: it mails nothing until the mail is connected (see the secrets below).
//   action "status": { enabled, sender }   enabled = security_settings.login_email_otp; sender = a mail sender is connected
//   action "send":   makes a code for the signed-in person and mails it. With no sender connected it sends NOTHING, logs "skipped_no_sender", and returns { sender: false }
//                    so the app skips the code step (nobody is locked out before the mail works).
// To connect the mail later, set these edge-function secrets (never in code): LOGIN_OTP_SEND=on, RESEND_API_KEY=<key>, LOGIN_OTP_FROM="ShippingDesk <login@your-domain>".
// Resend is the placeholder sender; to use SMTP or the Zoho mailbox instead, change only sendMail() below.
// verify_jwt stays on: the caller must be signed in. The plain code is never returned to the browser.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

/** Plan 18 Dec S4: copies the company address's x-sd-company header (SQL 1200) onto the caller's own client, so on
    rks.shippingdesk.in the caller's reads and auth_tenant_id() are RKS's, whatever company another tab has saved. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const senderConnected = () => Deno.env.get('LOGIN_OTP_SEND') === 'on' && !!Deno.env.get('RESEND_API_KEY') && !!Deno.env.get('LOGIN_OTP_FROM')

async function sendMail(to: string, code: string): Promise<string | null> {
  const r = await fetch('https://api.resend.com/emails', {
    signal: AbortSignal.timeout(20_000), // kr/025
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('LOGIN_OTP_FROM'), to: [to], subject: `Your sign-in code is ${code}`,
      text: `Your ShippingDesk sign-in code is ${code}.\n\nIt works once and expires in 10 minutes. If you did not just sign in, ignore this email and tell your Admin.`,
    }),
  })
  return r.ok ? null : `The mail service refused it (${r.status}).`
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let body: { action?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) }, auth: { persistSession: false } })
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const { data: u, error: ue } = await asCaller.auth.getUser()
  if (ue || !u.user?.email) return json({ error: 'Sign in first.' }, 401)

  const { data: needed, error: ne } = await asCaller.rpc('login_otp_needed')
  // not known is never taken as "no code needed"
  if (ne || !needed) return json({ error: 'Sign-in could not be checked. Try again.' }, 503)
  const sender = senderConnected()
  if (body.action === 'status') return json({ enabled: !!needed && needed !== 'none', needed, sender })
  if (body.action !== 'send') return json({ error: 'Unknown action.' }, 400)
  if (needed !== 'email') return json({ sender, needed, sent: false })

  if (!sender) {
    await svc.rpc('login_otp_log', { p_user: u.user.id, p_event: 'skipped_no_sender', p_detail: 'Email code asked for but no mail sender is connected; the step was skipped.' })
    return json({ sender: false, needed, sent: false })
  }
  const made = await svc.rpc('login_otp_issue', { p_user: u.user.id })
  if (made.error) return json({ error: made.error.message }, 429)
  const failed = await sendMail(u.user.email, made.data as string)
  if (failed) { await svc.rpc('login_otp_log', { p_user: u.user.id, p_event: 'mail_failed', p_detail: failed }); return json({ error: 'The code could not be mailed. Try again, or ask an Admin.' }, 502) }
  await svc.rpc('login_otp_log', { p_user: u.user.id, p_event: 'mailed' })
  const [name, host] = u.user.email.split('@')
  return json({ sender: true, needed, sent: true, to: `${name.slice(0, 2)}***@${host}` })
})
