import { useFull } from '../ui/useTouches'
import { lockedCerts, type LockedCert } from '../../lib/certLocked'
import { CertLocked } from './CertLocked'
import { CertChargeLine } from '../invoicing/CertChargeLine'
import { droppedOn } from '../../lib/docDrop'
import { useFeature } from '../../lib/features'
import { Pill, type PillTone } from '../ui/Pill'
import { BookingPack } from './BookingPack'
import { SiBlCompare } from './SiBlCompare'
import { useCurrentUser } from '../../store/useAuthStore'
import { logExport } from '../../lib/exportLog'
import { useSearchParams } from 'react-router-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { motionOn } from '../../lib/motionKit'
import { ChevronDown, ChevronRight, Download, Eye, FileText, Globe2, Lock, Trash2, Upload, X } from 'lucide-react'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'
import { IssueDocumentDialog } from './IssueDocumentDialog'
import { fmtDateTime } from '../../lib/dates'
import { SLOTS, portalSlotOk, slotLabel, deleteFile, fileTitle, listDraftKinds, listFiles, papersHeld, revisionLabel, setPortalVisible, signedUrl, uploadFiles, uploadMany, uploadSaid, type DocFile, type SlotDef } from '../../lib/ffDocs'
import { checklistFor, docCounts, siIsIn, stateOf, type CheckItem } from '../../lib/docChecklist'
import type { DocKind } from '../../lib/docSpec'
import type { FfShipment } from '../../lib/types'
import { blockReason, useFfGate } from '../../lib/kycBlock'
import { runBlCheck } from '../../lib/blReader'
import { useAccess } from '../../lib/access'
import { hideHblDraftFromPortal, sendHblDraftToPortal } from '../../lib/hblDraftReview'
import { blState, fillIfClean, latestBl, readStale, type BlState } from '../../lib/blAuto'
import { outcomeText, takeBlValue } from '../../lib/blSync'
import { teachFieldOf, type TeachField } from '../../lib/blTeach'
import type { Issue } from '../../lib/blSyncPlan'
import { BlShowWhere } from './BlShowWhere'
import { useFilingAsk } from './FilingAsk'
import { bookingLockedFor } from '../../lib/bookingLock'
import { RemovedFiles } from './RemovedFiles'
import { moveFile, neverMoved, type Chosen } from '../../lib/docFiles'
import { draftSlotOf, mayTakeOff, nameSaysDraft, printsDraft } from '../../lib/docFiling'
import { certFreight } from '../../lib/ffDocs'
import { AlertTriangle, ArrowRightLeft, CheckCircle2, HelpCircle, MapPin } from 'lucide-react'

