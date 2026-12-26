import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { useKlMoney } from '../../lib/klMoney'
import { featureOn } from '../../lib/features'
import { isKineticCompany } from '../../lib/company'

interface Row {
  key: string
  source: string
  type: string
  version: string
  who: string
  at: string | null
  path: string | null
  bucket: string
  /** an issued BL: its number */ bl?: string
}

/**
 * Document centre (REQ-163): every file of one booking in one list: documents the
 * system generated (with their versions), files staff uploaded, and files customers
 * uploaded. Each opens through a short-lived signed link from the private bucket.
 */
export function DocumentCentre({ bookingDbId }: { bookingDbId?: string }) {
  const [rows, setRows] = useState<Row[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Change 2 at Kinetic (19 Dec): the customer's TDS letter states invoice and TDS amounts, so it is listed only to people who see amounts
  // (it is uploaded and shown on the Invoicing tab)
  const { seesAmounts } = useKlMoney()

  useEffect(() => {
    if (!bookingDbId) return
    void (async () => {
      const [v, d, u, b] = await Promise.all([
        supabase.from('document_versions').select('*').eq('booking_id', bookingDbId),
        supabase.from('booking_documents').select('*').eq('booking_id', bookingDbId),
        supabase.from('customer_uploads').select('id, doc_type, file_path, file_name, status, created_at').eq('booking_id', bookingDbId),
        supabase.from('bookings').select('msds_path').eq('id', bookingDbId).maybeSingle(),
      ])
      const out: Row[] = []
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (v.data as any[]) ?? []) {
        out.push({ key: 'v' + r.id, source: 'Generated', type: String(r.doc_type ?? r.kind ?? 'Document'), version: `v${r.version ?? r.version_no ?? 1}`, who: String(r.created_by ?? r.generated_by ?? ''), at: r.created_at ?? null, path: r.storage_path ?? r.file_path ?? null, bucket: 'generated-documents', ...(r.doc_type === 'bl' ? { bl: String(r.equipment_group ?? '') } : {}) })
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (d.data as any[]) ?? []) {
        if (r.doc_type === 'TDS_LETTER' && !seesAmounts) continue
        out.push({ key: 'd' + r.id, source: 'Document record', type: String(r.doc_type ?? 'Document'), version: String(r.status ?? ''), who: String(r.uploaded_by ?? ''), at: r.uploaded_at ?? null, path: r.file_path ?? r.storage_path ?? null, bucket: 'booking-documents' })
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (u.data as any[]) ?? []) {
        out.push({ key: 'u' + r.id, source: 'Customer upload', type: `${r.doc_type} · ${r.file_name}`, version: String(r.status ?? ''), who: 'Customer', at: r.created_at ?? null, path: r.file_path ?? null, bucket: 'booking-documents' })
      }
      const msds = (b.data as { msds_path?: string | null } | null)?.msds_path
      if (msds) out.push({ key: 'msds', source: 'Uploaded', type: 'MSDS', version: '', who: 'Staff', at: null, path: msds, bucket: 'booking-documents' })
      out.sort((a, b2) => (b2.at ?? '').localeCompare(a.at ?? ''))
      setRows(out)
      setLoading(false)
    })()
  }, [bookingDbId, seesAmounts])

  const open = async (r: Row) => {
    setError('')
    if (!r.path) return setError('This record has no file attached.')
    let failed = ''
    const ok = await openInTab(async () => {
      if (r.bl && bookingDbId && isKineticCompany() && featureOn('bl_auto_sign')) { // SQL 3720: the copy it was issued as opens with our signature
        const got = await import('../kinetic/bl/blSignature').then((m) => m.signedKeptCopy(bookingDbId, r.bl!, r.key.slice(1))).catch(() => null)
        if (got && 'blob' in got) return URL.createObjectURL(got.blob)
        if (got) setError(`This copy has no signature on it: ${got.why}`)
      }
      const { data, error: err } = await supabase.storage.from(r.bucket).createSignedUrl(r.path as string, 60); if (err || !data) { failed = err?.message ?? ''; return null } return data.signedUrl
    })
    if (!ok) setError(failed || 'Could not open the file.')
  }

  if (!bookingDbId) return null
  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="px-4 py-2.5 font-medium">Source</th>
            <th className="px-4 py-2.5 font-medium">Type</th>
            <th className="px-4 py-2.5 font-medium">Version / status</th>
            <th className="px-4 py-2.5 font-medium">By</th>
            <th className="px-4 py-2.5 font-medium">When</th>
            <th className="px-4 py-2.5" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-0">
              <td className="px-4 py-2.5 text-xs">{r.source}</td>
              <td className="px-4 py-2.5 text-xs">{r.type}</td>
              <td className="px-4 py-2.5 text-xs">{r.version || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{r.who || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{fmtDateTime(r.at) || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{r.path ? <button className="text-link hover:underline" onClick={() => void open(r)}>Open</button> : <span className="text-muted">no file</span>}</td>
            </tr>
          ))}
          {!loading && rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">No files for this booking yet.</td></tr>}
        </tbody>
      </table>
      {error && <p className="px-4 py-2 text-xs text-accent-coral">{error}</p>}
    </Card>
  )
}
