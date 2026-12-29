import { useEffect, useRef, useState } from 'react'
import { Download, Trash2, Upload } from 'lucide-react'
import { askForSale } from '../finance/SaleDuePrompt'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { useFilingAsk } from './FilingAsk'
import { useFeature } from '../../lib/features'
import { neverMoved } from '../../lib/docFiles'
import { useAccess } from '../../lib/access'
import { useCurrentUser } from '../../store/useAuthStore'
import { mayTakeOff } from '../../lib/docFiling'
import { fmtDateTime } from '../../lib/dates'
import { mayUploadOnStep } from '../../lib/bookingLock'
import { deleteFile, fileTitle, signedUrl, slotLabel, uploadMany, uploadSaid, uploadStepFiles, type DocFile, type SlotKey } from '../../lib/ffDocs'

const ACCEPT = '.pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const STEP_KEY = '__step__'
/** One freight invoice per booking from the line and one to the customer; local ones can be many (Siddharth, 23 Dec; SQL 2920 and 2960 refuse a second one). */
const ONE_FILE = new Set(['LINE_FREIGHT_INV', 'CUST_FREIGHT_INV'])

/**
 * R5e: the documents of an upload step. They are the same rows as on the Documents tab (one shared store): a file added here shows there with the
 * same name, uploader, time and version, and the other way round. Adding a file sets the step's date to today when it has none (the database does
 * that); the date is still chosen on the step.
 * 1018 (RKS, Ameya 14 Dec): every file of a slot is listed, not only the latest, and more can be added at once. With stepCode, the step also keeps
 * its own files (Step file), any number of them, on every step except Close shipment and Draft pushed to Zoho Books.
 * 17 Dec (Ameya, RKS Invoicing and close): with canRemove each file also has Download and Remove (Remove asks once).
 */