const size = (n: number | null) => (n === null ? '' : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`)

/** Counts for the booking tab label and header: "Mandatory 2/4 · All 9/13" (R5e). Files of the old slots (job order, DO request) are not counted. */
export function useDocCount(shipmentDbId: string | undefined, f: FfShipment | undefined): { done: number; total: number; mandDone: number; mandTotal: number; files: DocFile[] | null; reload: () => void } {
  const [read, setFiles] = useState<DocFile[] | null>(null)
  const files = read ?? []
  const reload = useCallback(() => {
    if (!shipmentDbId) return
    void listFiles(shipmentDbId).then(setFiles)
  }, [shipmentDbId])
  useEffect(() => { reload() }, [reload])
  const c = f ? docCounts(checklistFor(f, files), files) : { done: 0, total: 0, mandDone: 0, mandTotal: 0 }
  return { ...c, files: read, reload }
}

const STATE_TONE: Record<string, PillTone> = { Missing: 'er', Uploaded: 'in', Approved: 'ok' }

/**
 * RKS booking documents (Phase 7). A checklist for this kind of booking, each tied to the lifecycle step that needs it. Every upload is
 * kept and listed (23 Dec: a document can hold several files); a re-issue marks the older version SUPERSEDED, and it stays viewable.
 * Final decisions (15 Dec): only "Mandatory X/Y · All X/Y" on top; the mandatory documents first, the rest folded under "Other documents";
 * "Add files" on a row that has a file; at RKS a file is removed with a reason, by its uploader or with the Remove right, and can be put
 * back (SQL 3400; elsewhere SQL 1141: anyone who uploads, an issued, numbered document stays Admin only); several files dropped at once, each given its type; no approval for any document (Compare stays, without Approve).
 * The BL reader's results moved to the "BL check" card beside the Arrival notice (BlCheckCard).
 */
export function RksDocumentsTab({ shipment, onChanged }: { shipment: FfShipment; onChanged?: () => void }) {
  const access = useAccess()
  const me = useCurrentUser()
  const realAdmin = String(me?.role) === 'admin'
  // a closed booking is changed by an Admin only (SQL 1016): no upload is offered that would be refused
  const shut = bookingLockedFor(shipment, realAdmin)
  const canUpload = access.can('rb.documents.upload.use') && !shut
  const canGenerate = access.can('rb.documents.generate.use')
  const canCert = canGenerate || access.can('rb.documents.freight_cert.use') // SQL 4069: the freight certificate has a right of its own
  const mayMake = (kind: DocKind | undefined) => (kind === 'FREIGHT_CERT' ? canCert : canGenerate)
  const kyc = useFfGate(shipment.dbId) // 1510 (change 5): Generate is grey while the customer's KYC blocks documents
  const canPortal = access.can('rb.documents.share_portal.use')
  const isAdmin = access.can('rb.documents.remove.use')
  const [files, setFiles] = useState<DocFile[]>([])
  const [shutCerts, setShutCerts] = useState<Map<string, LockedCert>>(new Map()) // SQL 4097
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  // a document with several files is open by itself, so every file shows; the arrow folds it
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [issuing, setIssuing] = useState<DocKind | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [msg, setMsg] = useState('')
  const [rowErr, setRowErr] = useState<{ id: string; text: string } | null>(null) // said beside the file: the line at the top is off the screen when the row is far down (kr/008)
  const [busy, setBusy] = useState('')
  const inputs = useRef<Record<string, HTMLInputElement | null>>({})
  const [cmp, setCmp] = useState<string | null>(null)
  const [pending, setPending] = useState<{ file: File; slot: string }[]>([])
  const [dragOver, setDragOver] = useState(false)
  const dropInput = useRef<HTMLInputElement | null>(null)
  // 19 Dec (Siddharth: "the sync should be automatic, and discrepancies should be available on the documents page beside the document"):
  // the HBL and MBL are read (again, when the reader has improved) and the booking is filled by itself; each BL's discrepancies show on
  // its own row, each with "Show where" to point the reader at the right place on the page (blAuto.ts, blTeach.ts, BlShowWhere)
  const certRule = useFeature('freight_certificate') // SQL 3674: Kinetic freight too
  // F137 (SQL 3400), RKS: your own uploads, or the Remove right. The database checks it again. Elsewhere (1141): an upload, anyone with the upload tick; an issued document, the Remove right
  const filing = useFeature('file_rules') // SQL 3676: Kinetic freight too
  const [never, setNever] = useState<Record<string, string>>({})
  useEffect(() => { if (shipment.dbId) void neverMoved(shipment.dbId).then(setNever) }, [shipment.dbId, files, filing])
  const canRemove = (v: DocFile) => !never[v.id] && (filing ? mayTakeOff(v, { id: me?.id, admin: realAdmin, accounts: access.can('acc.receipts.use'), remove: isAdmin }) : v.kind === 'issued' ? isAdmin : canUpload || isAdmin)
  const canMove = (v: DocFile) => filing && canUpload && v.kind === 'upload' && v.status !== 'Superseded' && v.slot !== 'MSDS' && canRemove(v)
  const [moving, setMoving] = useState<{ id: string; to: string } | null>(null)
  const [removedV, setRemovedV] = useState(0)
  const { start: askFirst, panel: filingAsk } = useFilingAsk(shipment.dbId)
  // F59: is there a sell rate in USD for the freight certificate? null = not asked yet
  const [sellIn, setSellIn] = useState<boolean | null>(null)
  useEffect(() => {
    if (!certRule || !canCert || !shipment.dbId || shipment.bookingType !== 'Import') return
    let on = true
    void certFreight(shipment).then((x) => { if (on) setSellIn(x.lines.length > 0 && !x.other) })
    return () => { on = false }
  }, [certRule, canCert, shipment])
  // More, Freight certificate: its row is brought into sight, and the window opens when it can be made
  const [params, setParams] = useSearchParams(), askedCert = params.get('make') === 'freight_cert'
  const [loaded, setLoaded] = useState(false), [toCert, setToCert] = useState(false), certRow = useRef<HTMLLIElement | null>(null)
  const [bl, setBl] = useState<BlState | null>(null)
  const [dropped, setDropped] = useState<Map<string, string>>(() => new Map())
  useEffect(() => { let live = true; if (shipment.dbId) void droppedOn('ff_shipment_id', shipment.dbId).then((m) => { if (live) setDropped(m) }); return () => { live = false } }, [shipment.dbId, files])
  const [blBusy, setBlBusy] = useState<Partial<Record<'HBL' | 'MBL', string>>>({})
  const [teach, setTeach] = useState<{ slot: 'HBL' | 'MBL'; field: TeachField; issue: Issue } | null>(null)
  const blRun = useRef(0)
  // 19 Dec: "Use BL value" (SQL 1499) needs the BL check tick and the tick to change the booking (or Container info, for a seal)
  const canUseBl = (u: Issue['use']) => !!u && access.can('rb.documents.check_bl.use') && access.can(u.field === 'seal_no' ? 'rb.container.use' : 'rb.shipment.use')
  const [using, setUsing] = useState('')
  const takeFromBl = async (x: Issue, slot: 'HBL' | 'MBL') => {
    if (!x.use || !shipment.dbId) return
    const k = `${slot}:${x.key}`
    setUsing(k); setMsg('')
    const r = await takeBlValue(shipment.dbId, x.use, bl?.last[slot]?.id ?? null)
    setUsing('')
    setMsg(r.error ? `Could not change the booking: ${r.error}` : r.msg ?? '')
    if (!r.error) { await refreshBl(); onChanged?.() }
  }
  const refreshBl = useCallback(async () => {
    if (!shipment.dbId || !files.some((x) => x.slot === 'HBL' || x.slot === 'MBL')) { setBl(null); return }
    const run = ++blRun.current
    let st = await blState(shipment, files)
    if (run !== blRun.current) return
    setBl(st)
    if (await readStale(shipment, files, st, (slot, m) => setBlBusy((b) => ({ ...b, [slot]: m })))) {
      st = await blState(shipment, files)
      if (run !== blRun.current) return
      setBl(st); onChanged?.()
    }
    const o = await fillIfClean(shipment, st)
    if (o && run === blRun.current) { setMsg(`Booking filled from the HBL and ${st.second === 'SI' ? 'SI' : 'MBL'} by itself: ${outcomeText(o)}.`); setBl(await blState(shipment, files)); onChanged?.() }
  }, [shipment, files]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void refreshBl() }, [refreshBl])

  // RKS motion 40: a file that arrives after the first load (an upload, a new version) pops in; nothing pops on first load
  const knownFiles = useRef<Set<string> | null>(null)
  const [freshFiles, setFreshFiles] = useState<Set<string>>(() => new Set())
  const [held, setHeld] = useState<Record<string, string>>({})
  const load = useCallback(async () => {
    if (!shipment.dbId) return
    const got = await listFiles(shipment.dbId)
    const before = knownFiles.current
    knownFiles.current = new Set(got.map((x) => x.id))
    setFreshFiles(before && motionOn() ? new Set(got.filter((x) => !before.has(x.id)).map((x) => x.id)) : new Set())
    setShutCerts(got.some((x) => x.slot === 'FREIGHT_CERT' && x.kind === 'issued') ? await lockedCerts({ ffId: shipment.dbId }) : new Map())
    setFiles(got); setLoaded(true)
    setHeld(got.some((x) => x.visible_to_portal && (x.slot === 'CUST_FREIGHT_INV' || x.slot === 'CUST_LOCAL_INV')) ? await papersHeld(shipment.dbId) : {})
    setDrafts(await listDraftKinds(shipment.dbId))
  }, [shipment.dbId])
  useEffect(() => { void load() }, [load])
  const changed = async () => { await load(); onChanged?.() }

  const move = async (f: DocFile, to: SlotDef['key']) => {
    setMoving(null); setMsg('')
    const err = await moveFile(f.id, to, 'Moved on the Documents tab')
    setRowErr(err ? { id: f.id, text: err } : null)
    if (!err) setMsg(`${fileTitle(f)} is now under ${slotLabel(to, shipment.bookingType)}.`)
    await changed()
  }
  /** Files going to one row each, after any question about where they belong. */
  const store = async (chosen: Chosen[]) => {
    for (const key of new Set(chosen.map((c) => c.slot))) await uploadTo({ ...(SLOTS.find((x) => x.key === key) as SlotDef), label: slotLabel(key, shipment.bookingType) }, chosen.filter((c) => c.slot === key).map((c) => c.file))
  }
  const upload = async (slot: SlotDef, list: File[]) => {
    if (list.length) await askFirst(list.map((file) => ({ file, slot: slot.key })), (c) => void store(c))
  }
  const uploadTo = async (slot: SlotDef, list: File[]) => {
    if (list.length === 0 || !shipment.dbId) return
    setBusy(slot.key); setMsg('')
    const notes: string[] = []
    const got = await uploadMany(shipment.dbId, slot.key, list, (n) => notes.push(...n)), n = got.done.length
    setBusy('')
    setMsg([uploadSaid(got) ?? `${n} file${n === 1 ? '' : 's'} added to ${slot.label}.`, ...notes].join(' '))
    // Phase 36: an uploaded HBL/MBL is read and checked against the booking at once
    // the row shows the file at once; the reading of it can take a while
    if (n) await changed()
    if (n && (slot.key === 'HBL' || slot.key === 'MBL')) {
      const newest = (await listFiles(shipment.dbId)).find((x) => x.slot === slot.key && x.status !== 'Superseded')
      if (newest) await checkBl(newest)
    }
    if (!n) await changed()
  }
  const checkBl = async (f: DocFile) => {
    setBusy(`check-${f.slot}`)
    const r = await runBlCheck(f, shipment)
    setBusy('')
    if (r.error) setMsg(`${f.slot} check: ${r.error}`)
    else if (r.check) setMsg(`${f.slot} read. Anything that disagrees is listed on its row below.`)
    await load()
    onChanged?.()
  }
  const view = async (f: DocFile, download = false) => {
    // a viewed file opens its tab first (phone browsers block a tab opened after an await)
    const tab = download ? null : window.open('', '_blank')
    const url = await signedUrl(f.storage_path, download ? f.file_name : undefined)
    if (!url) { tab?.close(); setMsg('Could not open that file.'); return }
    { const ext = (f.file_name.split('.').pop() ?? '').toLowerCase(); if (ext === 'pdf') logExport('pdf', f.file_name); else if (ext === 'xlsx' || ext === 'xls') logExport('xlsx', f.file_name); else if (ext === 'docx') logExport('docx', f.file_name); else if (ext === 'csv') logExport('csv', f.file_name) }
    if (download) { const a = document.createElement('a'); a.href = url; a.download = f.file_name; a.click() } else if (tab) { tab.opener = null; tab.location.href = url } else window.open(url, '_blank')
  }
  // said at once, not after the reason is typed
  const askRemove = (id: string) => { setReason(''); if (shut) { setDeleting(null); setRowErr({ id, text: 'This booking is closed, so only an Admin can remove a file.' }) } else { setRowErr(null); setDeleting(id) } }
  const remove = async (f: DocFile) => {
    if (filing && reason.trim().length < 3) { setMsg('Write why this file is removed.'); return }
    const err = await deleteFile(f.id, reason.trim() || 'Removed from the Documents tab')
    setRowErr(err ? { id: f.id, text: err } : null)
    if (!err) { setMsg(`${f.file_name} removed.`); setDeleting(null); setReason(''); setRemovedV((n) => n + 1) }
    await changed()
  }
  const portal = async (f: DocFile) => {
    // W3: an HBL draft goes to the customer for approval, so it uses the same send and take back as the card above (review kept, 0650)
    if (f.slot === 'HBL_DRAFT') { const r = f.visible_to_portal ? await hideHblDraftFromPortal(f.id) : await sendHblDraftToPortal(f.id); setMsg(r.message); await changed(); return }
    const err = await setPortalVisible(f.id, !f.visible_to_portal); setMsg(err ?? (f.visible_to_portal ? 'Taken back from the customer.' : 'Sent to the customer.')); await changed()
  }
  /** Several files dropped at once: each file waits with a guessed type until Upload all. */
  const addPending = (list: File[]) => setPending((p) => [...p, ...list.map((file) => ({ file, slot: guessSlot(file.name, rows.map((r) => r.slot.key)) }))])
  const uploadAll = async () => {
    if (!shipment.dbId || !pending.length) return
    if (pending.some((x) => !x.slot)) { setMsg('Pick a type for every file first.'); return }
    await askFirst(pending.map((x) => ({ file: x.file, slot: x.slot as SlotDef['key'] })), (c) => void storeAll(c))
  }
  const storeAll = async (pending: Chosen[]) => {
    if (!shipment.dbId) return
    setBusy('drop'); setMsg('')
    const errors: string[] = []
    const bls = new Set<string>()
    for (const x of pending) {
      const err = await uploadFiles(shipment.dbId, x.slot, [x.file])
      if (err) errors.push(/[.]$/.test(err) ? err : `${err}.`)
      else if (x.slot === 'HBL' || x.slot === 'MBL') bls.add(x.slot)
    }
    setBusy('')
    setPending([])
    setMsg(errors.length ? `${pending.length - errors.length} of ${pending.length} uploaded. Not uploaded: ${errors.join(' ')}` : `${pending.length} file${pending.length === 1 ? '' : 's'} uploaded.`)
    // an uploaded HBL or MBL is read at once (an automatic step, nothing is ticked)
    if (bls.size) { const now = await listFiles(shipment.dbId); for (const k of bls) { const newest = now.find((x) => x.slot === k && x.status !== 'Superseded'); if (newest) await checkBl(newest) } }
    await changed()
  }

  // 75: Generate stays off, with one line saying why, until the document can be made
  useEffect(() => {
    if (!askedCert || !loaded || (certRule && canCert && sellIn === null)) return
    const p = new URLSearchParams(params); p.delete('make'); setParams(p, { replace: true })
    setToCert(true); window.setTimeout(() => certRow.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 100)
    const had = files.some((x) => x.slot === 'FREIGHT_CERT' && x.kind === 'issued' && x.status !== 'Superseded')
    if (canCert && !kyc?.blocked && (had || drafts.FREIGHT_CERT || !generateHint('FREIGHT_CERT'))) setIssuing('FREIGHT_CERT')
  }) // the answer to one press: it takes itself off the address
  const generateHint = (kind: DocKind | undefined): string | null => {
    const have = (k: string) => files.some((x) => x.slot === k && x.status !== 'Superseded')
    if (kind === 'CAN') {
      const need = [!have('MBL') && 'MBL', !have('HBL') && 'HBL', !shipment.podEta && 'POD ETA', !shipment.destination && 'POD'].filter(Boolean)
      return need.length ? `Generate opens once these are in: ${need.join(', ')}.` : null
    }
    if (kind === 'FREIGHT_CERT') {
      const need = [!(shipment.hblNo || shipment.mblNo) && 'MBL or HBL no.', !(shipment.numberOfContainers ?? 0) && 'at least one container', certRule && sellIn === false && 'the sell rate in USD (an Admin enters it)'].filter(Boolean)
      return need.length ? `Generate opens once these are in: ${need.join(', ')}.` : null
    }
    return null
  }
  // SI rule (16 Dec): once an SI is in, only the HBL draft and the HBL are mandatory among the BLs
  const checklist = checklistFor(shipment, files)
  const siRule = siIsIn(files) && checklist.some((c) => c.relaxedBySi)
  const listed = new Set<string>(checklist.map((c) => c.slot))
  const counts = docCounts(checklist, files)
  const whole = useRef<HTMLDivElement>(null)
  useFull(whole, loaded && counts.mandTotal ? { done: counts.mandDone, of: counts.mandTotal } : null, 'Every mandatory paper is in', shipment.dbId)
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
  // siddharth, 30 Dec: the freight certificate is made here, so on an import it stands first
  const isCert = (r: { slot: SlotDef }) => certRule && shipment.bookingType === 'Import' && r.slot.key === 'FREIGHT_CERT'
  const topRows = [...rows.filter(isCert), ...rows.filter((r) => !isCert(r) && (r.item?.mandatory || r.item?.blocks))]
  const otherRows = rows.filter((r) => !topRows.includes(r))
  const otherIn = otherRows.filter((r) => stateOf(r.slot.key, files) !== 'Missing').length

  return (
    <div ref={whole} className="space-y-3 rounded-card">
      <p className="text-xs text-muted">
        {checklist.length > 0 ? <span className="font-semibold text-heading">Mandatory {counts.mandDone}/{counts.mandTotal} · All {counts.done}/{counts.total}</span> : 'Choose Import or Export on the booking to see its document checklist.'}
      </p>
      {siRule && <p className="text-[11px] text-muted" data-testid="si-rule">The {slotLabel('SI', shipment.bookingType)} is in, so only the HBL draft and the HBL are mandatory. The MBL draft and the MBL are optional on this booking.</p>}
      {shut && access.can('rb.documents.upload.use') && <p className="text-xs text-muted" data-testid="no-upload">This booking is closed, so only an Admin can add or change documents here.</p>}
      {canUpload && checklist.length > 0 && (
        <div
          className={`m-dropzone rounded-card border border-dashed px-4 py-3 text-xs ${dragOver ? 'm-drag-on border-primary bg-surface-2' : 'border-line'}`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false) }}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); addPending(Array.from(e.dataTransfer.files ?? [])) }}
          data-testid="doc-drop"
        >
          {/* RKS motion 67: an accent tint that fades in while a file is held over the zone (CSS: motion-more-b.css) */}
          <span className="m-dropzone-tint" aria-hidden="true" />
          <div className="flex flex-wrap items-center gap-2">
            <Upload size={13} className="m-dropzone-icon text-muted" />
            <span className="text-muted">Drop several files here, then pick each file's type.</span>
            <input ref={dropInput} type="file" multiple className="hidden" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" onChange={(e) => { addPending(Array.from(e.target.files ?? [])); e.target.value = '' }} />
            <Button size="sm" variant="ghost" onClick={() => dropInput.current?.click()}>Choose files</Button>
          </div>
          {pending.length > 0 && (
            <div className="mt-2 space-y-1.5">
              {pending.map((x, i) => (
                <div key={`${x.file.name}-${i}`} className="m-popin flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-body">{x.file.name} <span className="text-muted">· {size(x.file.size)}</span></span>
                  <Select aria-label={`Type of ${x.file.name}`} className="!w-56 !py-1 text-xs" value={x.slot} onChange={(e) => setPending((p) => p.map((y, j) => (j === i ? { ...y, slot: e.target.value } : y)))}>
                    <option value="">Pick the type…</option>
                    {rows.filter((r) => !r.legacy).map((r) => <option key={r.slot.key} value={r.slot.key}>{r.slot.label}</option>)}
                  </Select>
                  <button type="button" className="text-muted hover:text-accent-coral" aria-label={`Take ${x.file.name} off the list`} onClick={() => setPending((p) => p.filter((_, j) => j !== i))}><X size={13} /></button>
                </div>
              ))}
              <div className="flex items-center gap-2 pt-1">
                <Button size="sm" disabled={busy === 'drop' || pending.some((x) => !x.slot)} onClick={() => void uploadAll()}>{busy === 'drop' ? 'Uploading…' : `Upload ${pending.length} file${pending.length === 1 ? '' : 's'}`}</Button>
                <Button size="sm" variant="ghost" onClick={() => setPending([])}>Clear</Button>
              </div>
            </div>
          )}
        </div>
      )}
      {filingAsk}
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body" role="status">{msg}</p>}
      <BookingPack files={files} order={rows.map((r) => r.slot.key)} bookingRef={shipment.ref} bookingType={shipment.bookingType ?? null} isAdmin={realAdmin} />
      <ul className="divide-y divide-line rounded-card border border-line">
        {topRows.map(renderRow)}
      </ul>
      {otherRows.length > 0 && (
        <details className="rounded-card border border-line" data-testid="other-documents">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-medium text-heading">Other documents <span className="text-xs font-normal text-muted">· {otherIn} of {otherRows.length} in</span></summary>
          <ul className="divide-y divide-line border-t border-line">{otherRows.map(renderRow)}</ul>
        </details>
      )}
      {filing && shipment.dbId && <RemovedFiles ffId={shipment.dbId} bookingType={shipment.bookingType} version={removedV} onRestored={() => void changed()} />}
      {!canUpload && !shut && <p className="text-[11px] text-muted" >You do not have the tick to upload documents. Ask an Admin.</p>}
      {issuing && <IssueDocumentDialog kind={issuing} shipment={shipment} onClose={() => setIssuing(null)} onIssued={() => void changed()} />}
      {teach && shipment.dbId && latestBl(files, teach.slot) && bl?.last[teach.slot] && (
        <BlShowWhere file={latestBl(files, teach.slot)!} check={bl.last[teach.slot]!} slot={teach.slot} field={teach.field} issue={`${teach.issue.area}: ${teach.issue.text}`} ffId={shipment.dbId}
          onClose={() => setTeach(null)} onDone={(_c, m) => { setTeach(null); setMsg(m); void refreshBl(); onChanged?.() }} />
      )}
    </div>
  )

  /** 19 Dec: this BL's discrepancies and what could not be confirmed, beside the document, each with Show where. */
  function BlRowChecks({ slot }: { slot: 'HBL' | 'MBL' }) {
    const busyMsg = blBusy[slot]
    const mine = bl?.last[slot]
    // 19 Dec: with an SI and no MBL, the HBL is checked against the SI
    const other = slot === 'HBL' ? (bl?.second === 'SI' ? 'SI' : 'MBL (or an SI)') : 'HBL'
    const plan = bl?.plan
    const pick = (list: Issue[]) => list.filter((x) => x.slot === slot || x.slot === 'both')
    const issues = plan ? pick(plan.issues) : []
    const unconf = plan ? pick(plan.unconfirmed) : [], notes = plan ? pick(plan.notes) : []
    const line = (x: Issue, kind: 'issue' | 'unconf', i: number) => {
      const field = teachFieldOf(x.area, x.key)
      return (
        <li key={`${kind}${i}`} className={`flex flex-wrap items-start gap-2 ${kind === 'issue' ? 'text-accent-coral' : 'text-wa'}`}>
          {kind === 'issue' ? <AlertTriangle size={13} className="mt-0.5 shrink-0" /> : <HelpCircle size={13} className="mt-0.5 shrink-0" />}
          <span className="min-w-0 flex-1"><b>{x.area}:</b> {x.text}</span>
          {x.use && canUseBl(x.use) && (x.slot === slot) && <button type="button" disabled={!!using} className="inline-flex items-center gap-1 rounded-btn border border-line px-2 py-0.5 text-[11px] text-heading hover:bg-surface-2 disabled:opacity-50" title="The BL is right: put its value on the booking (logged)" onClick={() => void takeFromBl(x, slot)} data-testid="bl-use-value"><ArrowRightLeft size={11} /> {using === `${slot}:${x.key}` ? 'Changing…' : `Use BL value: ${x.use.value}`}</button>}
          {field && mine && canUpload && <button type="button" className="inline-flex items-center gap-1 rounded-btn border border-line px-2 py-0.5 text-[11px] text-heading hover:bg-surface-2" onClick={() => setTeach({ slot, field, issue: x })} data-testid="bl-show-where-open"><MapPin size={11} /> Show where</button>}
        </li>
      )
    }
    return (
      <div className="mt-2 pl-8 text-[12px]" data-testid={`bl-row-checks-${slot}`}>
        {busyMsg ? <p className="text-muted" role="status">{busyMsg}</p>
          : !mine ? <p className="text-muted">Not read yet.</p>
          : !plan ? <p className="text-muted">{mine.read._scanned ? 'No text could be read on this file, even by OCR. Check it by eye.' : `Read. The checks run once the ${other} is in too.`}</p>
          : !issues.length && !unconf.length && !notes.length ? <p className="flex items-center gap-1.5 text-ok"><CheckCircle2 size={13} /> Checked: nothing on this {slot} disagrees.</p>
          : <ul className="space-y-1">{issues.map((x, i) => line(x, 'issue', i))}{unconf.map((x, i) => line(x, 'unconf', i))}{notes.map((x, i) => <li key={`note${i}`} className="flex !flex-nowrap items-start gap-2 bk-amber"><HelpCircle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}. The booking is filled all the same.</span></li>)}</ul>}
      </div>
    )
  }

  function renderRow({ slot, item, legacy: isOld }: { slot: SlotDef; item?: CheckItem; legacy?: boolean }) {
          const mine = files.filter((x) => x.slot === slot.key)
          const live = mine.filter((x) => x.status !== 'Superseded')
          const latest = live[0]
          const many = live.length > 1
          const expanded = open[slot.key] ?? many
          const usedForChecks = many && ['HBL', 'MBL', 'SI', 'HBL_DRAFT', 'MBL_DRAFT'].includes(slot.key)
          const state = stateOf(slot.key, files)
          const issued = live.find((x) => x.kind === 'issued')
          const draftAt = drafts[slot.key]
          return (
            <li key={slot.key} ref={slot.key === 'FREIGHT_CERT' ? certRow : undefined} className={`px-4 py-3 ${slot.key === 'FREIGHT_CERT' && toCert ? 'ring-2 ring-inset ring-primary/40' : ''}`}>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setOpen((o) => ({ ...o, [slot.key]: !expanded }))} className="text-muted" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} the files of ${slot.label}`}>{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
                <FileText size={15} className="text-muted" />
                <div className="min-w-[10rem]">
                  <p className="text-sm font-medium text-heading">{slot.label}</p>
                  {item?.stepName && <p className="text-[11px] text-muted">Lifecycle: {item.stepName}{item.blocks ? ' · blocks this step' : ''}</p>}
                  {isOld && <p className="text-[11px] text-muted">Earlier file, no longer on the list</p>}
                </div>
                {/* 12 Dec: "Missing" only on the documents that are mandatory to close (or block a step); the others show nothing until a file is in */}
                {(state !== 'Missing' || item?.mandatory || item?.blocks) && <Pill tone={STATE_TONE[state] ?? 'nu'}>{state === 'Missing' && item?.blocks ? 'Missing · blocks' : state}</Pill>}
                {item?.mandatory && <span className="rounded-badge bg-ers px-2 py-0.5 text-[10px] font-semibold text-er" title={item.either ? `Mandatory before closing: ${slotLabel(item.slot)} or ${slotLabel(item.either)}` : 'Mandatory before closing'}>{item.either ? 'Mandatory (either)' : 'Mandatory'}</span>}
                {latest && <span key={latest.id} className={`inline-block text-[11px] text-muted ${freshFiles.has(latest.id) ? 'm-popin' : ''}`}>{latest.kind === 'issued' ? `Issued v${(latest.revision ?? 0) + 1}` : many ? '' : fileTitle(latest)}{many ? `${latest.kind === 'issued' ? ' · ' : ''}${live.length} files` : ''}</span>}
                {(slot.key === 'HBL' || slot.key === 'MBL') && latest && bl?.plan && (() => { const n = bl.plan.issues.filter((x) => x.slot === slot.key || x.slot === 'both').length; return n ? <span className="rounded-badge bg-ers px-2 py-0.5 text-[10px] font-semibold text-er">{n} discrepanc{n === 1 ? 'y' : 'ies'}</span> : null })()}
                {issued?.doc_number && <span className="font-mono text-[11px] text-muted">{issued.doc_number}</span>}
                {draftAt && <span className="rounded-badge bg-was px-2 py-0.5 text-[11px] font-semibold text-wa" title={`Saved ${fmtDateTime(draftAt)}`}>Draft saved</span>}
                {slot.internal && <span className="rounded-badge bg-surface-2 px-2 py-0.5 text-[10px] text-muted">Internal</span>}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {latest && !many && !shutCerts.has(latest.storage_path) && <Button size="sm" variant="ghost" onClick={() => void view(latest)}><Eye size={13} /> View</Button>}
                  {latest && !many && !shutCerts.has(latest.storage_path) && <Button size="sm" variant="ghost" onClick={() => void view(latest, true)}><Download size={13} /> Download</Button>}
                  {canUpload && !isOld && (
                    <>
                      <input ref={(el) => { inputs.current[slot.key] = el }} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx,application/pdf,image/jpeg,image/png,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={(e) => { void upload(slot, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                      <Button size="sm" variant="secondary" disabled={busy === slot.key} onClick={() => inputs.current[slot.key]?.click()}><Upload size={13} /> {busy === slot.key ? 'Uploading…' : latest ? 'Add files' : 'Upload'}</Button>
                    </>
                  )}
                  {latest && canUpload && (slot.key === 'HBL' || slot.key === 'MBL') && <Button size="sm" variant="ghost" disabled={busy === `check-${slot.key}`} onClick={() => void checkBl(latest)} title="Read this BL again and compare it with the booking (results in the BL check card)">{busy === `check-${slot.key}` ? 'Reading…' : 'Read BL'}</Button>}
                  {latest && !many && canRemove(latest) && deleting !== latest.id && <Button size="sm" variant="ghost" onClick={() => { setOpen((o) => ({ ...o, [slot.key]: true })); askRemove(latest.id) }} title="Remove this file"><Trash2 size={13} /> Remove</Button>}
                  {slot.generate && slot.generate !== 'HBL_DRAFT' && mayMake(slot.generate as DocKind) && !isOld && <Button size="sm" disabled={!!kyc?.blocked || (!issued && !draftAt && !!generateHint(slot.generate))} title={kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : !issued && !draftAt ? generateHint(slot.generate) ?? undefined : undefined} onClick={() => setIssuing(slot.generate as DocKind)}>{issued ? 'Re-issue' : draftAt ? 'Open draft' : 'Generate'}</Button>}
                </div>
              </div>
              {slot.generate && slot.generate !== 'HBL_DRAFT' && mayMake(slot.generate as DocKind) && !isOld && !issued && !draftAt && generateHint(slot.generate) && <p className="mt-1 pl-8 text-[11px] text-muted">{generateHint(slot.generate)}</p>}
              {issued && shutCerts.has(issued.storage_path) && <CertLocked className="mt-2 pl-8 max-sm:pl-0" path={issued.storage_path} cert={shutCerts.get(issued.storage_path)!} onSigned={changed} />}
              {slot.key === 'FREIGHT_CERT' && <p className="mt-1 pl-8 empty:hidden"><CertChargeLine ffId={shipment.dbId} again={files} /></p>}
              {(slot.key === 'HBL' || slot.key === 'MBL') && latest && BlRowChecks({ slot: slot.key })}
              {/* F106: a draft standing as the final BL, by what the file prints or by its name; one press puts it under the draft row */}
              {filing && live.map((v) => {
                const to = draftSlotOf(slot.key), last = slot.key === 'HBL' || slot.key === 'MBL' ? bl?.last[slot.key] : undefined
                const printed = last?.doc_file_id === v.id && printsDraft(last.read._text)
                if (!to || v.kind !== 'upload' || !(printed || nameSaysDraft(fileTitle(v)))) return null
                return (
                  <p key={`draft-${v.id}`} className="mt-2 flex flex-wrap items-center gap-2 pl-8 text-[12px] text-wa" data-testid="bl-is-draft">
                    <AlertTriangle size={13} className="shrink-0" /><span className="min-w-0 break-words">{printed ? 'This file prints DRAFT' : 'The name of this file says draft'}{live.length > 1 ? ` (${fileTitle(v)})` : ''}, but it stands as the final {slot.label}.</span>
                    {canMove(v) && <Button size="sm" className="max-sm:min-h-10" variant="secondary" onClick={() => void move(v, to)}>Move to {slotLabel(to)}</Button>}
                  </p>
                )
              })}

              {expanded && (
                <div className="mt-3 space-y-1.5 rounded-btn bg-surface-2/40 p-3">
                  {mine.length === 0 && <p className="text-xs text-muted">Nothing here yet.</p>}
                  {mine.map((v) => (
                    <div key={v.id} className={`flex flex-wrap items-center gap-2 text-[12px] ${v.status === 'Superseded' ? 'opacity-70' : ''} ${freshFiles.has(v.id) ? 'm-popin' : ''}`}>
                      <span className="w-8 font-mono text-muted">{v.kind === 'issued' ? `v${(v.revision ?? 0) + 1}` : `${v.version}.`}</span>
                      <span className="min-w-0 flex-1 truncate text-body max-md:basis-[calc(100%-3rem)] max-md:whitespace-normal max-md:break-words">
                        {v.kind === 'issued' ? <><Lock size={11} className="mr-1 inline text-muted" />{v.doc_number} · {revisionLabel(v.revision ?? 0)} · </> : null}<span title={v.file_name}>{fileTitle(v)}</span>
                        <span className="text-muted"> · {size(v.size_bytes)} · {v.uploaded_by_name ?? '—'} · {fmtDateTime(v.uploaded_at)}{dropped.has(v.id) ? <span title={dropped.get(v.id)}> · {dropped.get(v.id)!.split(' by ')[0]}</span> : null}</span>
                      </span>
                      {shipment.reusedAt && v.uploaded_at < shipment.reusedAt && <span className="rounded-badge bg-was px-1.5 py-px text-[10px] font-semibold text-wa">OLD SHIPMENT</span>}
                      {usedForChecks && v.id === latest?.id && <span className="rounded-badge bg-ins px-1.5 py-px text-[10px] font-semibold text-in" title="The checks on this document read the newest file">Newest, used for checks</span>}
                      {v.status === 'Superseded' && <span className="rounded-badge bg-surface-2 px-1.5 py-px text-[10px] font-semibold text-muted">SUPERSEDED</span>}
                      {v.approved_at && <span className="text-[10px] text-ok" title={`${v.approved_by_name ?? ''} ${fmtDateTime(v.approved_at)}`}>Approved</span>}
                      {v.visible_to_portal && (held[slot.key]
                        ? <span className="inline-flex items-center gap-0.5 text-[11px] text-wa"><Globe2 size={10} className="shrink-0" /> Sent, but the customer does not see it now. {held[slot.key]}</span>
                        : <span className="inline-flex items-center gap-0.5 text-[10px] text-link"><Globe2 size={10} /> Sent to customer</span>)}
                      {shutCerts.has(v.storage_path) ? <span className="text-[11px] font-medium text-er">Not signed</span> : <>
                        <Button size="sm" variant="ghost" onClick={() => void view(v)}>View</Button>
                        <Button size="sm" variant="ghost" onClick={() => void view(v, true)}>Download</Button>
                      </>}
                      {v.status !== 'Superseded' && compareSource(slot.key) && <Button size="sm" variant="ghost" onClick={() => setCmp(cmp === v.id ? null : v.id)}>Compare with {compareSource(slot.key)!.label}</Button>}
                      {canPortal && v.status !== 'Superseded' && !shutCerts.has(v.storage_path) && (v.visible_to_portal || portalSlotOk(slot.key)) && <Button size="sm" variant="ghost" onClick={() => void portal(v)} title="The customer sees this file in their portal">{v.visible_to_portal ? 'Take back from customer' : 'Send to customer'}</Button>}
                      {canMove(v) && moving?.id !== v.id && <Button size="sm" variant="ghost" onClick={() => setMoving({ id: v.id, to: '' })} title="It belongs under another document">Move</Button>}
                      {moving?.id === v.id && (
                        <span className="flex w-full flex-wrap items-center gap-2">
                          <Select aria-label="Move this file to" className="!w-56 !py-1 text-xs" value={moving.to} onChange={(e) => setMoving({ id: v.id, to: e.target.value })}>
                            <option value="">Move to…</option>
                            {rows.filter((r) => !r.legacy && r.slot.key !== v.slot && !['MSDS', 'CAN', 'AWB'].includes(r.slot.key)).map((r) => <option key={r.slot.key} value={r.slot.key}>{r.slot.label}</option>)}
                          </Select>
                          <Button size="sm" disabled={!moving.to} onClick={() => void move(v, moving.to as SlotDef['key'])}>Move</Button>
                          <Button size="sm" variant="ghost" onClick={() => setMoving(null)}>Cancel</Button>
                        </span>
                      )}
                      {canRemove(v) && deleting !== v.id && <button type="button" onClick={() => askRemove(v.id)} className="text-muted hover:text-accent-coral" title="Remove this file"><Trash2 size={13} /></button>}
                      {deleting === v.id && (
                        <span className="flex w-full items-center gap-2">
                          <TextInput className="!py-1 text-[12px]" placeholder={filing ? 'Why is it removed?' : 'Reason (optional)'} aria-label="Reason for removing" value={reason} onChange={(e) => setReason(e.target.value)} />
                          <Button size="sm" disabled={filing && reason.trim().length < 3} onClick={() => void remove(v)}>Remove</Button>
                          <Button size="sm" variant="ghost" onClick={() => { setDeleting(null); setRowErr(null) }}>Cancel</Button>
                        </span>
                      )}
                      {rowErr?.id === v.id && <p className="w-full font-medium text-er" role="alert" data-testid="doc-row-error">{rowErr.text}</p>}
                      {cmp === v.id && compareSource(slot.key) && <div className="w-full"><SiBlCompare source={compareSource(slot.key)!.file} sourceLabel={compareSource(slot.key)!.label} draft={v} draftLabel={slot.label} onClose={() => setCmp(null)} /></div>}
                    </div>
                  ))}
                </div>
              )}
            </li>
          )
  }
}

/** A first guess at a dropped file's type from its name (the person can change it before uploading). */
function guessSlot(name: string, allowed: string[]): string {
  const n = name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ')
  const has = (re: RegExp) => re.test(` ${n} `)
  const pick = (k: string) => (allowed.includes(k) ? k : '')
  const draft = has(/ DRAFT | DFT /)
  if (has(/ HBL | HOUSE /)) return pick(draft ? 'HBL_DRAFT' : 'HBL')
  if (has(/ MBL | MASTER /) || has(/ OBL /)) return pick(draft ? 'MBL_DRAFT' : 'MBL')
  if (has(/ SI | SHIPPING INSTRUCTION/)) return pick('SI')
  if (has(/ DO | DELIVERY ORDER /)) return pick('DO')
  if (has(/ SB | SHIPPING BILL /)) return pick('SHIPPING_BILL')
  if (has(/ VGM /)) return pick('VGM')
  if (has(/ CLP /)) return pick('CLP')
  if (has(/ LEO /)) return pick('LEO')
  if (has(/ MSDS /)) return pick('MSDS')
  if (has(/ CRO /)) return pick('CRO_FILE')
  if (has(/ PRE ALERT /)) return pick('PRE_ALERT')
  if (has(/ INVOICE | PACKING | CI | PL /)) return pick('CI_PL')
  if (has(/ BOOKING /)) return pick('BOOKING_COPY')
  if (has(/ INSURANCE /)) return pick('INSURANCE_CERT')
  if (has(/ COO | ORIGIN /)) return pick('COO')
  return ''
}
