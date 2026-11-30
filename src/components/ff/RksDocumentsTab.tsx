import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Eye, FileText, Lock, Trash2, Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { IssueDocumentDialog } from './IssueDocumentDialog'
import { useCurrentUser } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'
import { SLOTS, deleteFile, listFiles, revisionLabel, signedUrl, uploadFiles, type DocFile, type SlotDef } from '../../lib/ffDocs'
import type { FfShipment } from '../../lib/types'

const size = (n: number | null) => (n === null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** The slots a booking shows: all ten, except the CAN which belongs to Import bookings only. */
export const slotsFor = (f: FfShipment) => SLOTS.filter((s) => !s.importOnly || f.bookingType === 'Import')

/** Count for the booking header: slots with at least one file, out of the slots shown. */
export function useDocCount(shipmentDbId: string | undefined, f: FfShipment | undefined): { done: number; total: number; reload: () => void } {
  const [slots, setSlots] = useState<Set<string>>(new Set())
  const reload = useCallback(() => {
    if (!shipmentDbId) return
    void listFiles(shipmentDbId).then((rows) => setSlots(new Set(rows.map((r) => r.slot))))
  }, [shipmentDbId])
  useEffect(() => { reload() }, [reload])
  const shown = f ? slotsFor(f) : []
  return { done: shown.filter((s) => slots.has(s.key)).length, total: shown.length, reload }
}

/**
 * RKS booking documents: ten slots. Every upload is a new version (nothing is overwritten), each with who and when, and View and
 * Download through short-lived signed links (a file is readable only inside its own company). Operations, Documentation and Admin
 * upload; Documentation and Admin generate the CAN and the Freight Certificate; only an Admin deletes, with a reason, and it is
 * a soft delete kept in the audit log. The database enforces all of it.
 */
export function RksDocumentsTab({ shipment, onChanged }: { shipment: FfShipment; onChanged?: () => void }) {
  const user = useCurrentUser()
  const role = String(user?.role)
  const canUpload = ['admin', 'ops', 'documentation'].includes(role)
  const canGenerate = ['admin', 'documentation'].includes(role)
  const isAdmin = role === 'admin'
  const [files, setFiles] = useState<DocFile[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [issuing, setIssuing] = useState<'CAN' | 'FREIGHT_CERT' | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})

  const load = useCallback(async () => { if (shipment.dbId) setFiles(await listFiles(shipment.dbId)) }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  const changed = async () => { await load(); onChanged?.() }

  const upload = async (slot: SlotDef, list: File[]) => {
    if (list.length === 0 || !shipment.dbId) return
    setBusy(slot.key); setMsg('')
    const err = await uploadFiles(shipment.dbId, slot.key, list)
    setBusy('')
    setMsg(err ?? `${list.length} file${list.length === 1 ? '' : 's'} added to ${slot.label}.`)
    await changed()
  }
  const view = async (f: DocFile, download = false) => {
    const url = await signedUrl(f.storage_path, download ? f.file_name : undefined)
    if (!url) { setMsg('Could not open that file.'); return }
    { const ext = (f.file_name.split('.').pop() ?? '').toLowerCase(); if (ext === 'pdf') logExport('pdf', f.file_name); else if (ext === 'xlsx' || ext === 'xls') logExport('xlsx', f.file_name); else if (ext === 'csv') logExport('csv', f.file_name) }
    if (download) { const a = document.createElement('a'); a.href = url; a.download = f.file_name; a.click() } else window.open(url, '_blank')
  }
  const remove = async (f: DocFile) => {
    const err = await deleteFile(f.id, reason)
    setMsg(err ?? 'Deleted.')
    if (!err) { setDeleting(null); setReason('') }
    await changed()
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">{slotsFor(shipment).length} document slots{slotsFor(shipment).length < 10 ? ' (the CAN belongs to Import bookings only)' : ''}. Every upload is a new version; older versions stay listed. PDF, JPG or PNG, up to 20 MB each.</p>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}
      <ul className="divide-y divide-line rounded-card border border-line">
        {slotsFor(shipment).map((slot) => {
          const mine = files.filter((x) => x.slot === slot.key)
          const latest = mine[0]
          const expanded = open === slot.key
          const status = !latest ? 'Missing' : latest.kind === 'issued' ? `Issued (v${latest.version})` : `Uploaded (v${latest.version})`
          const issued = mine.find((x) => x.kind === 'issued')
          return (
            <li key={slot.key} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setOpen(expanded ? null : slot.key)} className="text-muted" aria-label="Show versions">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
                <FileText size={15} className="text-muted" />
                <p className="min-w-[9rem] text-sm font-medium text-heading">{slot.label}</p>
                <span className={`rounded-badge px-2 py-0.5 text-[11px] font-semibold ${!latest ? 'bg-[#FEE2E2] text-[#B91C1C]' : latest.kind === 'issued' ? 'bg-[#DBEAFE] text-[#1D4ED8]' : 'bg-[#DCFCE7] text-[#15803D]'}`}>{status}</span>
                {issued?.doc_number && <span className="font-mono text-[11px] text-muted">{issued.doc_number} · {revisionLabel(issued.revision ?? 0)}</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest)}><Eye size={13} /> View</Button>}
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest, true)}><Download size={13} /> Download</Button>}
                  {canUpload && (
                    <>
                      <input ref={(el) => { inputs.current[slot.key] = el }} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="hidden" onChange={(e) => { void upload(slot, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                      <Button size="sm" variant="secondary" disabled={busy === slot.key} onClick={() => inputs.current[slot.key]?.click()}><Upload size={13} /> {busy === slot.key ? 'Uploading…' : 'Upload'}</Button>
                    </>
                  )}
                  {slot.generate && canGenerate && <Button size="sm" onClick={() => setIssuing(slot.generate as 'CAN' | 'FREIGHT_CERT')}>{issued ? 'Revise' : 'Generate'}</Button>}
                </div>
              </div>

              {expanded && (
                <div className="mt-3 space-y-1.5 rounded-btn bg-surface-2/40 p-3">
                  {mine.length === 0 && <p className="text-xs text-muted">Nothing uploaded yet.</p>}
                  {mine.map((v) => (
                    <div key={v.id} className="flex flex-wrap items-center gap-2 text-[12px]">
                      <span className="w-8 font-mono text-muted">v{v.version}</span>
                      <span className="min-w-0 flex-1 truncate text-body">
                        {v.kind === 'issued' ? <><Lock size={11} className="mr-1 inline text-muted" />{v.doc_number} · {revisionLabel(v.revision ?? 0)} · </> : null}{v.file_name}
                        <span className="text-muted"> · {size(v.size_bytes)} · {v.uploaded_by_name ?? '—'} · {fmtDateTime(v.uploaded_at)}</span>
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => void view(v)}>View</Button>
                      <Button size="sm" variant="ghost" onClick={() => void view(v, true)}>Download</Button>
                      {isAdmin && deleting !== v.id && <button type="button" onClick={() => { setDeleting(v.id); setReason('') }} className="text-muted hover:text-accent-coral" title="Delete (Admin, with a reason)"><Trash2 size={13} /></button>}
                      {deleting === v.id && (
                        <span className="flex w-full items-center gap-2">
                          <TextInput className="!py-1 text-[12px]" placeholder="Reason for deleting (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
                          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void remove(v)}>Delete</Button>
                          <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {!canUpload && <p className="text-[11px] text-muted">Read-only for your role. Operations, Documentation and Admin upload documents.</p>}
      {issuing && <IssueDocumentDialog kind={issuing} shipment={shipment} onClose={() => setIssuing(null)} onIssued={() => void changed()} />}
    </div>
  )
}