export function LifecycleStepFiles({ ffId, bookingType, slots, files, canUpload, shut = false, onChanged, stepCode, canRemove = false, stepLabel = 'Files' }: {
  ffId: string; bookingType: string | null; slots: string[]; files: DocFile[]; canUpload: boolean; /** closed, for this person: only a late line invoice, payment advice or TDS declaration, from Accounts */ shut?: boolean; onChanged: () => void; stepCode?: string
  canRemove?: boolean; stepLabel?: string
}) {
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [notes, setNotes] = useState<string[]>([]) // F61: what the reader noticed on a line invoice
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  const filing = useFeature('file_rules'), [never, setNever] = useState<Record<string, string>>({}), access = useAccess(), me = useCurrentUser()
  useEffect(() => { void neverMoved(ffId).then(setNever) }, [ffId, files, filing]) // SQL 3676
  const mayRemove = (f: DocFile) => !never[f.id] && (!filing || mayTakeOff(f, { id: me?.id, admin: String(me?.role) === 'admin', accounts: access.can('acc.receipts.use'), remove: access.can('rb.documents.remove.use') }))
  const rights = { upload: access.can('rb.documents.upload.use'), invoices: access.can('rb.lifecycle.invoice_steps.use'), accounts: access.can('acc.receipts.use'), locked: shut }
  const mayAdd = (key: string) => canUpload && (key === STEP_KEY ? !shut && (rights.upload || access.can('rb.lifecycle.step_files.use')) : mayUploadOnStep(key, rights))
  const { start: askFirst, panel: filingAsk } = useFilingAsk(ffId)
  const upload = async (key: string, list: File[]) => {
    if (key === STEP_KEY) return uploadTo(key, list)
    if (list.length) await askFirst(list.map((file) => ({ file, slot: key as SlotKey })), (chosen) => void (async () => { for (const k of new Set(chosen.map((c) => c.slot))) await uploadTo(k, chosen.filter((c) => c.slot === k).map((c) => c.file)) })())
  }
  const uploadTo = async (key: string, list: File[]) => {
    if (list.length === 0) return
    setBusy(key); setErr(''); setNotes([])
    if (key === STEP_KEY && stepCode) { const e = await uploadStepFiles(ffId, stepCode, list); setBusy(''); if (e) setErr(e); onChanged(); return }
    const r = await uploadMany(ffId, key as SlotKey, list, (n) => setNotes((was) => [...was, ...n])), e = uploadSaid(r)
    setBusy('')
    if (e) setErr(e)
    if (r.done.length && (key === 'LINE_LOCAL_INV' || key === 'LINE_FREIGHT_INV')) {
      window.dispatchEvent(new Event('purchase-docs-changed'))
      // on a closed booking a sales invoice cannot be made, so the pop-up that offers one does not open
      if (shut) setNotes((was) => [...was, 'Added. The booking stays closed: if the customer is to be billed for this, ask an Admin to open it.'])
      else askForSale({ ffId, kind: key === 'LINE_LOCAL_INV' ? 'local' : 'freight', files: r.done.length })
    }
    onChanged()
  }
  const open = async (f: DocFile) => {
    const tab = window.open('', '_blank')
    const url = await signedUrl(f.storage_path)
    if (!url) { tab?.close(); setErr('Could not open that file.'); return }
    if (tab) { tab.opener = null; tab.location.href = url }
  }
  const download = async (f: DocFile) => {
    const original = (f.payload as { original_name?: string } | null)?.original_name
    const url = await signedUrl(f.storage_path, original || f.file_name)
    if (!url) { setErr('Could not download that file.'); return }
    const a = document.createElement('a'); a.href = url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove()
  }
  const [confirm, setConfirm] = useState<string | null>(null)
  const remove = async (f: DocFile) => {
    // F137, RKS: a file goes only with a reason (SQL 3400), and stays under Removed files on Documents
    const why = filing ? await askText(`Why is ${fileTitle(f)} removed?`, { label: 'Reason', okLabel: 'Remove' }) : 'Removed from the lifecycle step'
    if (!why) return
    setBusy(f.id); setErr('')
    const e = await deleteFile(f.id, why)
    setBusy(''); setConfirm(null)
    if (e) setErr(e)
    onChanged()
  }
  const stepFiles = stepCode ? files.filter((f) => f.slot === 'STEP_FILE' && f.status !== 'Superseded' && (f.payload as { step_code?: string } | null)?.step_code === stepCode) : []
  // each file on its own line, by the name it was uploaded with (Siddharth, 23 Dec: every file must be visible)
  const row = (key: string, label: string, live: DocFile[], empty: string) => (
    <div key={key} className={`flex gap-x-2 gap-y-1 text-[11px] text-muted ${live.length > 1 ? 'flex-col items-start' : 'flex-wrap items-center'}`}>
      <span className="font-medium text-body">{label}{live.length > 1 ? ` (${live.length} files)` : ''}:</span>
      {live.length === 0 && <span className={key === STEP_KEY ? '' : 'text-wa'}>{empty}</span>}
      {live.map((f) => (
        <span key={f.id} className="inline-flex flex-wrap items-center gap-1">
          <button type="button" className="text-link hover:underline" title={f.file_name} onClick={() => void open(f)}>{fileTitle(f)}</button>
          <span>({f.uploaded_by_name ?? '—'} · {fmtDateTime(f.uploaded_at)})</span>
          {canRemove && (
            <>
              <button type="button" className="text-muted hover:text-body" title={`Download ${f.file_name}`} aria-label={`Download ${f.file_name}`} onClick={() => void download(f)}>
                <Download size={12} aria-hidden="true" />
              </button>
              {canUpload && !shut && f.kind === 'upload' && mayRemove(f) && (confirm === f.id ? (
                <span className="inline-flex items-center gap-1">
                  <button type="button" className="font-semibold text-accent-coral hover:underline" disabled={busy === f.id} onClick={() => void remove(f)}>{busy === f.id ? 'Removing…' : 'Remove'}</button>
                  <button type="button" className="hover:underline" onClick={() => setConfirm(null)}>Keep</button>
                </span>
              ) : (
                <button type="button" className="text-muted hover:text-accent-coral" title={`Remove ${f.file_name}`} aria-label={`Remove ${f.file_name}`} onClick={() => (filing ? void remove(f) : setConfirm(f.id))}>
                  <Trash2 size={12} aria-hidden="true" />
                </button>
              ))}
            </>
          )}
        </span>
      ))}
      {mayAdd(key) && ONE_FILE.has(key) && live.length > 0 && <span>Only one is allowed. {live.some((f) => never[f.id]) ? 'Take a wrong one off under purchase invoices on Invoicing.' : canRemove && !shut ? 'Remove it to upload another.' : ''}</span>}
      {mayAdd(key) && !(ONE_FILE.has(key) && live.length > 0) && (
        <>
          <input ref={(el) => { inputs.current[key] = el }} type="file" multiple={!ONE_FILE.has(key)} className="hidden" accept={ACCEPT}
            onChange={(e) => { void upload(key, Array.from(e.target.files ?? [])); e.target.value = '' }} />
          <Button size="sm" variant="ghost" disabled={busy === key} aria-label={`${busy === key ? 'Uploading…' : live.length ? 'Add files' : 'Upload files'}: ${label}`} onClick={() => inputs.current[key]?.click()}>
            <Upload size={12} /> {busy === key ? 'Uploading…' : live.length ? 'Add files' : 'Upload files'}
          </Button>
        </>
      )}
    </div>
  )
  return (
    <div className="mt-2 space-y-1">
      {slots.map((slot) => row(slot, slotLabel(slot as SlotKey, bookingType), files.filter((f) => f.slot === slot && f.status !== 'Superseded'), 'not uploaded'))}
      {stepCode && (mayAdd(STEP_KEY) || stepFiles.length > 0) && row(STEP_KEY, stepLabel, stepFiles, 'none yet')}
      {filingAsk}
      {err && <p role="alert" className="text-[12px] text-accent-coral">{err}</p>}
      {notes.length > 0 && <ul role="status" className="space-y-0.5 text-[12px] text-wa" data-testid="line-invoice-notes">{notes.map((n) => <li key={n} className={n.startsWith('Added.') ? 'text-text-2' : undefined}>{n}</li>)}</ul>}
    </div>
  )
}
