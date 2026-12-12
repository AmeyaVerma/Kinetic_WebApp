import { Pill, type PillTone } from '../ui/Pill'
import { BookingPack } from './BookingPack'
import { supabase } from '../../lib/supabaseClient'
import { SiBlCompare } from './SiBlCompare'
import { useCurrentUser } from '../../store/useAuthStore'
import { logExport } from '../../lib/exportLog'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Download, Eye, FileText, Globe2, Lock, Trash2, Upload } from 'lucide-react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { IssueDocumentDialog } from './IssueDocumentDialog'
import { fmtDateTime } from '../../lib/dates'
import { SLOTS, slotLabel, approveFile, deleteFile, listDraftKinds, listFiles, revisionLabel, setPortalVisible, signedUrl, uploadFiles, type DocFile, type SlotDef } from '../../lib/ffDocs'
import { checklistFor, docCounts, stateOf, type CheckItem } from '../../lib/docChecklist'
import type { DocKind } from '../../lib/docSpec'
import type { FfShipment } from '../../lib/types'
import { listBlChecks, runBlCheck, type BlCheck } from '../../lib/blReader'
import { useAccess } from '../../lib/access'
import { BlCheckPanel } from './BlCheckPanel'
import { hideHblDraftFromPortal, sendHblDraftToPortal } from '../../lib/hblDraftReview'

