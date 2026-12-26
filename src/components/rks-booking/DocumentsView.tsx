import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Lock } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useCompanyKind } from '../../lib/company'
import { useAccess } from '../../lib/access'
import { listFiles, type DocFile, type SlotKey } from '../../lib/ffDocs'
import { hideHblDraftFromPortal, listHblDraftReviews, sendHblDraftToPortal, NEEDS_0650, type HblDraftReview } from '../../lib/hblDraftReview'
import { COMPARE_FIELDS, compareValueOf, readCompare, sameValue, teachCompare, type CompareField, type CompareValues } from '../../lib/docCompare'
import { BlShowWhere } from '../ff/BlShowWhere'
import { replay } from '../../lib/motionKit'
import { MapPin } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import { blockReason, useFfGate } from '../../lib/kycBlock'
import { RksDocumentsTab } from '../ff/RksDocumentsTab'
import { BlCheckCard } from './BlCheckCard'
import { IssueDocumentDialog } from '../ff/IssueDocumentDialog'
import { ReleaseStrip } from '../invoicing/InvoicingPanel'
import { BkCard, Chip, bkDate, bkDateTime } from './ui'
import { recordHblDraftCheck } from '../../lib/systemCheck'
import { RELEASE_TYPES, loadReleaseType, releaseLabel, setBlType, type BlChoice } from '../../lib/blPending'

const live = (files: DocFile[], slot: SlotKey) => files.filter((x) => x.slot === slot && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0]

/** The import documents that must be in before the arrival notice goes: MBL and HBL (1018, Ameya 14 Dec: the invoice and packing list are no longer needed). */
const BEFORE_CAN: { label: string; slot: SlotKey }[] = [
  { label: 'MBL', slot: 'MBL' }, { label: 'HBL', slot: 'HBL' },
]

/**
 * 11 Documents (T3). Counts, then for imports the arrival notice gate (locked until MBL and HBL are in,
 * with what is missing), then the SI against HBL draft check (runs as soon as both files are there), then the full checklist
 * with dates, status and upload (13 items for import). Issue keeps its tick; nothing on this tab needs an approval (15 Dec).
 */
export function DocumentsView({ shipment: f, canSeeInvoices, onChanged }: { shipment: FfShipment; canSeeInvoices: boolean; onChanged?: () => void }) {
  const [files, setFiles] = useState<DocFile[] | null>(null)
  const [tick, setTick] = useState(0)
  // the checklist reloads itself after its own changes; it is remounted only after a change made in the cards above it
  const [outer, setOuter] = useState(0)
  const load = useCallback(async () => { if (f.dbId) setFiles(await listFiles(f.dbId)) }, [f.dbId])
  useEffect(() => { void load() }, [load, tick])
  const changed = () => { setTick((t) => t + 1); onChanged?.() }
  const changedAbove = () => { setOuter((t) => t + 1); changed() }
  const imp = f.bookingType === 'Import'

  return (
    <div className="space-y-4">
      {f.dbId && canSeeInvoices && <ReleaseStrip ff={{ id: f.dbId }} />}
      {/* 19 Dec (Ameya): the BL check card moved to the end of the page, below the checklist */}
      {files && imp && <ArrivalNoticeGate shipment={f} files={files} onIssued={changedAbove} />}
      {String(f.mode ?? '').startsWith('Sea') && f.dbId && <ReleaseTypeCard shipment={f} />}
      {files && <SiHblCheck shipment={f} files={files} onChanged={changedAbove} />}
      {/* 180: the counts are shown once, in the checklist's own first line, not again in this header */}
      <BkCard title="Checklist">
        <RksDocumentsTab key={outer} shipment={f} onChanged={changed} />
      </BkCard>
      {files && <BlCheckCard shipment={f} files={files} onChanged={changed} />}
    </div>
  )
}

/**
 * Release type (Ameya, 19 Dec): Original, Seaway or Telex. Kept on the BL step of the lifecycle (the same value the lifecycle step
 * and the BL pending list read), so setting it here shows there too. Sea bookings only, as the BL step is.
 */
