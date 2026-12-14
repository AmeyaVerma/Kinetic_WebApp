import { useRef, useState } from 'react'
import { Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { fmtDateTime } from '../../lib/dates'
import { signedUrl, slotLabel, uploadFiles, uploadStepFiles, type DocFile, type SlotKey } from '../../lib/ffDocs'

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const STEP_KEY = '__step__'

/**
 * R5e: the documents of an upload step. They are the same rows as on the Documents tab (one shared store): a file added here shows there with the
 * same name, uploader, time and version, and the other way round. Adding a file sets the step's date to today when it has none (the database does
 * that); the date is still chosen on the step.
 * 1018 (RKS, Ameya 14 Dec): every file of a slot is listed, not only the latest, and more can be added at once. With stepCode, the step also keeps
 * its own files (Step file), any number of them, on every step except Close shipment and Draft pushed to Zoho Books.
 */
export function LifecycleStepFiles({ ffId, bookingType, slots, files, canUpload, onChanged, stepCode }: {
  ffId: string; bookingType: string | null; slots: string[]; files: DocFile[]; canUpload: boolean; onChanged: () => void; stepCode?: string
}) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  const upload = async (key: string, list: File[]) => {
    if (list.length === 0) return
    setBusy(key); setErr('')
    const e = key === STEP_KEY && stepCode ? await uploadStepFiles(ffId, stepCode, list) : await uploadFiles(ffId, key as SlotKey, list)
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
  const stepFiles = stepCode ? files.filter((f) => f.slot === 'STEP_FILE' && f.status !== 'Superseded' && (f.payload as { step_code?: string } | null)?.step_code === stepCode) : []
  const row = (key: string, label: string, live: DocFile[], empty: string) => (
    <div key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
      <span className="font-medium text-body">{label}:</span>
      {live.length === 0 && <span className={key === STEP_KEY ? '' : 'text-wa'}>{empty}</span>}
      {live.map((f) => (
        <span key={f.id} className="inline-flex flex-wrap items-center gap-1">
          <button type="button" className="text-link hover:underline" onClick={() => void open(f)}>{f.file_name}</button>
          <span>({f.uploaded_by_name ?? '—'} · {fmtDateTime(f.uploaded_at)})</span>
        </span>
      ))}
      {canUpload && (
        <>
          <input ref={(el) => { inputs.current[key] = el }} type="file" multiple className="hidden" accept={ACCEPT}
            onChange={(e) => { void upload(key, Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <Button size="sm" variant="ghost" disabled={busy === key} onClick={() => inputs.current[key]?.click()}>
            <Upload size={12} /> {busy === key ? 'Uploading…' : live.length ? 'Add files' : 'Upload files'}
          </Button>
        </>
      )}
    </div>
  )
  return (
    <div className="mt-2 space-y-1">
      {slots.map((slot) => row(slot, slotLabel(slot as SlotKey, bookingType), files.filter((f) => f.slot === slot && f.status !== 'Superseded'), 'not uploaded'))}
      {stepCode && (canUpload || stepFiles.length > 0) && row(STEP_KEY, 'Files', stepFiles, 'none yet')}
      {err && <p className="text-[11px] text-accent-coral">{err}</p>}
    </div>
  )
}
