import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { signedUrl, slotLabel, uploadFiles, type DocFile, type SlotKey } from '../../lib/ffDocs'

/**
 * R5e: the documents of an upload step. They are the same rows as on the Documents tab (one shared store): a file added here shows there with the
 * same name, uploader, time and version, and the other way round. Adding a file sets the step's date to today when it has none (the database does
 * that); the date is still chosen on the step.
 */
export function LifecycleStepFiles({ ffId, bookingType, slots, files, canUpload, onChanged }: { ffId: string; bookingType: string | null; slots: string[]; files: DocFile[]; canUpload: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  const upload = async (slot: string, list: File[]) => {
    if (list.length === 0) return
    setBusy(slot); setErr('')
    const e = await uploadFiles(ffId, slot as SlotKey, list)
    setBusy('')
    if (e) setErr(e)
    onChanged()
  }
  const open = async (f: DocFile) => {
    const tab = window.open('', '_blank')
    const url = await signedUrl(f.storage_path)
    if (!url) { tab?.close(); setErr('Could not open that file.'); return }
    if (tab) { tab.opener = null; tab.location.href = url }
  }
  return (
    <div className="mt-2 space-y-1">
      {slots.map((slot) => {
        const live = files.filter((f) => f.slot === slot && f.status !== 'Superseded')
        const latest = live[0]
        return (
          <div key={slot} className="flex flex-wrap items-center gap-2 text-[11px] text-muted">
            <span className="font-medium text-body">{slotLabel(slot as SlotKey, bookingType)}:</span>
            {latest
              ? <button type="button" className="text-link hover:underline" onClick={() => void open(latest)}>{latest.file_name}</button>
              : <span className="text-wa">not uploaded</span>}
            {latest && <span>v{latest.kind === 'issued' ? (latest.revision ?? 0) + 1 : latest.version} · {latest.uploaded_by_name ?? '—'} · {fmtDateTime(latest.uploaded_at)}</span>}
            {canUpload && (
              <>
                <input ref={(el) => { inputs.current[slot] = el }} type="file" multiple className="hidden"
                  accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={(e) => { void upload(slot, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                <Button size="sm" variant="ghost" disabled={busy === slot} onClick={() => inputs.current[slot]?.click()}><Upload size={12} /> {busy === slot ? 'Uploading…' : latest ? 'New version' : 'Upload'}</Button>
              </>
            )}
          </div>
        )
      })}
      {err && <p className="text-[11px] text-accent-coral">{err}</p>}
    </div>
  )
}
