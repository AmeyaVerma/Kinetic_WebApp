// Server-side signing and stamping for the BL (CR-01 section 10).
//
// WHY THIS EXISTS AS A SERVER FUNCTION AT ALL
// The signature, company stamp and surrender stamp are the instruments that
// make a transport document binding. If the browser could fetch those PNGs,
// anyone who opened the app could lift them and sign their own documents. So
// the images live in the `company-assets` bucket, which has NO select policy
// -- unreachable from any browser session, including an admin's -- and are
// composited here, with the service role, only after a PIN verifies.
//
// WHY A PERSONAL PIN RATHER THAN "A PASSWORD"
// Siddharth asked for a password on the Signed and Surrender toggles. A single
// shared password cannot answer "who signed this BL", and anyone who learns it
// can sign as the company. Each admin gets their own PIN, stored as a PBKDF2
// hash, verified here, rate-limited and locked out after repeated failures.
// The hash never leaves this function and the signing_pins table has zero RLS
// policies, so no client can read a hash to attack it offline.
//
// WITHOUT A PIN (Kinetic House BLs, 26 Dec 2026): an Admin's approval of a BL puts our signature on it; see approval.ts. The PIN
// stays for every other company, for the surrender stamp, for an amended copy and for a BL issued before.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { PDFDocument } from 'https://esm.sh/pdf-lib@1.17.1'
import { finish, MAX_BODY_BYTES, type Mark, putMarks, signApproved, signedCopy } from './approval.ts'
import { signCertificate } from './certificate.ts'

