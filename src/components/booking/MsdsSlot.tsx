import { useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'

/**
 * The Material Safety Data Sheet of a hazardous booking (REQ-073). Documents cannot
 * be issued for a Haz booking until it is uploaded (the database says so in
 * booking_issue_problem). PDF, JPG or PNG up to 10 MB, like every upload.
 */
export function MsdsSlot({ bookingDbId, disabled, missingText, onChanged }: {
  bookingDbId?: string
  disabled?: boolean
  /** Kinetic NVOCC (K-F43): the MSDS no longer holds the CRO back, so the line says what it does hold */
  missingText?: string
  onChanged?: () => void
}) {
  const [path, setPath] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => {
    if (!bookingDbId) return
    void (async () => {
      const { data } = await supabase.from('bookings').select('msds_path').eq('id', bookingDbId).maybeSingle()
      setPath((data as { msds_path?: string | null } | null)?.msds_path ?? null)
    })()
  }, [bookingDbId])

  if (!bookingDbId) return null

  const upload = async (file: File) => {
    setBusy(true)
    setMsg('')
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const p = `${bookingDbId}/msds/${Date.now()}_${safe}`
    const { error: upErr } = await supabase.storage.from('booking-documents').upload(p, file, { contentType: file.type || undefined })
    if (upErr) {
      setBusy(false)
      return setMsg(upErr.message)
    }
    const { error } = await supabase.from('bookings').update({ msds_path: p }).eq('id', bookingDbId)
    setBusy(false)
    if (error) {
      await supabase.storage.from('booking-documents').remove([p])
      return setMsg(error.message)
    }
    setPath(p)
    onChanged?.()
  }

  return (
    <div className="rounded-btn border border-line bg-surface-2/50 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">MSDS (required for hazardous cargo)</p>
      <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
        {path ? <span className="text-primary">Uploaded: {path.split('/').pop()?.replace(/^\d+_/, '')}</span> : <span className="text-accent-orange">{missingText ?? 'Not uploaded. Documents cannot be issued until it is.'}</span>}
        <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-btn border border-line px-2.5 py-1.5 font-medium text-body hover:bg-surface-2 ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
          <Upload size={12} /> {busy ? 'Uploading…' : path ? 'Replace' : 'Upload MSDS'}
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f) }} />
        </label>
        {msg && <span className="text-accent-coral">{msg}</span>}
      </div>
    </div>
  )
}
