// Staff add a customer portal login from the party page (features 19 Dec 2026, section 4; SQL 1620).
// No mail is sent from here: the login is made with createUser (which sends nothing) and the invite mail is queued in
// notification_outbox by portal_staff_login_finish, to go out once ERP mail is switched on. The customer sets a password
// with "Forgot password" on the company's portal address.
//
//   1. portal_staff_login_precheck runs AS THE CALLER: the Admin (or portal tick) rule, the party, the email and role checks
//      are the database's;
//   2. createUser (service role) when the email has no sign-in yet, marked sd_portal_login so it does not count toward the
//      staff account cap;
//   3. portal_staff_login_finish (service role only): live customer profile, portal account, queued invite, audit row.
// verify_jwt stays on: the caller must be signed in.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

/** Copies the company subdomain's x-sd-company header (docs/PORTAL_PLAN.md, 1200) onto the caller's own client. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let body: { party_id?: string; name?: string; email?: string; role?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }
  const party = String(body.party_id ?? ''), name = String(body.name ?? '').trim(), email = String(body.email ?? '').trim().toLowerCase(), role = String(body.role ?? '')
  if (!/^[0-9a-f-]{36}$/i.test(party)) return json({ error: 'Open a party first.' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) }, auth: { persistSession: false } })
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  const pre = await asCaller.rpc('portal_staff_login_precheck', { p_party: party, p_email: email, p_name: name, p_role: role })
  if (pre.error) return json({ error: pre.error.message }, 400)
  const { tenant_id, actor, existing_user, user_id, portal_url } = pre.data as { tenant_id: string; actor: string; existing_user: boolean; user_id: string | null; portal_url: string | null }

  let uid = user_id
  let made = false
  if (!existing_user) {
    const cu = await svc.auth.admin.createUser({ email, email_confirm: true, user_metadata: { name }, app_metadata: { sd_portal_login: 'true' } })
    if (cu.error || !cu.data.user) return json({ error: cu.error?.message ?? 'The login could not be made.' }, 502)
    uid = cu.data.user.id
    made = true
  }
  const fin = await svc.rpc('portal_staff_login_finish', { p_actor: actor, p_tenant: tenant_id, p_user: uid, p_party: party, p_name: name, p_email: email, p_role: role, p_new_user: made })
  if (fin.error) {
    if (made && uid) await svc.auth.admin.deleteUser(uid) // nothing half-made is left behind
    return json({ error: fin.error.message }, 400)
  }
  const where = portal_url ? portal_url.replace(/^https?:\/\//, '') : 'the portal address'
  return json({ ok: true, account_id: fin.data, new_login: made,
    message: `${name} can now sign in at ${where}. The invite mail is queued and goes out once ERP mail is on; until then they can use Forgot password there to set a password.` })
})
