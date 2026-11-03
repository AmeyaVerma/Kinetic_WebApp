import { useCallback, useEffect, useState } from 'react'
import { Check, X, Paperclip } from 'lucide-react'
import { Button } from '../ui/Button'
import { Badge, type BadgeTone } from '../ui/Badge'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { UPLOAD_LABEL } from '../../lib/documentTypes'

interface Row {
  id: string
  doc_type: string
  version: number
  file_path: string
  file_name: string
  uploader_name: string | null
  status: 'Submitted' | 'Accepted' | 'Rejected'
  reject_reason: string | null
  created_at: string
}

const TONE: Record<Row['status'], BadgeTone> = { Submitted: 'attention', Accepted: 'success', Rejected: 'danger' }

/** Staff review of what a customer or agent uploaded on this booking. */
export function CustomerUploadsPanel({ bookingDbId }: { bookingDbId: string | undefined }) {
  const [rows, setRows] = useState<Row[]>([])
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!bookingDbId) return
    const { data } = await supabase
      .from('customer_uploads')
      .select('id, doc_type, version, file_path, file_name, uploader_name, status, reject_reason, created_at')
      .eq('booking_id', bookingDbId)
      .order('created_at', { ascending: false })
    setRows((data as Row[]) ?? [])
  }, [bookingDbId])

  useEffect(() => {
    void load()
  }, [load])

  const view = async (path: string) => {
    const { data } = await supabase.storage.from('booking-documents').createSignedUrl(path, 60)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank', 'noopener')
    else setError('Could not open that file.')
  }

  const decide = async (id: string, accept: boolean) => {
    setBusy(id)
    setError(null)
    const { error: err } = await supabase.rpc('decide_customer_upload', {
      p_id: id,
      p_accept: accept,
      p_reason: accept ? null : reasons[id] ?? '',
    })
    setBusy(null)
    if (err) setError(err.message)
    await load()
  }

  if (!bookingDbId || rows.length === 0) return null

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        <Paperclip size={16} className="text-primary" /> Documents from the customer
      </h3>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-line px-3 py-2 text-sm">
            <Badge tone={TONE[r.status]} label={r.status} />
            <span className="font-medium">{UPLOAD_LABEL[r.doc_type] ?? r.doc_type}</span>
            <span className="font-mono text-[11px] text-muted">v{r.version}</span>
            <button className="text-xs text-link hover:underline" onClick={() => void view(r.file_path)}>
              {r.file_name}
            </button>
            <span className="text-[11px] text-muted">
              {r.uploader_name} · {new Date(r.created_at).toLocaleDateString('en-GB')}
            </span>
            {r.reject_reason && <span className="text-xs text-red-600">Rejected: {r.reject_reason}</span>}
            {r.status === 'Submitted' && (
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <Button size="sm" disabled={busy === r.id} onClick={() => void decide(r.id, true)}>
                  <Check size={13} /> Accept
                </Button>
                <span className="w-44">
                  <TextInput
                    placeholder="Reason if rejecting"
                    value={reasons[r.id] ?? ''}
                    onChange={(e) => setReasons((x) => ({ ...x, [r.id]: e.target.value }))}
                  />
                </span>
                <Button size="sm" variant="ghost" disabled={busy === r.id} onClick={() => void decide(r.id, false)}>
                  <X size={13} /> Reject
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
