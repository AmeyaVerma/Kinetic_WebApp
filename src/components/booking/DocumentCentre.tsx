import { droppedOn } from '../../lib/docDrop'
import { useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'
import { fmtDateTime } from '../../lib/dates'
import { openInTab } from '../../lib/openFile'
import { useKlMoney } from '../../lib/klMoney'
import { featureOn, useFeature } from '../../lib/features'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { NV_PLACES, neverMovedNv, nvFileMove, nvFileName, nvFileRemove, nvFileRestore, nvRemoved, type NvRemoved } from '../../lib/nvFiles'
import { useDataStore } from '../../store/useDataStore'
import { askText } from '../ui/askText'
import { Button } from '../ui/Button'
import { Select } from '../ui/Field'

interface Row {
  key: string
  source: string
  type: string
  version: string
  who: string
  at: string | null
  path: string | null
  bucket: string
  /** SQL 3675: a row of booking_documents, which can be moved or taken off. */
  doc?: { id: string; type: string }
  /** an issued BL: its number */ bl?: string
}
const isId = (v: string) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(v)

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
  const filing = useFeature('file_rules') && !isRksCompany(), access = useAccess(), canChange = filing && access.can('kb.documents.use')
  const [dropped, setDropped] = useState<Map<string, string>>(() => new Map())
  const [removed, setRemoved] = useState<NvRemoved[]>([]), [turn, setTurn] = useState(0), [moving, setMoving] = useState<{ id: string; to: string } | null>(null), [busy, setBusy] = useState(false)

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
        out.push({ key: 'v' + r.id, source: 'Generated', type: String(r.doc_type ?? r.kind ?? 'Document'), version: `v${r.version ?? r.version_no ?? 1}`, who: String(r.created_by ?? r.generated_by ?? ''), at: r.created_at ?? r.generated_at ?? null, path: r.storage_path ?? r.file_path ?? null, bucket: 'generated-documents', ...(r.doc_type === 'bl' ? { bl: String(r.equipment_group ?? '') } : {}) })
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (d.data as any[]) ?? []) {
        if (r.doc_type === 'TDS_LETTER' && !seesAmounts) continue
        out.push({ key: 'd' + r.id, source: r.from_customer ? 'Customer upload' : 'Document record', type: String(r.doc_type ?? 'Document'), version: String(r.status ?? ''), who: String(r.uploaded_by ?? ''), at: r.uploaded_at ?? null, path: r.file_path ?? r.storage_path ?? null, bucket: 'booking-documents', doc: { id: String(r.id), type: String(r.doc_type) } })
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      for (const r of (u.data as any[]) ?? []) {
        out.push({ key: 'u' + r.id, source: 'Customer upload', type: `${r.doc_type} · ${r.file_name}`, version: String(r.status ?? ''), who: 'Customer', at: r.created_at ?? null, path: r.file_path ?? null, bucket: 'booking-documents' })
      }
      const msds = (b.data as { msds_path?: string | null } | null)?.msds_path
      if (msds) out.push({ key: 'msds', source: 'Uploaded', type: 'MSDS', version: '', who: 'Staff', at: null, path: msds, bucket: 'booking-documents' })
      out.sort((a, b2) => (b2.at ?? '').localeCompare(a.at ?? ''))
      if (out.some((r) => isId(r.who))) { // a made document keeps who made it as an id: say the name
        const { data } = await supabase.rpc('nv_doc_makers', { p_booking: bookingDbId })
        const name = new Map(((data as { id: string; name: string | null }[] | null) ?? []).map((p) => [p.id, p.name]))
        for (const r of out) if (isId(r.who)) r.who = name.get(r.who) ?? 'Staff'
      }
      setRows(out)
      setLoading(false)
      setDropped(isRksCompany() ? new Map() : await droppedOn('booking_id', bookingDbId))
      setRemoved(filing ? await nvRemoved(bookingDbId) : [])
    })()
  }, [bookingDbId, seesAmounts, filing, turn])
  const act = async (run: Promise<string | null>, gone?: string) => {
    setBusy(true); setError('')
    const e = await run
    setBusy(false)
    if (e) { setError(e); return }
    setMoving(null); setTurn((n) => n + 1)
    // the checklist above follows: out of its old place, and read again for the new one
    const st = useDataStore.getState(), bk = st.bookings.find((b) => b.dbId === bookingDbId)
    if (gone) useDataStore.setState((s) => ({ documents: s.documents.filter((d) => d.id !== gone) }))
    if (bk) void st.fetchDocuments(bk.id)
  }
  const takeOff = async (r: Row) => {
    const why = r.doc && await askText(`Why is ${r.type} removed?`, { label: 'Reason', okLabel: 'Remove' })
    if (why && r.doc) await act(nvFileRemove(r.doc.id, why), r.doc.id)
  }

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
              <td className="px-4 py-2.5 text-xs">{r.source}{r.doc && dropped.has(r.doc.id) && <span className="block text-muted" title={dropped.get(r.doc.id)}>{dropped.get(r.doc.id)!.split(' by ')[0]}</span>}</td>
              <td className="px-4 py-2.5 text-xs">{r.type}</td>
              <td className="px-4 py-2.5 text-xs">{r.version || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{r.who || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{fmtDateTime(r.at) || '—'}</td>
              <td className="px-4 py-2.5 text-xs">{r.path ? <button className="text-link hover:underline" onClick={() => void open(r)}>Open</button> : <span className="text-muted">no file</span>}
                {canChange && r.doc && !neverMovedNv(r.doc.type, r.path) && (moving?.id === r.doc.id ? (
                  <span className="mt-1.5 flex flex-wrap items-center gap-2">
                    <Select aria-label={`Move ${r.type} to`} className="!w-56 !py-1 text-xs" value={moving.to} onChange={(e) => setMoving({ id: moving.id, to: e.target.value })}>
                      <option value="">Move to…</option>
                      {NV_PLACES.filter((p) => p !== r.doc!.type).map((p) => <option key={p} value={p}>{p}</option>)}
                    </Select>
                    <Button size="sm" disabled={!moving.to || busy} onClick={() => void act(nvFileMove(moving.id, moving.to), moving.id)}>Move</Button>
                    <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>Cancel</Button>
                  </span>
                ) : (
                  <span className="ml-3 inline-flex gap-3">
                    <button type="button" className="text-link hover:underline" aria-label={`Move ${r.type}`} onClick={() => setMoving({ id: r.doc!.id, to: '' })}>Move</button>
                    <button type="button" className="text-link hover:underline" aria-label={`Remove ${r.type}`} disabled={busy} onClick={() => void takeOff(r)}>Remove</button>
                  </span>
                ))}
              </td>
            </tr>
          ))}
          {!loading && rows.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-muted">No files for this booking yet.</td></tr>}
        </tbody>
      </table>
      {removed.length > 0 && (
        <details className="border-t border-line" data-testid="nv-removed-files">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-heading max-sm:min-h-10">Removed files <span className="text-xs font-normal text-muted">· {removed.length}</span></summary>
          <ul className="divide-y divide-line border-t border-line">
            {removed.filter((r) => seesAmounts || r.doc_type !== 'TDS_LETTER').map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-xs">
                <span className="min-w-0 flex-1 basis-60">
                  <span className="block break-words font-medium text-heading">{r.doc_type}{r.storage_path ? `: ${nvFileName(r.storage_path)}` : ''}</span>
                  <span className="block text-muted">Removed by {r.removed_by ?? 'staff'}, {fmtDateTime(r.removed_at)}: {r.reason}</span>
                </span>
                {canChange && <Button size="sm" className="max-sm:min-h-10" variant="secondary" disabled={busy} onClick={() => void act(nvFileRestore(r.id))}>Put back</Button>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && <p role="alert" className="px-4 py-2 text-xs text-accent-coral">{error}</p>}
    </Card>
  )
}
