// Hands out a short-lived download link for a released document.
//
// WHY A FUNCTION AT ALL
// The generated-documents bucket has no policy that lets a customer or agent
// read it, deliberately: a document is only theirs once it has been approved,
// invoiced, paid and released, and a storage policy cannot express that chain.
// The chain lives in the database as document_release_blocked_reason(), and
// this function is the one place that asks it and, only on a clean answer,
// uses the service role to sign a link.
//
// The caller is identified by THEIR token, and the request is read with that
// token, so row-level security decides whether they may even see it. The
// service role is used for one thing only: signing the link.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

/** Copies the company subdomain's x-sd-company header (docs/PORTAL_PLAN.md, 1200) onto the caller's own client. */
function companyHeaders(req: Request, base: Record<string, string>): Record<string, string> {
  const company = req.headers.get('x-sd-company')
  return company && /^[a-z]{2,12}$/.test(company) ? { ...base, 'x-sd-company': company } : base
}


const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!

const LINK_SECONDS = 60

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-sd-company',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// A function not there yet (before its SQL is applied): fall back to the old read.
const missingFn = (e: { code?: string; message?: string }) =>
  e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist|schema cache/i.test(e.message ?? '')

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader) return fail(401, 'Not signed in')

    const asUser = createClient(SUPABASE_URL, ANON_KEY, {
      // Portal pack: the company subdomain's x-sd-company header goes on, so the caller's reads stay in that company (1200).
      global: { headers: companyHeaders(req, { Authorization: authHeader }) },
    })
    const { data: userData, error: userErr } = await asUser.auth.getUser()
    if (userErr || !userData?.user) return fail(401, 'Not signed in')

    const body = await req.json().catch(() => ({}))

    // A draft BL a customer asked for is released once Kinetic has approved the
    // inputs and attached the draft. It has no invoice, so the chain is shorter:
    // the submission must be Approved and carry a file.
    if (body.draft_input_id !== undefined) {
      const draftId = String(body.draft_input_id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(draftId)) return fail(400, 'A draft id is needed')
      const { data: d } = await asUser
        .from('bl_draft_inputs')
        .select('id, tenant_id, status, file_path, file_name')
        .eq('id', draftId)
        .maybeSingle()
      if (!d) return fail(404, 'That draft was not found')
      if (d.status !== 'Approved') return fail(403, 'This draft has not been approved yet.')
      if (!d.file_path) return fail(403, 'The draft BL has not been prepared yet.')
      // View-only (spec): the link opens the draft in the browser rather than
      // forcing a download. A browser can still save what it shows; the draft
      // carries its own DRAFT marking.
      return await sign(userData.user.id, d.tenant_id, 'bl_draft_inputs', draftId, d.file_path, d.file_name, 'generated-documents', true)
    }

    // An RKS HBL draft sent to the customer for approval (W3, migration 0650). The
    // function rks_portal_hbl_draft_file answers only for the booking party's own
    // login, and only while the draft is still on the portal; read with their token.
    if (body.hbl_draft_review_id !== undefined) {
      const reviewId = String(body.hbl_draft_review_id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(reviewId)) return fail(400, 'A draft id is needed')
      const { data: rows, error: rowErr } = await asUser.rpc('rks_portal_hbl_draft_file', { p_review: reviewId })
      if (rowErr) return fail(500, rowErr.message)
      const d = (rows as { tenant_id: string; storage_path: string; file_name: string }[] | null)?.[0]
      if (!d) return fail(404, 'That draft is no longer on the portal.')
      return await sign(userData.user.id, d.tenant_id, 'ff_hbl_draft_reviews', reviewId, d.storage_path, d.file_name, 'ff-doc-files', true)
    }

    // An RKS document published to the customer portal (portal pack R04 and R06, migration 1201).
    // rks_portal_document_file answers only for the customer's own shipments and only while the file is shown on the
    // portal; read with the caller's own token.
    if (body.ff_doc_file_id !== undefined) {
      const fileId = String(body.ff_doc_file_id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(fileId)) return fail(400, 'A document id is needed')
      const { data: rows, error: rowErr } = await asUser.rpc('rks_portal_document_file', { p_file: fileId })
      if (rowErr) return fail(500, rowErr.message)
      const d = (rows as { tenant_id: string; storage_path: string; file_name: string }[] | null)?.[0]
      if (!d) return fail(404, 'That document is no longer on the portal.')
      return await sign(userData.user.id, d.tenant_id, 'ff_doc_files', fileId, d.storage_path, d.file_name, 'ff-doc-files')
    }

    // A paper for an agent: a TDR, a BL copy with it, or an SOA (SQL 3844), opened with { kind: 'agent_doc', id }.
    // Asked with the caller's own token: kl_agent_doc_file answers only for the agent the paper was sent to.
    if (body.kind === 'agent_doc') {
      const docId = String(body.id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(docId)) return fail(400, 'A document id is needed')
      const { data: rows, error: rowErr } = await asUser.rpc('kl_agent_doc_file', { p_id: docId })
      if (rowErr) return missingFn(rowErr) ? fail(404, 'That document is not on your portal.') : fail(500, rowErr.message)
      const d = (rows as { tenant_id: string; storage_path: string; file_name: string }[] | null)?.[0]
      if (!d) return fail(404, 'That document is not on your portal.')
      return await sign(userData.user.id, d.tenant_id, 'agent_doc', docId, d.storage_path, d.file_name, 'ff-doc-files')
    }

    // A booking document Kinetic attached (CRO, HBL, arrival notice, DO and the like), for a customer or an agent on
    // that booking. The row is read with the caller's own token, so the policy "portal reads its booking documents"
    // (portal_can_see_booking) decides; the file sits in the private booking-documents bucket. Invoices never go out
    // this way: they have their own branch, which reads only what was published to that customer (portal pack KA08).
    if (body.booking_document_id !== undefined) {
      const docId = String(body.booking_document_id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(docId)) return fail(400, 'A document id is needed')
      // Security audit H3 (SQL 2820): portal logins can no longer read booking_documents directly. portal_booking_document_file
      // answers with the caller's token, only for a document on their own booking that the portal may show (no MBL or line copy,
      // no TDS letter). Before 2820 is applied the function is missing and the old direct read stands in.
      let d: { tenant_id: string; doc_type: string | null; storage_path: string | null } | null = null
      const viaFn = await asUser.rpc('portal_booking_document_file', { p_doc: docId })
      if (viaFn.error && missingFn(viaFn.error)) {
        const { data } = await asUser.from('booking_documents').select('id, tenant_id, doc_type, storage_path').eq('id', docId).maybeSingle()
        d = data
      } else if (viaFn.error) {
        return fail(500, viaFn.error.message)
      } else {
        d = (viaFn.data as typeof d[] | null)?.[0] ?? null
      }
      if (!d) return fail(404, 'That document is not on your portal.')
      if (/invoice/i.test(String(d.doc_type ?? ''))) return fail(403, 'Invoices are opened from the invoice list.')
      if (!d.storage_path) return fail(404, 'That document has no file yet.')
      const name = `${d.doc_type ?? 'document'}${String(d.storage_path).match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? ''}`
      return await sign(userData.user.id, d.tenant_id, 'booking_documents', docId, d.storage_path, name, 'booking-documents')
    }

    // An invoice PDF, or the receipt for a paid invoice. The invoice row is read
    // with the caller's own token, so a customer only gets it if staff have
    // published it to them; the file itself is in the private booking-documents
    // bucket, which they cannot read directly.
    if (body.invoice_id !== undefined) {
      const invId = String(body.invoice_id ?? '')
      if (!/^[0-9a-f-]{36}$/i.test(invId)) return fail(400, 'An invoice id is needed')
      const wantReceipt = body.kind === 'receipt'
      // Security audit H3 (SQL 2820): portal logins can no longer read invoices directly. portal_invoice_file answers with the
      // caller's token, only for an invoice their own portal list shows (published, not held for a TDS letter). Before 2820 is
      // applied the function is missing and the old direct read stands in.
      type Inv = { tenant_id: string; invoice_no: string | null; zoho_invoice_id: string | null; pdf_path: string | null;
                   receipt_path: string | null; receipt_name: string | null; paid_at: string | null }
      let inv: Inv | null = null
      const viaFn = await asUser.rpc('portal_invoice_file', { p_invoice: invId })
      if (viaFn.error && missingFn(viaFn.error)) {
        const { data } = await asUser
          .from('invoices')
          .select('id, tenant_id, invoice_no, zoho_invoice_id, pdf_path, receipt_path, receipt_name, paid_at')
          .eq('id', invId)
          .maybeSingle()
        inv = data
      } else if (viaFn.error) {
        return fail(500, viaFn.error.message)
      } else {
        const r = (viaFn.data as ({ label: string | null } & Omit<Inv, 'invoice_no' | 'zoho_invoice_id'>)[] | null)?.[0]
        inv = r ? { ...r, invoice_no: r.label, zoho_invoice_id: null } : null
      }
      if (!inv) return fail(404, 'That invoice was not found')
      if (wantReceipt) {
        if (!inv.paid_at) return fail(403, 'This invoice has not been paid yet.')
        if (!inv.receipt_path) return fail(403, 'No receipt has been attached yet.')
        return await sign(userData.user.id, inv.tenant_id, 'invoices', invId, inv.receipt_path,
          inv.receipt_name ?? 'receipt.pdf', 'booking-documents')
      }
      if (!inv.pdf_path) {
        // an invoice made here has no uploaded file: the kept copy of the issued one goes out (SQL 3316). The caller's own right to this invoice is checked above.
        const { data: kept } = await createClient(SUPABASE_URL, SERVICE_KEY)
          .from('issued_invoice_copies').select('path').eq('invoice_id', invId).eq('tenant_id', inv.tenant_id).maybeSingle()
        if (!kept?.path) return fail(403, 'No PDF has been attached to this invoice.')
        return await sign(userData.user.id, inv.tenant_id, 'invoices', invId, kept.path, (inv.invoice_no ?? 'invoice').replace(/[\\/]+/g, '-') + '.pdf', 'issued-invoices')
      }
      return await sign(userData.user.id, inv.tenant_id, 'invoices', invId, inv.pdf_path,
        (inv.zoho_invoice_id ?? inv.invoice_no) + '.pdf', 'booking-documents')
    }

    const requestId = String(body.request_id ?? '')
    if (!/^[0-9a-f-]{36}$/i.test(requestId)) return fail(400, 'A request id is needed')

    // Read with the caller's own token: RLS lets a portal user see only
    // their own requests, and staff only their company's.
    const { data: reqRow } = await asUser
      .from('document_requests')
      .select('id, tenant_id, released_file_path, released_file_name')
      .eq('id', requestId)
      .maybeSingle()
    if (!reqRow) return fail(404, 'That request was not found')

    const { data: why, error: whyErr } = await asUser.rpc('document_release_blocked_reason', {
      p_request: requestId,
    })
    if (whyErr) return fail(500, whyErr.message)
    if (why) return fail(403, String(why))
    if (!reqRow.released_file_path) return fail(403, 'The document has not been generated yet.')

    return await sign(
      userData.user.id,
      reqRow.tenant_id,
      'document_requests',
      requestId,
      reqRow.released_file_path,
      reqRow.released_file_name,
    )
  } catch (e) {
    return fail(500, e instanceof Error ? e.message : 'Unexpected error')
  }
})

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

