import { useCallback, useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { Field, Select } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import type { PortalBooking } from '../../lib/portal'
import { UPLOAD_TYPES, UPLOAD_LABEL } from '../../lib/documentTypes'

interface Row {
  id: string
  booking_id: string
  doc_type: string
  version: number
  file_name: string
  status: 'Submitted' | 'Accepted' | 'Rejected'
  reject_reason: string | null
  created_at: string
}

const TONE: Record<Row['status'], BadgeTone> = { Submitted: 'attention', Accepted: 'success', Rejected: 'danger' }

/**
 * Documents a customer or agent sends us for a shipment: commercial invoice,
 * packing list, shipping instruction, KYC. Each upload keeps its type, a
 * version number and who sent it; uploading the same type again becomes the
 * next version, never an overwrite. Staff accept or reject each one, and a
 * rejection carries a reason shown here. These are separate from the
 * documents Kinetic releases to the customer.
 */
export function CustomerUploads({
  userId,
  bookings,
}: {
  userId: string
  bookings: PortalBooking[]
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [bookingId, setBookingId] = useState('')
  const [docType, setDocType] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('customer_uploads')
      .select('id, booking_id, doc_type, version, file_name, status, reject_reason, created_at')
      .order('created_at', { ascending: false })
    setRows((data as Row[]) ?? [])
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const refOf = (id: string) => bookings.find((b) => b.id === id)?.bookingRef ?? '—'

  const submit = async () => {
    if (!bookingId || !docType || !file) return
    setError(null)
    setNote(null)
    setBusy(true)
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const path = `${bookingId}/customer/${Date.now()}_${safe}`
    const { error: upErr } = await supabase.storage
      .from('booking-documents')
      .upload(path, file, { contentType: file.type || undefined })
    if (upErr) {
      setBusy(false)
      setError(upErr.message)
      return
    }
    const { error: err } = await supabase.from('customer_uploads').insert({
      booking_id: bookingId,
      uploader_user: userId,
      doc_type: docType,
      file_path: path,
      file_name: file.name,
    })
    setBusy(false)
    if (err) {
      setError(err.message)
      return
    }
    setFile(null)
    setDocType('')
    setNote('Uploaded. Kinetic will review it.')
    await load()
  }

  return (
    <div className="mt-5 space-y-5">
      <Card className="space-y-3 p-5">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold">
          <Upload size={16} className="text-primary" /> Send a document
        </h3>
        <p className="text-xs text-muted">
          Uploading the same kind of document again adds a new version; nothing is overwritten.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Shipment">
            <Select value={bookingId} onChange={(e) => setBookingId(e.target.value)}>
              <option value="">Choose a shipment…</option>
              {bookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bookingRef} · {b.pol || '—'} → {b.pod || '—'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Document">
            <Select value={docType} onChange={(e) => setDocType(e.target.value)}>
              <option value="">Choose a document…</option>
              {UPLOAD_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </Select>
          </Field>
          <input type="file" className="text-[11px]" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <Button size="sm" disabled={!bookingId || !docType || !file || busy} onClick={() => void submit()}>
            {busy ? 'Uploading…' : 'Upload'}
          </Button>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {note && <p className="text-sm text-primary">{note}</p>}
      </Card>

      <Card className="space-y-3 p-5">
        <h3 className="text-[15px] font-semibold">What you have sent</h3>
        {rows.length === 0 && <p className="text-sm text-muted">Nothing yet.</p>}
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={TONE[r.status]} label={r.status} />
              <span className="font-medium">{UPLOAD_LABEL[r.doc_type] ?? r.doc_type}</span>
              <span className="font-mono text-[11px] text-muted">v{r.version}</span>
              <span className="font-mono text-xs">{refOf(r.booking_id)}</span>
              <span className="text-xs text-muted">{r.file_name}</span>
              {r.reject_reason && <span className="text-xs text-red-600">Rejected: {r.reject_reason}</span>}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