const size = (n: number | null) => (n === null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** Counts for the booking tab label and header: "Mandatory 2/4 · All 9/13" (R5e). Files of the old slots (job order, DO request) are not counted. */
export function useDocCount(shipmentDbId: string | undefined, f: FfShipment | undefined): { done: number; total: number; mandDone: number; mandTotal: number; reload: () => void } {
  const [files, setFiles] = useState<DocFile[]>([])
  const reload = useCallback(() => {
    if (!shipmentDbId) return
    void listFiles(shipmentDbId).then(setFiles)
  }, [shipmentDbId])
  useEffect(() => { reload() }, [reload])
  const c = f ? docCounts(checklistFor(f), files) : { done: 0, total: 0, mandDone: 0, mandTotal: 0 }
  return { ...c, reload }
}

const STATE_TONE: Record<string, PillTone> = { Missing: 'er', Uploaded: 'in', Approved: 'ok' }

/**
 * RKS booking documents (Phase 7). A checklist for this kind of booking (Missing, Uploaded or Approved, each tied to the lifecycle step that
 * needs it), then the other slots. Every upload is a new version; a re-issue marks the older version SUPERSEDED, and it stays viewable.
 * Operations, Documentation and Admin upload; Documentation and Admin generate, approve and decide "Visible to portal"; only an Admin deletes,
 * with a reason (soft delete, audited). The database enforces all of it.
 */
export function RksDocumentsTab({ shipment, onChanged }: { shipment: FfShipment; onChanged?: () => void }) {
  const access = useAccess()
  const realAdmin = String(useCurrentUser()?.role) === 'admin'
  const canUpload = access.can('rb.documents.upload.use')
  const canGenerate = access.can('rb.documents.generate.use')
  const canApprove = access.can('rb.documents.approve_file.use')
  const canPortal = access.can('rb.documents.share_portal.use')
  const isAdmin = access.can('rb.documents.remove.use')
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
  const [cmp, setCmp] = useState<string | null>(null)
  const docsEdit = access.can('rb.documents.use')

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
  const portal = async (f: DocFile) => {
    // W3: an HBL draft goes to the customer for approval, so it uses the same send and take back as the card above (review kept, 0650)
    if (f.slot === 'HBL_DRAFT') { const r = f.visible_to_portal ? await hideHblDraftFromPortal(f.id) : await sendHblDraftToPortal(f.id); setMsg(r.message); await changed(); return }
    const err = await setPortalVisible(f.id, !f.visible_to_portal); setMsg(err ?? (f.visible_to_portal ? 'Hidden from the portal.' : 'Now visible on the portal.')); await changed()
  }
  // Siddharth 11 Dec: the SI-against-HBL check runs on imports too. When an HBL draft has been compared with the SI and approved, the step "SI checked against HBL draft" ticks itself (imports and exports; the removed import steps are not brought back).
  const tickSiCheck = async (slotKey: string) => {
    if (slotKey !== 'HBL_DRAFT' || !shipment.dbId) return
    const { data } = await supabase.rpc('ff_steps_for', { p_ff: shipment.dbId })
    const st = ((data as { id: string; code: string | null }[]) ?? []).find((x) => x.code === 'imp_si_check' || x.code === 'exp_si_check')
    if (!st) return
    const { error } = await supabase.rpc('tick_ff_step', { p_ff: shipment.dbId, p_step: st.id, p_date: new Date().toISOString().slice(0, 10), p_note: 'Compared with the SI and approved' })
    if (!error) setMsg('The step "SI checked against HBL draft" is ticked.')
  }
  const approve = async (f: DocFile) => { const err = await approveFile(f.id, !f.approved_at); setMsg(err ?? (f.approved_at ? 'Approval removed.' : 'Approved.')); await changed() }

  // 75: Generate stays off, with one line saying why, until the document can be made
  const generateHint = (kind: DocKind | undefined): string | null => {
    const have = (k: string) => files.some((x) => x.slot === k && x.status !== 'Superseded')
    if (kind === 'CAN') {
      const need = [!have('MBL') && 'MBL', !have('HBL') && 'HBL', !have('CI_PL') && 'Invoice + packing list', !shipment.podEta && 'POD ETA', !shipment.destination && 'POD'].filter(Boolean)
      return need.length ? `Generate opens once these are in: ${need.join(', ')}.` : null
    }
    if (kind === 'FREIGHT_CERT') {
      const need = [!(shipment.hblNo || shipment.mblNo) && 'MBL or HBL no.', !(shipment.numberOfContainers ?? 0) && 'at least one container'].filter(Boolean)
      return need.length ? `Generate opens once these are in: ${need.join(', ')}.` : null
    }
    return null
  }
  const checklist = checklistFor(shipment)
  const listed = new Set<string>(checklist.map((c) => c.slot))
  const counts = docCounts(checklist, files)
  const defOf = (key: string) => SLOTS.find((x) => x.key === key) as SlotDef
  // A25: an HBL draft is compared with the SI; an MBL draft with the HBL (final if there is one, else its draft)
  const liveOf = (k: string) => files.find((x) => x.slot === k && x.status !== 'Superseded')
  const compareSource = (slot: string): { file: DocFile; label: string } | null => {
    if (slot === 'HBL_DRAFT') { const f = liveOf('SI'); return f ? { file: f, label: 'SI' } : null }
    if (slot === 'MBL_DRAFT') { const f = liveOf('HBL') ?? liveOf('HBL_DRAFT'); return f ? { file: f, label: 'HBL' } : null }
    return null
  }
  // files already uploaded to a slot that is no longer on the list (job order, DO request): kept and shown, never lost
  const legacy = [...new Set(files.filter((f) => !listed.has(f.slot) && f.status !== 'Superseded' && ['JOB_ORDER', 'DO_REQUEST'].includes(f.slot)).map((f) => f.slot))]
  const rows: { slot: SlotDef; item?: CheckItem; legacy?: boolean }[] = [
    ...checklist.map((c) => ({ slot: { ...defOf(c.slot), label: slotLabel(c.slot, shipment.bookingType) }, item: c })),
    ...legacy.map((k) => ({ slot: defOf(k), legacy: true })),
  ]

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted">
        {checklist.length > 0 ? <><span className="font-semibold text-heading">Mandatory {counts.mandDone}/{counts.mandTotal} · All {counts.done}/{counts.total}</span>. {counts.mandTotal - counts.mandDone > 0 ? 'The mandatory documents must be uploaded before the shipment can be closed (an Admin can close with a reason). ' : ''}A missing document warns on its step; only the MSDS of hazardous cargo blocks a step. </> : 'Choose Import or Export on the booking to see its document checklist. '}
        A file uploaded here or at its lifecycle step is the same file. Every upload is a new version; older versions stay listed. PDF, JPG, PNG, DOCX or XLSX, up to 15 MB each, private.
      </p>
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}
      <BookingPack files={files} order={rows.map((r) => r.slot.key)} bookingRef={shipment.ref} bookingType={shipment.bookingType ?? null} isAdmin={realAdmin} />
      <BlCheckPanel checks={blChecks} isImport={shipment.bookingType === 'Import'} isExport={shipment.bookingType === 'Export'} canEdit={docsEdit && canUpload} onChanged={() => void load()} />
      <ul className="divide-y divide-line rounded-card border border-line">
        {rows.map(({ slot, item, legacy: isOld }) => {
          const mine = files.filter((x) => x.slot === slot.key)
          const live = mine.filter((x) => x.status !== 'Superseded')
          const latest = live[0]
          const expanded = open === slot.key
          const state = stateOf(slot.key, files)
          const issued = live.find((x) => x.kind === 'issued')
          const draftAt = drafts[slot.key]
          return (
            <li key={slot.key} className="px-4 py-3">
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setOpen(expanded ? null : slot.key)} className="text-muted" aria-label="Show versions">{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
                <FileText size={15} className="text-muted" />
                <div className="min-w-[10rem]">
                  <p className="text-sm font-medium text-heading">{slot.label}</p>
                  {item?.stepName && <p className="text-[11px] text-muted">Lifecycle: {item.stepName}{item.blocks ? ' · blocks this step' : ''}</p>}
                  {isOld && <p className="text-[11px] text-muted">Earlier file, no longer on the list</p>}
                </div>
                {/* 12 Dec: "Missing" only on the documents that are mandatory to close (or block a step); the others show nothing until a file is in */}
                {(state !== 'Missing' || item?.mandatory || item?.blocks) && <Pill tone={STATE_TONE[state] ?? 'nu'}>{state === 'Missing' && item?.blocks ? 'Missing · blocks' : state}</Pill>}
                {item?.mandatory && <span className="rounded-badge bg-ers px-2 py-0.5 text-[10px] font-semibold text-er" title={item.either ? `Mandatory before closing: ${slotLabel(item.slot)} or ${slotLabel(item.either)}` : 'Mandatory before closing'}>{item.either ? 'Mandatory (either)' : 'Mandatory'}</span>}
                {latest && <span className="text-[11px] text-muted">{latest.kind === 'issued' ? `Issued v${(latest.revision ?? 0) + 1}` : `v${latest.version}`}</span>}
                {issued?.doc_number && <span className="font-mono text-[11px] text-muted">{issued.doc_number}</span>}
                {draftAt && <span className="rounded-badge bg-was px-2 py-0.5 text-[11px] font-semibold text-wa" title={`Saved ${fmtDateTime(draftAt)}`}>Draft saved</span>}
                {slot.internal && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] text-muted">Internal</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest)}><Eye size={13} /> View</Button>}
                  {latest && <Button size="sm" variant="ghost" onClick={() => void view(latest, true)}><Download size={13} /> Download</Button>}
                  {canUpload && !isOld && (
                    <>
                      <input ref={(el) => { inputs.current[slot.key] = el }} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void upload(slot, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                      <Button size="sm" variant="secondary" disabled={busy === slot.key} onClick={() => inputs.current[slot.key]?.click()}><Upload size={13} /> {busy === slot.key ? 'Uploading…' : 'Upload'}</Button>
                    </>
                  )}
                  {latest && canUpload && (slot.key === 'HBL' || slot.key === 'MBL') && <Button size="sm" variant="ghost" disabled={busy === `check-${slot.key}`} onClick={() => void checkBl(latest)} title="Read this BL and compare it with the booking">{busy === `check-${slot.key}` ? 'Checking…' : 'Check BL'}</Button>}
                  {slot.generate && slot.generate !== 'HBL_DRAFT' && canGenerate && !isOld && <Button size="sm" disabled={!issued && !draftAt && !!generateHint(slot.generate)} title={!issued && !draftAt ? generateHint(slot.generate) ?? undefined : undefined} onClick={() => setIssuing(slot.generate as DocKind)}>{issued ? 'Re-issue' : draftAt ? 'Open draft' : 'Generate'}</Button>}
                </div>
              </div>
              {slot.generate && slot.generate !== 'HBL_DRAFT' && canGenerate && !isOld && !issued && !draftAt && generateHint(slot.generate) && <p className="mt-1 pl-8 text-[11px] text-muted">{generateHint(slot.generate)}</p>}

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
                      {canApprove && v.status !== 'Superseded' && (compareSource(slot.key) && !v.approved_at
                        ? <Button size="sm" variant="ghost" onClick={() => setCmp(cmp === v.id ? null : v.id)}>Compare and approve</Button>
                        : <Button size="sm" variant="ghost" onClick={() => void approve(v)}>{v.approved_at ? 'Unapprove' : 'Approve'}</Button>)}
                      {canPortal && v.status !== 'Superseded' && slot.key !== 'JOB_ORDER' && <Button size="sm" variant="ghost" onClick={() => void portal(v)} title="Internal documents such as costing never show on the portal">{v.visible_to_portal ? 'Hide from portal' : 'Show on portal'}</Button>}
                      {isAdmin && deleting !== v.id && <button type="button" onClick={() => { setDeleting(v.id); setReason('') }} className="text-muted hover:text-accent-coral" title="Delete (Admin, with a reason)"><Trash2 size={13} /></button>}
                      {deleting === v.id && (
                        <span className="flex w-full items-center gap-2">
                          <TextInput className="!py-1 text-[12px]" placeholder="Reason for deleting (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
                          <Button size="sm" disabled={!reason.trim()} className="disabled:opacity-50" onClick={() => void remove(v)}>Delete</Button>
                          <Button size="sm" variant="ghost" onClick={() => setDeleting(null)}>Cancel</Button>
                        </span>
                      )}
                      {cmp === v.id && compareSource(slot.key) && <div className="w-full"><SiBlCompare source={compareSource(slot.key)!.file} sourceLabel={compareSource(slot.key)!.label} draft={v} draftLabel={slot.label} onApproved={() => { setCmp(null); void tickSiCheck(slot.key); void changed() }} onClose={() => setCmp(null)} /></div>}
                    </div>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {!canUpload && <p className="text-[11px] text-muted">You do not have the tick to upload documents. Ask an Admin.</p>}
      {issuing && <IssueDocumentDialog kind={issuing} shipment={shipment} onClose={() => setIssuing(null)} onIssued={() => void changed()} />}
    </div>
  )
}
