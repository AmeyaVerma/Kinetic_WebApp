import { Pill, type PillTone } from '../ui/Pill'
import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Eye, FileText, Globe2, Lock, Trash2, Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { IssueDocumentDialog } from './IssueDocumentDialog'
import { useCurrentUser } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'
import { SLOTS, approveFile, deleteFile, listDraftKinds, listFiles, revisionLabel, setPortalVisible, signedUrl, uploadFiles, type DocFile, type SlotDef } from '../../lib/ffDocs'
import { checklistFor, stateOf, type CheckItem } from '../../lib/docChecklist'
import type { DocKind } from '../../lib/docSpec'
import type { FfShipment } from '../../lib/types'
import { listBlChecks, runBlCheck, type BlCheck } from '../../lib/blReader'
import { useTabEdit } from '../../lib/tabAccess'
import { BlCheckPanel } from './BlCheckPanel'

const size = (n: number | null) => (n === null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** The slots a booking shows: the CAN and the DO request belong to Import bookings, the air waybill to Air, the MSDS to hazardous cargo. */
export const slotsFor = (f: FfShipment) =>
  SLOTS.filter((s) => (!s.importOnly || f.bookingType === 'Import') && (s.key !== 'AWB' || f.mode === 'Air') && (s.key !== 'MSDS' || f.hazmatStatus === 'Haz'))

/** Count for the booking header: checklist documents that are not missing, out of the documents the booking needs (E1.3). */
export function useDocCount(shipmentDbId: string | undefined, f: FfShipment | undefined): { done: number; total: number; reload: () => void } {
  const [files, setFiles] = useState<DocFile[]>([])
  const reload = useCallback(() => {
    if (!shipmentDbId) return
    void listFiles(shipmentDbId).then(setFiles)
  }, [shipmentDbId])
  useEffect(() => { reload() }, [reload])
  // the count covers every row the Documents tab shows (checklist plus the other slots), so the number and the rows agree
  const keys = f ? [...new Set([...checklistFor(f).map((c) => c.slot), ...slotsFor(f).map((s) => s.key)])] : []
  return { done: keys.filter((k) => stateOf(k, files) !== 'Missing').length, total: keys.length, reload }
}

const STATE_TONE: Record<string, PillTone> = { Missing: 'er', Uploaded: 'in', Approved: 'ok' }

/**
 * RKS booking documents (Phase 7). A checklist for this kind of booking (Missing, Uploaded or Approved, each tied to the lifecycle step that
 * needs it), then the other slots. Every upload is a new version; a re-issue marks the older version SUPERSEDED, and it stays viewable.
 * Operations, Documentation and Admin upload; Documentation and Admin generate, approve and decide "Visible to portal"; only an Admin deletes,
 * with a reason (soft delete, audited). The database enforces all of it.
 */
export function RksDocumentsTab({ shipment, onChanged }: { shipment: FfShipment; onChanged?: () => void }) {
  const user = useCurrentUser()
  const role = String(user?.role)
  const canUpload = ['admin', 'ops', 'documentation'].includes(role)
  const canGenerate = ['admin', 'documentation'].includes(role)
  const isAdmin = role === 'admin'
  const [files, setFiles] = useState<DocFile[]>([])
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<string | null>(null)
  const [issuing, setIssuing] = useState<DocKind | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  const [blChecks, setBlChecks] = useState<BlCheck[]>([])
  const docsEdit = useTabEdit('documents')

  const load = useCallback(async () => {
    if (!shipment.dbId) return
    setFiles(await listFiles(shipment.dbId))
    setDrafts(await listDraftKinds(shipment.dbId))
    setBlChecks(await listBlChecks(shipment.dbId))
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  const changed = async () => { await load(); onChanged?.() }

  const upload = async (slot: SlotDef, list: File[]) => {
    if (list.length === 0 || !shipment.dbId) return
    setBusy(slot.key); setMsg('')
    const err = await uploadFiles(shipment.dbId, slot.key, list)
    setBusy('')
    setMsg(err ?? `${list.length} file${list.length === 1 ? '' : 's'} added to ${slot.label}.`)
    // Phase 36: an uploaded HBL/MBL is read and checked against the booking at once
    if (!err && (slot.key === 'HBL' || slot.key === 'MBL')) {
      const newest = (await listFiles(shipment.dbId)).find((x) => x.slot === slot.key && x.status !== 'Superseded')
      if (newest) await checkBl(newest)
    }
    await changed()
  }
  const checkBl = async (f: DocFile) => {
    setBusy(`check-${f.slot}`)
    const r = await runBlCheck(f, shipment)
    setBusy('')
    if (r.error) setMsg(`${f.slot} check: ${r.error}`)
    else if (r.check) setMsg(`${f.slot} check: ${r.check.status === 'ok' ? 'matches the booking.' : r.check.status === 'mismatch' ? 'differences found. Admin, Documentation and the sales owner were alerted.' : r.scanned ? 'this file has no readable text (scanned). Check it by hand and confirm.' : 'some fields could not be read.'}`)
    await load()
  }
  const view = async (f: DocFile, download = false) => {
    // a viewed file opens its tab first (phone browsers block a tab opened after an await)
    const tab = download ? null : window.open('', '_blank')
    const url = await signedUrl(f.storage_path, download ? f.file_name : undefined)
    if (!url) { tab?.close(); setMsg('Could not open that file.'); return }
    { const ext = (f.file_name.split('.').pop() ?? '').toLowerCase(); if (ext === 'pdf') logExport('pdf', f.file_name); else if (ext === 'xlsx' || ext === 'xls') logExport('xlsx', f.file_name); else if (ext === 'docx') logExport('docx', f.file_name); else if (ext === 'csv') logExport('csv', f.file_name) }
    if (download) { const a = document.createElement('a'); a.href = url; a.download = f.file_name; a.click() } else if (tab) { tab.opener = null; tab.location.href = url } else window.open(url, '_blank')
  }
  const remove = async (f: DocFile) => {
    const err = await deleteFile(f.id, reason)
    setMsg(err ?? 'Deleted.')
    if (!err) { setDeleting(null); setReason('') }
    await changed()
  }
  const portal = async (f: DocFile) => { const err = await setPortalVisible(f.id, !f.visible_to_portal); setMsg(err ?? (f.visible_to_portal ? 'Hidden from the portal.' : 'Now visible on the portal.')); await changed() }
  const approve = async (f: DocFile) => { const err = await approveFile(f.id, !f.approved_at); setMsg(err ?? (f.approved_at ? 'Approval removed.' : 'Approved.')); await changed() }

  const checklist = checklistFor(shipment)
  const shown = slotsFor(shipment)
  const inList = new Set(checklist.map((c) => c.slot))
  const other = shown.filter((s) => !inList.has(s.key))
  const needs = new Map<string, CheckItem>(checklist.map((c) => [c.slot, c]))
  const rows: { slot: SlotDef; item?: CheckItem }[] = [
    ...checklist.map((c) => ({ slot: shown.find((s) => s.key === c.slot) ?? SLOTS.find((s) => s.key === c.slot) as SlotDef, item: c })),
    ...other.map((s) => ({ slot: s })),
  ]

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {rows.length > 0 ? `${rows.length - rows.filter((r) => stateOf(r.slot.key, files) === 'Missing').length} of ${rows.length} documents for this ${shipment.bookingType} booking are in. A missing document warns on its step; only the MSDS of hazardous cargo blocks. ` : 'Choose Import or Export on the booking to see its document checklist. '}
        Every upload is a new version; older versions stay listed. PDF, JPG, PNG, DOCX or XLSX, up to 15 MB each, private.
      </p>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}
      <BlCheckPanel checks={blChecks} isImport={shipment.bookingType === 'Import'} isExport={shipment.bookingType === 'Export'} canEdit={docsEdit && canUpload} onChanged={() => void load()} />
      <ul className="divide-y divide-line rounded-card border border-line">
        {rows.map(({ slot, item }) => {
          const mine = files.filter((x) => x.slot === slot.key)
          const live = mine.filter((x) => x.status !== 'Superseded')
          const latest = live[0]
          const expanded = open === slot.key
          const state = item ? stateOf(slot.key, files) : latest ? (latest.approved_at ? 'Approved' : 'Uploaded') : 'Missing'
          const issued = live.find((x) => x.kind === 'issued')
          const draftAt = drafts[slot.key]
          return (
            <li key={slot.key} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setOpen(expanded ? null : slot.key)} className="text-muted" aria-label="Show versions">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
                <FileText size={15} className="text-muted" />
                <div className="min-w-[10rem]">
                  <p className="text-sm font-medium text-heading">{slot.label}</p>
                  {item && <p className="text-[11px] text-muted">Needed for: {item.step}{item.blocks ? ' · blocks this step' : ''}</p>}
                </div>
                <Pill tone={STATE_TONE[state] ?? 'nu'}>{state === 'Missing' && item?.blocks ? 'Missing · blocks' : state}</Pill>
                {latest && <span className="text-[11px] text-muted">{latest.kind === 'issued' ? `Issued v${(latest.revision ?? 0) + 1}` : `v${latest.version}`}</span>}
                {issued?.doc_number && <span className="font-mono text-[11px] text-muted">{issued.doc_number}</span>}
                {draftAt && <span className="rounded-badge bg-was px-2 py-0.5 text-[11px] font-semibold text-wa" title={`Saved ${fmtDateTime(draftAt)}`}>Draft saved</span>}
                {slot.internal && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] text-muted">Internal</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest)}><Eye size={13} /> View</Button>}
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest, true)}><Download size={13} /> Download</Button>}
                  {canUpload && (
                    <>
                      <input ref={(el) => { inputs.current[slot.key] = el }} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void upload(slot, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                      <Button size="sm" variant="secondary" disabled={busy === slot.key} onClick={() => inputs.current[slot.key]?.click()}><Upload size={13} /> {busy === slot.key ? 'Uploading…' : 'Upload'}</Button>
                    </>
                  )}
                  {latest && canUpload && (slot.key === 'HBL' || slot.key === 'MBL') && <Button size="sm" variant="ghost" disabled={busy === `check-${slot.key}`} onClick={() => void checkBl(latest)} title="Read this BL and compare it with the booking">{busy === `check-${slot.key}` ? 'Checking…' : 'Check BL'}</Button>}
                  {slot.generate && canGenerate && <Button size="sm" onClick={() => setIssuing(slot.generate as DocKind)}>{issued ? 'Re-issue' : draftAt ? 'Open draft' : 'Generate'}</Button>}
                </div>
              </div>

              {expanded && (
                <div className="mt-3 space-y-1.5 rounded-btn bg-surface-2/40 p-3">
                  {mine.length === 0 && <p className="text-xs text-muted">Nothing here yet.</p>}
                  {mine.map((v) => (
                    <div key={v.id} className={`flex flex-wrap items-center gap-2 text-[12px] ${v.status === 'Superseded' ? 'opacity-70' : ''}`}>
                      <span className="w-8 font-mono text-muted">v{v.kind === 'issued' ? (v.revision ?? 0) + 1 : v.version}</span>
                      <span className="min-w-0 flex-1 truncate text-body">
                        {v.kind === 'issued' ? <><Lock size={11} className="mr-1 inline text-muted" />{v.doc_number} · {revisionLabel(v.revision ?? 0)} · </> : null}{v.file_name}
                        <span className="text-muted"> · {size(v.size_bytes)} · {v.uploaded_by_name ?? '—'} · {fmtDateTime(v.uploaded_at)}</span>
                      </span>
                      {shipment.reusedAt && v.uploaded_at < shipment.reusedAt && <span className="rounded-badge bg-was px-1.5 py-px text-[10px] font-semibold text-wa">OLD SHIPMENT</span>}
                      {v.status === 'Superseded' && <span className="rounded-badge bg-surface-2 px-1.5 py-px text-[10px] font-semibold text-muted">SUPERSEDED</span>}
                      {v.approved_at && <span className="text-[10px] text-ok" title={`${v.approved_by_name ?? ''} ${fmtDateTime(v.approved_at)}`}>Approved</span>}
                      {v.visible_to_portal && <span className="inline-flex items-center gap-0.5 text-[10px] text-link"><Globe2 size={10} /> On portal</span>}
                      <Button size="sm" variant="ghost" onClick={() => void view(v)}>View</Button>
                      <Button size="sm" variant="ghost" onClick={() => void view(v, true)}>Download</Button>
                      {canGenerate && v.status !== 'Superseded' && <Button size="sm" variant="ghost" onClick={() => void approve(v)}>{v.approved_at ? 'Unapprove' : 'Approve'}</Button>}
                      {canGenerate && v.status !== 'Superseded' && slot.key !== 'JOB_ORDER' && <Button size="sm" variant="ghost" onClick={() => void portal(v)} title="Internal documents such as costing never show on the portal">{v.visible_to_portal ? 'Hide from portal' : 'Show on portal'}</Button>}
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
      {needs.size === 0 && <span className="hidden" />}
      {!canUpload && <p className="text-[11px] text-muted">Read-only for your role. Operations, Documentation and Admin upload documents.</p>}
      {issuing && <IssueDocumentDialog kind={issuing} shipment={shipment} onClose={() => setIssuing(null)} onIssued={() => void changed()} />}
    </div>
  )
}