/** Copies the company subdomain's x-sd-company header (docs/PORTAL_PLAN.md, 1200) onto the caller's own client. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}


const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

// The untyped client: createClient's own return type no longer matches itself between calls in the current library.
// deno-lint-ignore no-explicit-any
type Db = any

const MAX_ATTEMPTS = 5
const LOCKOUT_MINUTES = 15
const PBKDF2_ITERATIONS = 210_000
const PIN_UNREAD = 'The PIN could not be checked. Try again.'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

type Action = 'set_pin' | 'sign' | 'pin_status'
type StampOption = 'signed' | 'surrender'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader) return fail(401, 'Not signed in')

    // Identify the caller with THEIR token, never the service role: the
    // service role would happily tell us about anybody.
    const asUser = createClient(SUPABASE_URL, ANON_KEY, {
      // Portal pack: the company subdomain's x-sd-company header goes on, so the caller's reads stay in that company (1200).
      global: { headers: companyHeaders(req, { Authorization: authHeader }) },
    })
    const { data: userData, error: userErr } = await asUser.auth.getUser()
    if (userErr || !userData?.user) return fail(401, 'Not signed in')
    const user = userData.user

    const admin = createClient(SUPABASE_URL, SERVICE_KEY)

    // Admin-only, checked server-side. A non-admin calling this endpoint
    // directly is refused here, not merely hidden in the UI (check 18).
    //
    // Admin of the company that is OPEN (auth_tenant_id, asked as the caller, so the x-sd-company header counts), by membership.
    // profiles.role and profiles.tenant_id tell only about the home company: with them an Admin at home in one company signed
    // another company's BL with the wrong signature, and a person who is Admin only by membership was shut out.
    const [{ data: person, error: personErr }, { data: open, error: openErr }] = await Promise.all([
      admin.from('profiles').select('status, name').eq('id', user.id).maybeSingle(),
      asUser.rpc('auth_tenant_id'),
    ])
    if (personErr || openErr) return fail(500, 'Your access could not be checked just now. Try again.')
    let isAdmin = false
    if (open && person?.status === 'Active') {
      const { data: member, error } = await admin.from('memberships').select('role').eq('user_id', user.id).eq('tenant_id', open).maybeSingle()
      if (error) return fail(500, 'Your access could not be checked just now. Try again.')
      isAdmin = member?.role === 'admin'
    }
    // From here on every question goes to the company established above, named in the call: the saved one can be moved by another
    // window while this request runs, and the unpaid invoices would then be looked for in the wrong company.
    let asOpen = asUser
    if (open) {
      const { data: company, error } = await admin.from('tenants').select('portal_code').eq('id', open).maybeSingle()
      if (error || !company?.portal_code) return fail(500, 'Your access could not be checked just now. Try again.')
      asOpen = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader, 'x-sd-company': company.portal_code } } })
    }
    // Who signs, and the company every audit line below goes to. The PIN belongs to the person, for all their companies.
    const profile = { role: 'admin', tenant_id: String(open), name: person?.name ?? null }

    // Kinetic House BLs: signed by an Admin's approval, and handed out to the people who see the BL (approval.ts). The database
    // decides who may, asked as the caller. Anybody but an admin only ever asks for a copy, so what they send is short.
    const raw = isAdmin ? await req.text() : await readShort(req)
    const asked = actionOf(raw)
    if (asked?.action === 'signed_copy' || (isAdmin && asked?.action === 'sign_approved')) {
      if (raw.length > MAX_BODY_BYTES) return fail(413, 'The BL that was sent is too large.')
      const deps = { asUser: asOpen, admin, userId: user.id }
      const a: Awaited<ReturnType<typeof signedCopy>> = asked.action === 'signed_copy' ? await signedCopy(deps, asked) : await signApproved(deps, asked)
      if (a.status !== 200) return fail(a.status, String(a.body.error))
      return ok(a.file ? { pdf: bytesToBase64(a.file) } : a.body)
    }

    // SQL 4065: a freight certificate gets the signature of its own company, for the person who issued it.
    if (open && person?.status === 'Active' && asked?.action === 'sign_certificate') {
      const a = await signCertificate({ asUser: asOpen, admin, userId: user.id }, asked)
      return a.status === 200 ? ok(a.body) : fail(a.status, String(a.body.error))
    }

    // Everything below is the PIN, and answers as it always did.
    if (!isAdmin) {
      return fail(403, 'Signing is restricted to administrators')
    }

    const body = JSON.parse(raw)
    const action: Action = body.action

    if (action === 'set_pin') {
      const pin = String(body.pin ?? '')
      if (!/^\d{4,12}$/.test(pin)) {
        return fail(400, 'PIN must be 4 to 12 digits')
      }
      // Stability check 20 Dec: changing an existing PIN needs the current one, and a lockout stays in force. Before this anyone
      // holding an admin's open session could reset the PIN (and clear the lockout) without knowing it.
      const { data: existing, error: readErr } = await admin
        .from('signing_pins')
        .select('pin_hash, failed_attempts, locked_until')
        .eq('user_id', user.id)
        .maybeSingle()
      // An error is not "no PIN yet": read as that, a new PIN could be set without the current one.
      if (readErr) return fail(500, PIN_UNREAD)
      if (existing) {
        if (existing.locked_until && new Date(existing.locked_until) > new Date()) {
          await audit(admin, profile, user.id, 'SIGNING_LOCKED_OUT', { action: 'set_pin' })
          return fail(429, 'Too many failed attempts. Try again later.')
        }
        const attempts = await countAttempt(admin, user.id)
        if (attempts === null) {
          await audit(admin, profile, user.id, 'SIGNING_LOCKED_OUT', { action: 'set_pin' })
          return fail(429, 'Too many failed attempts. Try again later.')
        }
        if (!(await verifyPin(String(body.currentPin ?? ''), existing.pin_hash))) {
          const lockedUntil = attempts >= MAX_ATTEMPTS
          await audit(admin, profile, user.id, 'SIGNING_PIN_FAILED', { action: 'set_pin', attempts, locked: lockedUntil })
          return fail(401, lockedUntil ? 'Too many failed attempts. Locked for 15 minutes.' : 'Current PIN is incorrect')
        }
      }
      const hash = await hashPin(pin)
      const { error } = await admin.from('signing_pins').upsert(
        {
          user_id: user.id,
          tenant_id: profile.tenant_id,
          pin_hash: hash,
          failed_attempts: 0,
          locked_until: null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      )
      if (error) return fail(500, error.message)

      await audit(admin, profile, user.id, 'SIGNING_PIN_SET', {})
      return ok({ ok: true })
    }

    // Lets the UI know whether this admin has a PIN and whether they are
    // locked out, without exposing the hash or the attempt count.
    if (action === 'pin_status') {
      const { data: row, error: readErr } = await admin
        .from('signing_pins')
        .select('locked_until')
        .eq('user_id', user.id)
        .maybeSingle()
      if (readErr) return fail(500, PIN_UNREAD)
      return ok({ hasPin: Boolean(row), lockedUntil: row?.locked_until ?? null })
    }

    if (action !== 'sign') return fail(400, 'Unknown action')

    const option: StampOption = body.option
    if (option !== 'signed' && option !== 'surrender') {
      return fail(400, 'Unknown stamp option')
    }

    // --- PIN verification, with lockout -------------------------------
    const { data: pinRow, error: pinErr } = await admin
      .from('signing_pins')
      .select('pin_hash, failed_attempts, locked_until')
      .eq('user_id', user.id)
      .maybeSingle()

    if (pinErr) return fail(500, PIN_UNREAD)
    if (!pinRow) return fail(400, 'No signing PIN set. Set one before signing.')

    if (pinRow.locked_until && new Date(pinRow.locked_until) > new Date()) {
      await audit(admin, profile, user.id, 'SIGNING_LOCKED_OUT', { option })
      return fail(429, 'Too many failed attempts. Try again later.')
    }

    const attempts = await countAttempt(admin, user.id)
    if (attempts === null) {
      await audit(admin, profile, user.id, 'SIGNING_LOCKED_OUT', { option })
      return fail(429, 'Too many failed attempts. Try again later.')
    }

    const supplied = String(body.pin ?? '')
    const valid = await verifyPin(supplied, pinRow.pin_hash)

    if (!valid) {
      const locked = attempts >= MAX_ATTEMPTS

      await audit(admin, profile, user.id, 'SIGNING_PIN_FAILED', {
        option,
        attempts,
        locked,
      })
      return fail(401, locked ? 'Too many failed attempts. Locked for 15 minutes.' : 'Incorrect PIN')
    }

    // Success resets the counter, so a legitimate typo does not accumulate
    // toward a lockout across days.
    await admin
      .from('signing_pins')
      .update({ failed_attempts: 0, locked_until: null })
      .eq('user_id', user.id)

    // --- Release rule (REQ-177) ---------------------------------------
    // Signing an Original, its scan copy or the surrender stamp releases the cargo, so it is refused while a Tax Invoice of the
    // booking is unpaid in Zoho, unless an Admin recorded an override with a reason. Asked as the caller, not as the service.
    // Stability check 20 Dec: the booking is required, so leaving it out can no longer skip the unpaid-invoice check.
    if (!body.bookingId) return fail(400, 'Save the booking before signing its BL.')
    {
      // The BL is of the company its booking belongs to, looked up here and never taken from what was sent. Only that company's
      // signature goes on it, and only while it is the open one: the rule below, the artwork and the audit line all go by it.
      const own = await companyOfBooking(admin, body.bookingId)
      if (!own) return fail(500, 'The booking could not be read just now. Try again.')
      if (own.tenant !== profile.tenant_id) return fail(409, 'This booking is not in the company you have open. Open its own company, then sign the BL.')
      // A number that is a booking's own BL is never signed with a freight shipment: the rule of that BL (issued, paid) would not be asked.
      const number = String(body.blNumber ?? '').trim()
      if (own.freight) {
        if (!number) return fail(409, 'This shipment has no House BL number yet. Enter it first, then sign the BL.')
        const { data: other, error } = await admin.from('bls').select('id').ilike('bl_number', number.replace(/[\\%_]/g, '\\$&')).limit(1)
        if (error) return fail(500, 'The BL could not be read just now. Try again.')
        if (other?.length) return fail(409, 'This BL belongs to another booking. Sign it from its own booking.')
      }
      // 2460: bl_sign_problem is main's rule for RKS and Fedrex, and on Kinetic NVOCC also needs the BL issued and the
      // tax invoice raised and paid. Before 2460 runs the function is missing, so main's rule is asked as before.
      // A freight shipment is asked about as one: bl_sign_problem looks among the bookings only and finds nothing unpaid on it.
      let { data: held, error: heldErr } = own.freight
        ? await asOpen.rpc('release_blocked_reason', { p_booking: null, p_ff: String(body.bookingId) })
        : await asOpen.rpc('bl_sign_problem', { p_booking: String(body.bookingId), p_bl_number: String(body.blNumber ?? '') })
      if (heldErr && (heldErr.code === 'PGRST202' || /could not find the function|does not exist/i.test(heldErr.message ?? ''))) {
        ;({ data: held, error: heldErr } = await asOpen.rpc('release_blocked_reason', { p_booking: String(body.bookingId), p_ff: null }))
      }
      if (heldErr) return fail(500, 'Could not check the booking\'s invoices. Try again.')
      if (held) return fail(409, String(held))
    }

    // --- Composite ----------------------------------------------------
    const pdfBytes = base64ToBytes(String(body.pdf ?? ''))
    if (!pdfBytes.length) return fail(400, 'No document supplied')

    const scan = Boolean(body.scan)
    // Front sheets only. The backside is the last page and never carries a
    // stamp or signature.
    const frontSheets = Number(body.frontSheets ?? 0)

    const { data: settings, error: setErr } = await admin
      .from('company_settings')
      .select('asset_placement, signature_path, signature_grey_path, stamp_path, stamp_grey_path, surrender_stamp_path, surrender_stamp_grey_path')
      .eq('tenant_id', profile.tenant_id)
      .maybeSingle()

    if (setErr) return fail(500, 'The company settings could not be read just now. Try again.')
    if (!settings) return fail(409, 'This company has no signature uploaded. Upload it under Master Data -> Company settings first.')

    const grey = scan

    // What goes on the page, by BL type:
    //   Draft            -- nothing, and the caller already blocks it
    //   Surrender        -- the signature AND the surrender stamp, together
    //   any other type   -- the signature only
    //
    // The company's signature artwork already carries the round stamp, so a
    // separate stamp file is optional rather than required: composite
    // whichever exist, and refuse only when none do, because that is the case
    // where the output would look signed without being so.
    //
    // A surrender used to composite the stamp ALONE, so a surrendered BL came
    // out marked BL SURRENDERED with an empty Authorised Signatory box -- the
    // document asserted a surrender and showed nobody standing behind it.
    const signatureAssets = [
      {
        path: grey ? settings.signature_grey_path : settings.signature_path,
        place: 'signature',
      },
      { path: grey ? settings.stamp_grey_path : settings.stamp_path, place: 'stamp' },
    ]

    const candidates =
      option === 'signed'
        ? signatureAssets
        : [
            ...signatureAssets,
            {
              path: grey ? settings.surrender_stamp_grey_path : settings.surrender_stamp_path,
              place: 'surrender',
            },
          ]

    const wanted = candidates.filter((w) => w.path)
    if (wanted.length === 0) {
      return fail(
        409,
        'No artwork uploaded for ' +
          (option === 'signed' ? 'the signature' : 'the surrender stamp') +
          '. Upload it under Master Data -> Company settings first.',
      )
    }

    // A surrender needs BOTH marks. With the signature present but the
    // surrender stamp missing, the lines above would happily produce a
    // signed BL and call it surrendered -- the one outcome worth refusing,
    // because the document would assert something that never happened.
    if (option === 'surrender' && !wanted.some((w) => w.place === 'surrender')) {
      return fail(
        409,
        'The surrender stamp artwork is missing, and a Surrender BL must carry ' +
          'both the stamp and the signature. Upload it under Master Data -> ' +
          'Company settings first.',
      )
    }

    // The signature is what fills the Authorised Signatory box. With only a stamp uploaded, the document would go out with that box empty.
    if (!wanted.some((w) => w.place === 'signature')) {
      return fail(
        409,
        `The picture of our signature${grey ? ' in grey, for the scan copy,' : ''} is not uploaded, so the BL would have an empty signatory box. ` +
          'Upload it under Master Data -> Company settings first.',
      )
    }

    const pdf = await PDFDocument.load(pdfBytes)
    const marks: Mark[] = []
    for (const w of wanted) {
      const { data: file, error: dlErr } = await admin.storage
        .from('company-assets')
        .download(w.path!)
      if (dlErr || !file) return fail(500, 'Could not read artwork: ' + (dlErr?.message ?? w.place))
      marks.push({ place: w.place, bytes: new Uint8Array(await file.arrayBuffer()) })
    }
    const pages = pdf.getPageCount()
    await putMarks(pdf, marks, settings.asset_placement ?? {}, frontSheets > 0 ? Math.min(frontSheets, pages) : pages)
    const out = await finish(pdf)

    // The signed document is NOT returned unless the signature was recorded.
    //
    // A signature nobody can trace is the thing this whole function exists to
    // prevent -- the PIN, the lockout and the per-admin hashing are all there
    // to answer "who signed this BL". Handing back a composited PDF while the
    // record of it was silently dropped is exactly the failure that went
    // unnoticed until now, so an unloggable signature is refused instead.
    const auditError = await audit(admin, profile, user.id, 'BL_SIGNED', {
      option,
      bl_number: body.blNumber ?? null,
      booking_id: body.bookingId ?? null,
      version: body.version ?? null,
      scan,
      front_sheets: frontSheets,
      signed_by: profile.name ?? null,
      // Fingerprints of the file that came in and the file that went out, so any signed PDF can be traced to this record.
      sha256_in: await sha256(pdfBytes),
      sha256_out: await sha256(out),
    })
    if (auditError) {
      return fail(
        500,
        'The signature could not be recorded in the audit trail, so the signed ' +
          'document has not been issued. Nothing was signed. (' + auditError + ')',
      )
    }

    return new Response(JSON.stringify({ pdf: bytesToBase64(out) }), {
      headers: { ...cors, 'Content-Type': 'application/json' },
    })
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : 'Unexpected error')
  }
})

/* ── PIN hashing ──────────────────────────────────────────────────────
   PBKDF2-SHA256 via Web Crypto, which Deno provides natively -- no
   dependency to audit for something this sensitive. Format:
   pbkdf2$<iterations>$<salt b64>$<hash b64>                              */

