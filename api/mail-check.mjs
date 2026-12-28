/**
 * A13: reads the company mailbox over IMAP and files each mail with rks_mail_ingest (0546). This is a Vercel function; it stays OFF until these settings exist in
 * Vercel (Ameya enters them himself, nobody types them in chat): MAIL_IMAP_HOST, MAIL_IMAP_USER, MAIL_IMAP_PASS, MAIL_TENANT_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
 * Without them it answers { configured: false } and reads nothing. "Check mail now" calls it with the person's own sign-in; a daily schedule needs
 * Ameya's choice (Vercel Hobby allows one run a day, a 5-minute check needs Pro; or a Supabase scheduled function).
 * It never sends mail. Attachments are not stored yet (Supabase Storage size to be watched): their names are listed on the mail.
 */
export default async function handler(req, res) {
  const env = process.env
  const need = ['MAIL_IMAP_HOST', 'MAIL_IMAP_USER', 'MAIL_IMAP_PASS', 'MAIL_TENANT_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
  if (need.some((k) => !env[k])) return res.status(200).json({ configured: false })
  if (req.method !== 'POST') return res.status(405).json({ message: 'POST only' })
  const started = Date.now()
  let log = async () => {}
  try {
    const { createClient } = await import('@supabase/supabase-js')
    const token = String(req.headers.authorization || '').replace(/^Bearer /i, '')
    const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)
    const { data: u } = await admin.auth.getUser(token)
    if (!u?.user) return res.status(401).json({ message: 'Sign in first' })
    const { data: prof } = await admin.from('profiles').select('status').eq('id', u.user.id).maybeSingle()
    // the person must be active and belong to the company whose mailbox this is; being Admin of a sister company is not enough
    if (prof?.status !== 'Active' || !(await userMayUse(admin, u.user.id, env.MAIL_TENANT_ID))) return res.status(403).json({ message: 'Not allowed' })
    // one row for each check, for Settings, System health
    log = async (ok) => { await admin.from('job_log').insert({ name: 'mail-check', tenant_id: env.MAIL_TENANT_ID, started_at: new Date(started).toISOString(), ms: Date.now() - started, ok, error: ok ? null : 'The mailbox could not be read.' }).then(() => {}, () => {}) }
    const { ImapFlow } = await import('imapflow')
    const { simpleParser } = await import('mailparser')
    const client = new ImapFlow({ host: env.MAIL_IMAP_HOST, port: 993, secure: true, auth: { user: env.MAIL_IMAP_USER, pass: env.MAIL_IMAP_PASS }, logger: false, connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: 40_000 })
    await client.connect()
    let read = 0
    const lock = await client.getMailboxLock('INBOX')
    try {
      for await (const msg of client.fetch({ seen: false }, { source: true, envelope: true })) {
        const mail = await simpleParser(msg.source)
        const atts = (mail.attachments || []).map((a) => ({ name: a.filename, size: a.size, type: a.contentType }))
        const { error } = await admin.rpc('rks_mail_ingest', { p_tenant: env.MAIL_TENANT_ID, p_message_id: String(mail.messageId || msg.uid), p_from: mail.from?.text ?? null, p_subject: mail.subject ?? '', p_received: (mail.date || new Date()).toISOString(), p_body: mail.text ?? '', p_attachments: atts })
        if (!error) { await client.messageFlagsAdd(msg.uid, ['\\Seen'], { uid: true }); read++ }
      }
    } finally { lock.release() }
    await client.logout()
    await log(true)
    return res.status(200).json({ configured: true, read })
  } catch (e) {
    console.error('mail-check', e)
    await log(false)
    return res.status(500).json({ configured: true, message: 'Mail check failed. Try again in a few minutes.' })
  }
}
async function userMayUse(admin, id, tenant) {
  const { data: m } = await admin.from('memberships').select('role').eq('user_id', id).eq('tenant_id', tenant).maybeSingle()
  if (!m) return false
  if (m.role === 'admin') return true
  const { data } = await admin.from('access_grants').select('key').eq('user_id', id).eq('tenant_id', tenant).eq('key', 'mail.inbox.use').limit(1)
  return !!data?.length
}