function ReleaseTypeCard({ shipment: f }: { shipment: FfShipment }) {
  const access = useAccess(), kinetic = useCompanyKind() === 'kinetic' && f.bookingType === 'Import' // its import steps have no BL step
  const closed = !!f.lcClosed || !!f.closedAt
  const canSet = access.can('rb.lifecycle.use') && !closed
  const [value, setValue] = useState<BlChoice | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    let ok = true
    if (f.dbId) void loadReleaseType(f.dbId, f.bookingType).then((c) => { if (ok) setValue(c) })
    return () => { ok = false }
  }, [f.dbId, f.bookingType])
  const pick = async (c: BlChoice) => {
    if (!f.dbId || c === value) return
    setBusy(true); setErr('')
    const e = await setBlType(f.dbId, c)
    setBusy(false)
    if (e) { setErr(e); return }
    setValue(c)
  }
  return (
    <BkCard title="Release type" tag={value ? <Chip kind="outline">{releaseLabel(value)}</Chip> : value === null ? <Chip kind="hold">Not set</Chip> : undefined}>
      {value === undefined ? <p className="bk-caption">Loading</p> : canSet ? (
        <div role="radiogroup" aria-label="Release type" className="flex flex-wrap gap-2" data-testid="release-type">
          {RELEASE_TYPES.map((r) => (
            <button key={r.value} type="button" role="radio" aria-checked={value === r.value} disabled={busy} onClick={() => void pick(r.value)}
              className={`bk-btn bk-btn-sm ${value === r.value ? 'bk-btn-primary' : ''}`}>{r.label}</button>
          ))}
        </div>
      ) : (
        <p className="text-[13px]">{releaseLabel(value) ?? 'Not set'}</p>
      )}
      {err && <p className="bk-note bk-note-warn mt-2" role="alert">{err}</p>}
      <p className="bk-caption mt-2">
        {closed ? 'This booking is closed, so the release type cannot be changed.' : !access.can('rb.lifecycle.use') ? 'Documentation or an Admin sets the release type.' : kinetic ? 'Shown on the BL pending list.' : 'Shown on the BL pending list and on the BL step of the lifecycle.'}
      </p>
    </BkCard>
  )
}

function ArrivalNoticeGate({ shipment: f, files, onIssued }: { shipment: FfShipment; files: DocFile[]; onIssued: () => void }) {
  const access = useAccess()
  const canGenerate = access.can('rb.documents.generate.use')
  const [open, setOpen] = useState(false)
  const missing = BEFORE_CAN.filter((d) => !live(files, d.slot)).map((d) => d.label)
  const sent = live(files, 'CAN')
  const kyc = useFfGate(f.dbId)
  return (
    <BkCard
      title="Arrival notice"
      tag={sent ? <Chip kind="delivered">Sent {bkDate(sent.uploaded_at, true)}</Chip> : missing.length ? <Chip kind="hold">Locked</Chip> : <Chip kind="booked">Ready</Chip>}
      action={canGenerate ? (
        <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={missing.length > 0 || !!kyc?.blocked} onClick={() => setOpen(true)} title={kyc?.blocked ? `Blocked: ${blockReason(kyc)}` : missing.length ? `Missing: ${missing.join(', ')}` : undefined}>
          {(missing.length > 0 || !!kyc?.blocked) && <Lock size={12} aria-hidden="true" />}{sent ? 'Send again' : 'Send arrival notice'}
        </button>
      ) : undefined}
    >
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {BEFORE_CAN.map((d) => {
          const file = live(files, d.slot)
          return (
            <li key={d.label} className="flex items-center justify-between gap-2 rounded-chip border border-border px-3 py-2 text-[12px]">
              <span>{d.label}</span>
              {file ? <Chip kind="delivered">In {bkDate(file.uploaded_at, true)}</Chip> : <Chip kind="hold">{d.slot === 'MBL' || d.slot === 'HBL' ? 'Missing' : 'Needed first'}</Chip>}
            </li>
          )
        })}
      </ul>
      <p className="bk-caption mt-2">
        {missing.length ? `Locked until these are in: ${missing.join(', ')}.` : 'MBL and HBL are in. The notice opens as a draft for you to check before it is issued.'}
      </p>
      {!canGenerate && <p className="bk-caption mt-1">Documentation or an Admin issues the arrival notice.</p>}
      {open && <IssueDocumentDialog kind="CAN" shipment={f} onClose={() => setOpen(false)} onIssued={() => { setOpen(false); onIssued() }} />}
    </BkCard>
  )
}