async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const bits = await derive(pin, salt, PBKDF2_ITERATIONS)
  return ['pbkdf2', PBKDF2_ITERATIONS, bytesToBase64(salt), bytesToBase64(bits)].join('$')
}

async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [scheme, iterStr, saltB64, hashB64] = stored.split('$')
  if (scheme !== 'pbkdf2') return false
  const bits = await derive(pin, base64ToBytes(saltB64), Number(iterStr))
  return timingSafeEqual(bits, base64ToBytes(hashB64))
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return new Uint8Array(bits)
}

/** Constant-time compare so a wrong PIN cannot be narrowed down by timing. */
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/* ── approval requests ───────────────────────────────────────────────── */

/** At most 4 KB of what was sent; longer reads as nothing. */
async function readShort(req: Request): Promise<string> {
  const reader = req.body?.getReader()
  if (!reader) return ''
  const bytes: number[] = []
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return new TextDecoder().decode(new Uint8Array(bytes))
    if (bytes.length + value.length > 4096) {
      await reader.cancel()
      return ''
    }
    bytes.push(...value)
  }
}

function actionOf(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v : null
  } catch {
    return null
  }
}

/* ── helpers ─────────────────────────────────────────────────────────── */

/** The company a booking (NVOCC, or a freight shipment) belongs to; no company when there is no such booking. Null = it could not be read. */
async function companyOfBooking(admin: Db, id: unknown): Promise<{ tenant: string | null; freight: boolean } | null> {
  const none = { tenant: null, freight: false }
  if (typeof id !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return none
  for (const table of ['bookings', 'ff_shipments']) {
    const { data, error } = await admin.from(table).select('tenant_id').eq('id', id).maybeSingle()
    if (error) return null
    if (data) return { tenant: data.tenant_id, freight: table === 'ff_shipments' }
  }
  return none
}

/** Counts this PIN try in the database BEFORE the PIN is checked, in one statement (3450), so tries sent at the same moment
    are all counted. Null = locked. An error stops the signing. */
async function countAttempt(admin: Db, userId: string): Promise<number | null> {
  const { data, error } = await admin.rpc('signing_pin_attempt', { p_user: userId, p_max: MAX_ATTEMPTS, p_minutes: LOCKOUT_MINUTES })
  if (error) throw new Error(PIN_UNREAD)
  return (data as number | null) ?? null
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function audit(
  admin: Db,
  profile: { role: string; tenant_id: string },
  userId: string,
  action: string,
  detail: Record<string, unknown>,
): Promise<string | null> {
  // Written explicitly rather than by a row trigger: a trigger on
  // signing_pins would copy pin_hash into audit_log, which admins can read.
  //
  // The error is CHECKED now. It used to be discarded, and because
  // audit_log.action only permitted INSERT/UPDATE/DELETE, every security
  // event this function writes was rejected and thrown away without a trace:
  // no signature, no failed PIN, no lockout was ever recorded. The constraint
  // is fixed in migration 0083, and this returns the failure so the caller
  // can decide rather than assume it worked.
  const { error } = await admin.from('audit_log').insert({
    tenant_id: profile.tenant_id,
    table_name: 'signing_pins',
    record_id: userId,
    action,
    actor_id: userId,
    actor_role: profile.role,
    new_data: detail,
  })
  if (error) {
    console.error('audit write failed', action, error.message)
    return error.message
  }
  return null
}

function ok(payload: unknown) {
  return new Response(JSON.stringify(payload), {
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

function fail(status: number, message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  })
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}
