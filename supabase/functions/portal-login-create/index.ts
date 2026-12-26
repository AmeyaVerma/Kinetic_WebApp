// Staff add a customer portal login from the party page (features 19 Dec 2026, section 4; SQL 1620), or an agent login from the
// agent's record (agent_id instead of party_id; SQL 3840), and give a new password (SQL 3803; reset_account, with kind 'agent' for an agent login).
// Nothing is mailed. The login gets a temporary password, shown once to the Admin who made it; the person must set their own at the first
// sign-in (rule 4 of docs/RKS_PORTAL_RULES.md): until then the database opens nothing for them.
//
//   1. portal_staff_login_precheck / portal_staff_login_reset_check (agents: agent_staff_login_*) run AS THE CALLER: who may, KYC or the
//      agreement, the limit, the email and role checks are the database's;
//   2. createUser / updateUserById (service role), marked sd_portal_login so it does not count toward the staff account cap;
//   3. portal_temp_password_mark and portal_staff_login_finish / agent_staff_login_finish (service role only).
// verify_jwt stays on: the caller must be signed in. The password is never logged or stored.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'

/** Copies the company subdomain's x-sd-company header (docs/PORTAL_PLAN.md, 1200) onto the caller's own client. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const UUID = /^[0-9a-f-]{36}$/i

/** 12 characters without look-alikes (0 O 1 l I), in three groups so it can be read out: Kd7m-Tq4x-Hn9p */
function tempPassword(): string {
  const sets = ['ABCDEFGHJKMNPQRSTUVWXYZ', 'abcdefghjkmnpqrstuvwxyz', '23456789', 'abcdefghjkmnpqrstuvwxyz']
  const pick = (s: string) => { const max = 256 - (256 % s.length); const b = new Uint8Array(1); do crypto.getRandomValues(b); while (b[0] >= max); return s[b[0] % s.length] }
  return [0, 1, 2].map(() => sets.map(pick).join('')).join('-')
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Sign in first.' }, 401)
  let body: { party_id?: string; agent_id?: string; kind?: string; name?: string; email?: string; role?: string; reset_account?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) }, auth: { persistSession: false } })
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  if (body.reset_account !== undefined) {
    if (!UUID.test(String(body.reset_account))) return json({ error: 'Bad request.' }, 400)
    // the kind only picks the check: each one answers for its own kind of login and refuses the other
    const chk = await asCaller.rpc(body.kind === 'agent' ? 'agent_staff_login_reset_check' : 'portal_staff_login_reset_check', { p_account: body.reset_account })
    if (chk.error || !chk.data) return json({ error: chk.error?.message ?? 'Login not found.' }, 400)
    const who = await asCaller.auth.getUser(auth.replace(/^Bearer\s+/i, ''))
    const password = tempPassword()
    const up = await svc.auth.admin.updateUserById(chk.data as string, { password })
    if (up.error) return json({ error: up.error.message }, 502)
    const mark = await svc.rpc('portal_temp_password_mark', { p_user: chk.data, p_actor: who.data.user?.id ?? null })
    if (mark.error) return json({ error: `The new password is not ready to use. Press New password again. (${mark.error.message})` }, 502)
    return json({ ok: true, password })
  }

  const agent = body.agent_id === undefined ? null : String(body.agent_id)
  const party = String(body.party_id ?? ''), name = String(body.name ?? '').trim(), email = String(body.email ?? '').trim().toLowerCase(), role = String(body.role ?? '')
  if (agent !== null ? !UUID.test(agent) || body.party_id !== undefined : !UUID.test(party)) return json({ error: agent !== null ? 'Open an agent first.' : 'Open a party first.' }, 400)
  const pre = agent !== null
    ? await asCaller.rpc('agent_staff_login_precheck', { p_agent: agent, p_email: email, p_name: name, p_role: role })
    : await asCaller.rpc('portal_staff_login_precheck', { p_party: party, p_email: email, p_name: name, p_role: role })
  if (pre.error) return json({ error: pre.error.message }, 400)
  const { tenant_id, actor, existing_user, user_id } = pre.data as { tenant_id: string; actor: string; existing_user: boolean; user_id: string | null }

  let uid = user_id
  let password: string | null = null
  if (!existing_user) {
    password = tempPassword()
    const cu = await svc.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name }, app_metadata: { sd_portal_login: 'true' } })
    if (cu.error || !cu.data.user) return json({ error: cu.error?.message ?? 'The login could not be made.' }, 502)
    uid = cu.data.user.id
  }
  const made = !existing_user
  const mark = made ? await svc.rpc('portal_temp_password_mark', { p_user: uid, p_actor: actor }) : null
  const common = { p_actor: actor, p_tenant: tenant_id, p_user: uid, p_name: name, p_email: email, p_role: role, p_new_user: made }
  const fin = mark?.error ? mark
    : agent !== null ? await svc.rpc('agent_staff_login_finish', { ...common, p_agent: agent })
    : await svc.rpc('portal_staff_login_finish', { ...common, p_party: party })
  if (fin.error) {
    if (made && uid) await svc.auth.admin.deleteUser(uid) // nothing half-made is left behind
    return json({ error: fin.error.message }, 400)
  }
  // password null: this email already has a login (our other company), and keeps its own password
  return json({ ok: true, account_id: fin.data, new_login: made, password })
})