function SiHblCheck({ shipment: f, files, onChanged }: { shipment: FfShipment; files: DocFile[]; onChanged: () => void }) {
  const access = useAccess()
  const canPortal = access.can('rb.documents.share_portal.use')
  const si = live(files, 'SI')
  const draft = live(files, 'HBL_DRAFT')
  const [vals, setVals] = useState<{ a: CompareValues; b: CompareValues; unread: boolean; sa: boolean; sb: boolean; ka: string | null; kb: string | null } | null>(null)
  // 19 Dec (Ameya): "not found" on either file can be shown on the page (Show where); the place is kept per layout (SQL 2043)
  const canTeach = access.can('rb.documents.check_bl.use')
  const [teach, setTeach] = useState<{ side: 'a' | 'b'; field: CompareField } | null>(null)
  const [ask, setAsk] = useState(false)
  const [agentEmail, setAgentEmail] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    setVals(null)
    if (!si || !draft) return
    let ok = true
    void Promise.all([readCompare(si, { hints: true }).catch(() => null), readCompare(draft, { hints: true }).catch(() => null)]).then(([x, y]) => {
      if (!ok) return
      setVals({ a: x?.values ?? ({} as CompareValues), b: y?.values ?? ({} as CompareValues), unread: !x || !y || x.scanned || y.scanned, sa: !x || x.scanned, sb: !y || y.scanned, ka: x?.layoutKey ?? null, kb: y?.layoutKey ?? null })
    })
    return () => { ok = false }
  }, [si?.id, draft?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!f.agentRef) return
    void supabase.from('agents').select('email').eq('id', f.agentRef).maybeSingle().then(({ data }) => setAgentEmail(((data as { email: string | null } | null)?.email ?? '').trim() || null))
  }, [f.agentRef])

  const diffs = useMemo(() => (vals ? COMPARE_FIELDS.filter((k) => !sameValue(vals.a[k] ?? '', vals.b[k] ?? '')) : []), [vals])
  // Change 8: keep the result, so the HBL draft mail to the customer carries "Approved by system" only when every field matched
  const passed = !!vals && !vals.unread && diffs.length === 0
  const kept = useRef<Promise<void> | null>(null)
  useEffect(() => {
    if (!vals || !si || !draft) return
    kept.current = recordHblDraftCheck(draft.id, si.id, passed, diffs.map(String))
  }, [vals]) // eslint-disable-line react-hooks/exhaustive-deps
  const label = f.bookingType === 'Export' ? 'SI from shipper' : 'SI'
  /** what a person showed for one field on one file goes into this check at once (and the place is kept for the layout) */
  const takeShown = (side: 'a' | 'b', field: CompareField, text: string) => setVals((v) => {
    if (!v) return v
    const next = { ...v[side], [field]: compareValueOf(field, text) }
    const sa = side === 'a' ? v.sa && COMPARE_FIELDS.some((k) => !next[k]) : v.sa
    const sb = side === 'b' ? v.sb && COMPARE_FIELDS.some((k) => !next[k]) : v.sb
    return { ...v, [side]: next, sa, sb, unread: sa || sb }
  })
  const showBtn = (side: 'a' | 'b', k: CompareField) => canTeach && f.dbId
    ? <button type="button" className="ml-1 inline-flex items-center gap-1 rounded-btn border border-line px-1.5 py-0.5 text-[11px] text-heading hover:bg-surface-2" onClick={() => setTeach({ side, field: k })} data-testid="cmp-show-where-open"><MapPin size={11} /> Show where</button>
    : null
  const mail = vals && diffs.length
    ? `Please correct the HBL draft for ${f.ref} to match the SI:\n\n${diffs.map((k) => `${k}: SI says "${vals.a[k] || 'not given'}", HBL draft says "${vals.b[k] || 'not given'}"`).join('\n')}\n\nThank you.`
    : ''
  // W3: the customer's answer to the HBL draft on the portal (0650). undefined = loading, null = 0650 not applied
  const [reviews, setReviews] = useState<HblDraftReview[] | null | undefined>(undefined)
  const loadReviews = useCallback(async () => { if (f.dbId) setReviews(await listHblDraftReviews(f.dbId)) }, [f.dbId])
  useEffect(() => { void loadReviews() }, [loadReviews, draft?.id, draft?.visible_to_portal])
  const current = draft && reviews ? reviews.find((r) => r.doc_file_id === draft.id && r.status !== 'Withdrawn') : undefined
  const [sending, setSending] = useState(false)
  const portal = async (send: boolean) => {
    if (!draft) return
    setSending(true)
    if (send && kept.current) await kept.current
    const r = send ? await sendHblDraftToPortal(draft.id) : await hideHblDraftFromPortal(draft.id)
    setSending(false)
    setMsg(r.message)
    await loadReviews()
    onChanged()
  }

  return (
    <BkCard
      title={`${label} against HBL draft`}
      tag={!si || !draft ? undefined : !vals ? <span className="bk-caption">Checking</span> : vals.unread ? <Chip kind="customs">Check by eye</Chip> : diffs.length ? <Chip kind="hold">{diffs.length} mismatch{diffs.length === 1 ? '' : 'es'}</Chip> : <Chip kind="delivered">Matches</Chip>}
      action={draft && canPortal ? (
        <div className="flex flex-wrap gap-2">
          {(!draft.visible_to_portal || (reviews && !current)) && <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={sending} onClick={() => void portal(true)}>{draft.visible_to_portal ? 'Ask customer to approve' : 'Send to customer portal'}</button>}
          {draft.visible_to_portal && <button type="button" className="bk-btn bk-btn-sm" disabled={sending} onClick={() => void portal(false)}>{current?.status === 'Waiting' ? 'Take back from portal' : 'Hide from customer portal'}</button>}
        </div>
      ) : undefined}
    >
      {!si || !draft ? (
        <p className="bk-muted text-[13px]">The check runs when both are uploaded. {!si ? `${label} not uploaded yet. ` : ''}{!draft ? 'HBL draft not uploaded yet.' : ''}</p>
      ) : !vals ? <p className="bk-caption">Reading both files</p> : (
        <>
          <div className="overflow-x-auto">
            <table className="bk-table phone-cards cmp-cards min-w-[36rem]" style={{ '--says-a': `"${label} says"` } as CSSProperties}>
              <thead><tr><th>Field</th><th>{label} says</th><th>HBL draft says</th><th aria-label="Result" /></tr></thead>
              <tbody>
                {COMPARE_FIELDS.map((k) => {
                  const bad = diffs.includes(k)
                  return (
                    <tr key={k} data-cmp-field={k} style={bad ? { background: 'var(--chip-hold-bg)' } : undefined}>
                      <td className="bk-muted">{k}</td>
                      <td>{vals.a[k] || <><span className="bk-caption">not found</span>{showBtn('a', k)}</>}</td>
                      <td>{vals.b[k] || <><span className="bk-caption">not found</span>{showBtn('b', k)}</>}</td>
                      <td className="text-right">{bad ? <Chip kind="hold">Mismatch</Chip> : <Chip kind="outline">Same</Chip>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {vals.unread && <p className="bk-note bk-note-warn mt-2">One file has no readable text (scanned). Compare it by eye.</p>}
          {canPortal && (passed
            ? <p className="bk-caption mt-2">The mail to the customer ends with: Approved by system: HBL draft checked against the SI.</p>
            : <p className="bk-note bk-note-warn mt-2">No Approved by system line on the mail to the customer: {vals.unread ? 'one file could not be read, so the system could not check it' : `${diffs.length} mismatch${diffs.length === 1 ? '' : 'es'} with the ${label} (${diffs.join(', ')})`}.</p>)}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {diffs.length > 0 && <button type="button" className="bk-btn bk-btn-sm" onClick={() => setAsk((v) => !v)}>Ask agent to correct</button>}
            <span className="bk-caption">Approving the HBL draft is done on its row in the checklist below, after "I have checked the differences".</span>
          </div>
          {ask && (
            <div className="mt-3 space-y-2">
              <p className="bk-label">Message to {f.agentName || 'the overseas agent'}{agentEmail ? ` (${agentEmail})` : ''}. Nothing is sent from here.</p>
              <textarea className="bk-input" rows={Math.min(10, diffs.length + 4)} readOnly value={mail} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className="bk-btn bk-btn-sm" onClick={() => { void navigator.clipboard?.writeText(mail).then(() => setMsg('Copied.'), () => setMsg('Copy did not work: select the text and copy it.')) }}>Copy</button>
                {agentEmail && <a className="bk-btn bk-btn-sm" href={`mailto:${agentEmail}?subject=${encodeURIComponent(`HBL draft correction: ${f.ref}`)}&body=${encodeURIComponent(mail)}`}>Open in my mail</a>}
                {!agentEmail && <span className="bk-caption self-center">The agent has no email in the master.</span>}
              </div>
            </div>
          )}
        </>
      )}
      {draft && <CustomerApproval draftVersion={draft.version} onPortal={draft.visible_to_portal} current={current} reviews={reviews} />}
      {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
      {teach && si && draft && f.dbId && (() => {
        const file = teach.side === 'a' ? si : draft
        const docName = teach.side === 'a' ? label : 'HBL draft'
        return (
          <BlShowWhere file={file} slot={file.slot === 'SI' ? 'SI' : 'HBL_DRAFT'} field={teach.field} label={teach.field.toLowerCase()} docName={docName} ffId={f.dbId}
            issue={`The ${teach.field.toLowerCase()} was not found on the ${docName}.`}
            onClose={() => setTeach(null)}
            onDone={(_c, m) => {
              setTeach(null); setMsg(m)
              // RKS motion 41: the field just shown comes into view and flashes (replay checks motionOn)
              const fld = teach.field
              window.setTimeout(() => { const el = document.querySelector(`[data-cmp-field="${fld}"]`); if (el) { el.scrollIntoView({ block: 'nearest' }); replay(el, 'm-flash', 1300) } }, 200)
            }}
            save={async (page, box, text, src) => {
              takeShown(teach.side, teach.field, text)
              const r = await teachCompare({ file, field: teach.field, page, box, text, src, ffId: f.dbId!, layoutKey: teach.side === 'a' ? vals?.ka : vals?.kb })
              return r.error ? { msg: `Used for this check. ${r.error}` } : r
            }} />
        )
      })()}
    </BkCard>
  )
}

const STATUS_CHIP: Record<string, { kind: 'booked' | 'delivered' | 'hold' | 'outline'; label: string }> = {
  Waiting: { kind: 'booked', label: 'Waiting for customer' },
  Approved: { kind: 'delivered', label: 'Approved by customer' },
  Correction: { kind: 'hold', label: 'Correction asked' },
  Withdrawn: { kind: 'outline', label: 'Taken back' },
}

/** W3: where the newest HBL draft stands with the customer, then earlier rounds (who sent, who answered, when, what they asked). */
function CustomerApproval({ draftVersion, onPortal, current, reviews }: { draftVersion: number; onPortal: boolean; current?: HblDraftReview; reviews: HblDraftReview[] | null | undefined }) {
  const [all, setAll] = useState(false)
  if (reviews === undefined) return null
  const earlier = (reviews ?? []).filter((r) => r !== current)
  return (
    <div className="mt-4 border-t border-border pt-3">
      <p className="bk-label">Customer approval</p>
      {reviews === null ? (
        <p className="bk-caption mt-1">{onPortal ? 'This draft is on the customer portal. ' : ''}{NEEDS_0650}</p>
      ) : !current ? (
        <p className="bk-muted mt-1 text-[13px]">{onPortal ? `HBL draft version ${draftVersion} is on the portal, but the customer has not been asked to approve it. Press Ask customer to approve.` : `HBL draft version ${draftVersion} has not been sent to the customer yet.`}</p>
      ) : (
        <ReviewRow r={current} />
      )}
      {earlier.length > 0 && (
        <div className="mt-2">
          <button type="button" className="bk-caption underline" onClick={() => setAll((v) => !v)}>{all ? 'Hide earlier rounds' : `Earlier rounds (${earlier.length})`}</button>
          {all && <ul className="mt-2 space-y-2">{earlier.map((r) => <li key={r.id}><ReviewRow r={r} /></li>)}</ul>}
        </div>
      )}
    </div>
  )
}

function ReviewRow({ r }: { r: HblDraftReview }) {
  const c = STATUS_CHIP[r.status] ?? STATUS_CHIP.Waiting
  return (
    <div className="mt-1 space-y-1 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Chip kind={c.kind}>{c.label}</Chip>
        <span className="bk-muted">Version {r.version} · sent {bkDateTime(r.sent_at)} by {r.sent_by_name || 'staff'}</span>
      </div>
      {r.decided_at && (
        <p>{r.status === 'Approved' ? 'Approved' : 'Correction asked'} by <span className="font-medium">{r.decided_by_name || 'customer'}</span>{r.decided_by_party ? ` (${r.decided_by_party})` : ''} on {bkDateTime(r.decided_at)}</p>
      )}
      {r.status === 'Correction' && r.correction && <p className="bk-note bk-note-warn whitespace-pre-wrap">{r.correction}</p>}
      {r.withdrawn_at && <p className="bk-caption">Taken back {bkDateTime(r.withdrawn_at)} by {r.withdrawn_by_name || 'staff'}{r.status === 'Withdrawn' ? ' before the customer answered' : ''}.</p>}
    </div>
  )
}
