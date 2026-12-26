// Add member by email invite (RKS Phase 2). An Admin enters name, email and role; this function checks the caller, sends the Supabase invite and records the member.
// There is NO password anywhere in this flow: the person follows the invite link and sets their own password.
// Deployed 29 Nov 2026 with Ameya's yes. verify_jwt stays on: the caller must be signed in, and the database then checks that they are an Admin.
//
//   1. member_add_precheck (called AS THE CALLER, so the Admin rule and the "already a member" refusal are the database's):
//   2. inviteUserByEmail (service role), unless the email already has a login (an existing person is only added to this company);
//   3. member_add_finish (service role only): profile (Active, or Pending KYC when the company requires KYC), membership, and the member_adds audit row.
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
  let body: { name?: string; email?: string; role?: string; redirectTo?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request.' }, 400) }
  const email = (body.email ?? '').trim().toLowerCase(), name = (body.name ?? '').trim(), role = body.role ?? ''
  if (!name) return json({ error: 'Enter the person\'s name.' }, 400)

  const url = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: companyHeaders(req, { Authorization: auth }) }, auth: { persistSession: false } })
  const svc = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })

  const pre = await asCaller.rpc('member_add_precheck', { p_email: email, p_role: role })
  if (pre.error) return json({ error: pre.error.message }, 400)
  const { tenant_id, actor, existing_user, user_id } = pre.data as { tenant_id: string; actor: string; existing_user: boolean; user_id: string | null }

  // the link in the invite email may only lead back to our own site
  const back = /^https:\/\/([a-z0-9-]+\.)?shippingdesk\.in(\/|$)/.test(String(body.redirectTo ?? '')) ? body.redirectTo : undefined
  let uid = user_id
  if (!existing_user) {
    const inv = await svc.auth.admin.inviteUserByEmail(email, { data: { name }, redirectTo: back })
    if (inv.error || !inv.data.user) return json({ error: inv.error?.message ?? 'The invite could not be sent.' }, 502)
    uid = inv.data.user.id
  }
  const fin = await svc.rpc('member_add_finish', { p_actor: actor, p_tenant: tenant_id, p_user: uid, p_name: name, p_email: email, p_role: role, p_invited: !existing_user })
  if (fin.error) return json({ error: fin.error.message }, 400)
  return json({ ok: true, invited: !existing_user, message: existing_user ? 'That person already has a login; they now belong to this company.' : 'The invite was sent. They set their own password from the email.' })
})