/** Signs a short-lived link and records the download. The service role is used
    for this and nothing else. */
async function sign(
  userId: string,
  tenantId: string,
  table: string,
  recordId: string,
  path: string,
  fileName: string | null,
  bucket = 'generated-documents',
  inline = false,
) {
  const admin = createClient(SUPABASE_URL, SERVICE_KEY)
  // Stability check 20 Dec: the file must sit in the same company's folder as the row that points at it, so a row with a
  // wrong or planted path can never hand out another company's file. ff-doc-files paths start with the company id;
  // booking-documents and generated-documents paths start with a booking (NVOCC or freight) id of that company.
  const top = String(path ?? '').split('/')[0]
  if (!top || String(path).includes('..')) return fail(404, 'File not found')
  if (bucket === 'ff-doc-files' || bucket === 'issued-invoices') {
    if (top !== tenantId) return fail(404, 'File not found')
  } else {
    if (!/^[0-9a-f-]{36}$/i.test(top)) return fail(404, 'File not found')
    const [{ data: bk }, { data: ff }] = await Promise.all([
      admin.from('bookings').select('id').eq('id', top).eq('tenant_id', tenantId).maybeSingle(),
      admin.from('ff_shipments').select('id').eq('id', top).eq('tenant_id', tenantId).maybeSingle(),
    ])
    if (!bk && !ff) return fail(404, 'File not found')
  }
  const { data: signed, error: signErr } = await admin.storage
    .from(bucket)
    .createSignedUrl(path, LINK_SECONDS, inline ? undefined : { download: fileName ?? true })
  if (signErr || !signed?.signedUrl) return fail(500, 'Could not prepare the download')

  const { error: auditErr } = await admin.from('audit_log').insert({
    tenant_id: tenantId,
    table_name: table,
    record_id: recordId,
    action: 'DOCUMENT_DOWNLOADED',
    actor_id: userId,
    actor_role: null,
    new_data: { file: fileName ?? path },
  })
  if (auditErr) {
    // Refuse rather than hand out a document nobody can later trace.
    console.error('audit write failed', auditErr.message)
    return fail(500, 'Could not record the download, so it was not released')
  }
  return ok({ url: signed.signedUrl, expires_in: LINK_SECONDS })
}
