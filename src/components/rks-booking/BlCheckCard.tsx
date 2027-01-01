import { agreeWords } from '../../lib/bookingChecks'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { AlertTriangle, CheckCircle2, HelpCircle, MapPin, Minus, RotateCw, ShieldAlert } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { confirmBlCheck, listBlChecks, runBlCheck, type BlCheck } from '../../lib/blReader'
import { BL_FIELDS, type BlRead } from '../../lib/blParse'
import { checkRules, compareHblMbl, compareHblSi, compareWithBooking, type BookingFacts, type BlRule, type CompareRow, type RowStatus } from '../../lib/blCompare'
import { loadBlRules } from '../../lib/blRules'
import { OTHER_SHIPMENT, otherShipment, planBlSync, planHblSi, SYNC_LABEL, type SyncField } from '../../lib/blSyncPlan'
import { applyBlSync, bookingNow, containersToAdd, hasSomethingToSync, lastSync, outcomeText, takeContainers, type SecondDoc, type SyncOutcome } from '../../lib/blSync'
import { siReadOf } from '../../lib/blAuto'
import { cleanRead, READER_VERSION } from '../../lib/blParse'
import { useOwnBlDetails } from '../../lib/blOwn'
import { useFfKind } from '../../lib/company'
import type { BookingNow } from '../../lib/blSyncPlan'
import type { FillResult } from '../../lib/blRules'
import { shownNo } from '../../lib/containerSlots'
import type { DocFile } from '../../lib/ffDocs'
import type { FfShipment } from '../../lib/types'
import { Button } from '../ui/Button'
import { containersOnBoth, oneDocOnly } from '../../lib/blPair'
import { OneDocFlag } from './OneDocFlag'
import { BkCard, bkDateTime } from './ui'
import { useAccess } from '../../lib/access'
import { BlShowWhere } from '../ff/BlShowWhere'
import { replay } from '../../lib/motionKit'
import { TEACH_LABEL, teachFieldOf, type TeachField } from '../../lib/blTeach'

/** 19 Dec (Ameya): a field the reader could not read, which a person can show on the page. */
interface Unread { slot: 'HBL' | 'MBL'; field: TeachField; label: string }
/** The field a "could not read" row is about, or null when showing a place would not help. */
/** RKS motion 41: BL differences come in one after another, 120 ms apart (motion.css m-stagger, RKS only). */
const STAGGER_120 = { ['--m-step' as string]: '120ms' } as CSSProperties
const unreadField = (key: string): TeachField | null => teachFieldOf('', key === 'gross_weight' ? 'gross_weight_kg' : key)

/**
 * Final decisions (15 Dec), "BL check" card beside Arrival notice on the Documents tab: the last read of the HBL and of the MBL.
 * Every field the reader looks for shows the value read or "could not read"; each is held against the booking (live, so a later change on the
 * booking shows at once), the HBL against the MBL, and the Admin's BL check rules (Settings > Documents).
 *
 * 18 Dec (Siddharth): when both are read, "check both for the correct things" (RKS details on the MBL consignee and the HBL delivery agent,
 * HBL parties against the booking, containers and seals HBL against MBL), show every discrepancy at the top, and once there are none,
 * fill the booking (empty fields only) and Container info from the BLs by itself (blSyncPlan.ts, blSync.ts, SQL 1370). When a check could
 * not be made because a box could not be read, a person checks it on the PDF and presses Fill anyway.
 *
 * 19 Dec (Ameya): with an SI and no MBL, the HBL is checked against the SI instead (parties, containers, seals, packages, weights).
 *
 * 19 Dec (Ameya: "just like we show the system where the content is, we should be able to show it where data is when it cant read"):
 * every "could not read" (on the HBL, the MBL, HBL against MBL and the rules) has Show where. The person drags a box around the value on
 * the page (BlShowWhere: the PDF's text, else OCR of that box), checks it and saves; the check is read again with it, and the place is
 * kept for the BL's layout (bl_layout_hints, SQL 1498), so the next BL printed the same way is read there by itself. "Show where (5)" walks
 * through every field that could not be read, one after the other, with Skip.
 */
export function BlCheckCard({ shipment: f, files, onChanged }: { shipment: FfShipment; files: DocFile[]; onChanged: () => void }) {
  const [checks, setChecks] = useState<BlCheck[] | null>(null)
  const [rules, setRules] = useState<BlRule[]>([])
  const [boxes, setBoxes] = useState<BookingFacts['containers']>([])
  const [busy, setBusy] = useState<'' | 'HBL' | 'MBL'>('')
  const [progress, setProgress] = useState('')
  const [msg, setMsg] = useState('')
  const [outcome, setOutcome] = useState<SyncOutcome | null>(null)
  const [now, setNow] = useState<BookingNow | null>(null)
  const [synced, setSynced] = useState<Awaited<ReturnType<typeof lastSync>>>(null)
  const [syncing, setSyncing] = useState(false)
  const filledFor = useRef('')
  const rks = useFfKind() === 'rks', own = useOwnBlDetails()
  const canTeach = useAccess().can('rb.documents.check_bl.use')
  // the fields being shown one after the other, and which one is open
  const [teach, setTeach] = useState<{ list: Unread[]; i: number } | null>(null)

  const loadBoxes = useCallback(async () => {
    if (!f.dbId) return
    const { data } = await supabase.from('ff_containers').select('container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg').eq('ff_shipment_id', f.dbId).order('created_at').order('id')
    setBoxes(((data as { container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null }[] | null) ?? [])
      .map((c) => ({ no: shownNo(c.container_no), seal: c.seal_no, packages: c.packages, gross_kg: c.gross_weight_kg, net_kg: c.net_weight_kg, type: c.size_type })))
  }, [f.dbId])
  const load = useCallback(async () => {
    if (!f.dbId) return
    const [c, r, , n, ls] = await Promise.all([listBlChecks(f.dbId), loadBlRules(), loadBoxes(), bookingNow(f.dbId), lastSync(f.dbId).catch(() => null)])
    setChecks(c); setRules(r.rules); setNow(n); setSynced(ls)
  }, [f.dbId, loadBoxes])
  useEffect(() => { void load() }, [load, files])

  const last = useMemo(() => ({ HBL: checks?.find((c) => c.slot === 'HBL') ?? null, MBL: checks?.find((c) => c.slot === 'MBL') ?? null }), [checks])
  // 19 Dec: an SI and no MBL: the HBL is checked against the SI
  const siFile = useMemo(() => files.some((x) => x.slot === 'MBL' && x.status !== 'Superseded') ? undefined : files.filter((x) => x.slot === 'SI' && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0], [files])
  const [siRead, setSiRead] = useState<BlRead | null>(null)
  useEffect(() => {
    let gone = false
    setSiRead(null)
    if (siFile && last.HBL?.read && !last.HBL.read._scanned) void siReadOf(siFile, f).then((r) => { if (!gone) setSiRead(r) })
    return () => { gone = true }
  }, [siFile, last.HBL, f])
  const second: SecondDoc | null = last.MBL ?? (siFile && siRead ? { id: null, read: siRead, key: `si:${siFile.id}:${READER_VERSION}` } : null)
  const secondName: 'MBL' | 'SI' = last.MBL || !siFile ? 'MBL' : 'SI'
  const facts: BookingFacts = useMemo(() => ({
    hblNo: f.hblNo, mblNo: f.mblNo, shipper: f.shipper, consignee: f.consignee, notifyParty: f.notifyParty, vessel: f.vesselName, voyage: f.voyageNo,
    pol: f.portOfLoading || f.origin, pod: f.destination, fpod: f.fpod, packages: f.packages, grossKg: f.grossWeightKg, netKg: f.netWeightKg,
    freightTerms: { HBL: f.hblFreightTerms, MBL: f.mblFreightTerms }, bookingType: f.bookingType ?? null, containers: boxes,
  }), [f, boxes])

  // both BLs read: the checks, and what would be filled
  const plan = useMemo(() => {
    const h = last.HBL?.read; const m = second?.read
    if (!h || !m || h._scanned || m._scanned || !now) return null
    return secondName === 'SI' ? planHblSi(h, m, facts, now, own) : planBlSync(h, m, facts, now, own)
  }, [last, second, secondName, facts, now, own])
  // 19 Dec (Ameya): a container on one BL only is never added to Container info; it is flagged here
  const oneDoc = useMemo(() => {
    const h = last.HBL?.read; const m = second?.read
    return h && m && !h._scanned && !m._scanned ? oneDocOnly(containersOnBoth(h, m), secondName) : []
  }, [last, second, secondName])
  const sync = useCallback(async (source: 'auto' | 'manual') => {
    const h = last.HBL; const m = second
    if (!f.dbId || !h || !m || !plan) return
    setSyncing(true)
    try {
      if (source === 'auto' && !(await hasSomethingToSync(f.dbId, h.read, m.read, plan))) return
      const o = await applyBlSync(f.dbId, h, m, plan, source)
      if (source === 'auto' && o.error === 'Not allowed.') return   // no BL check permission: the checks still show, nothing is filled
      setOutcome(o)
      if (!o.nothing) { await load(); onChanged() }
    } finally { setSyncing(false) }
  }, [last, second, plan, f.dbId, load, onChanged])
  // kr/149: the HBL of another shipment gives nothing by itself; its containers only when a person takes them
  const foreign = useMemo(() => !!now && otherShipment(last.HBL?.read, facts), [now, last, facts])
  const [canTake, setCanTake] = useState(false)
  useEffect(() => {
    let live = true
    setCanTake(false)
    const h = last.HBL
    if (foreign && f.dbId && h) void containersToAdd(f.dbId, h.read, second?.read ?? h.read).then((y) => { if (live) setCanTake(y) }, () => undefined)
    return () => { live = false }
  }, [foreign, last, second, f.dbId, boxes])
  const take = async () => {
    const h = last.HBL
    if (!f.dbId || !h || syncing) return
    setSyncing(true)
    try {
      const o = await takeContainers(f.dbId, h, second, plan)
      setOutcome(o)
      if (!o.nothing) { await load(); onChanged() }
    } finally { setSyncing(false) }
  }
  // nothing disagrees and everything was confirmed: fill the booking by itself (once per pair of reads)
  useEffect(() => {
    const h = last.HBL; const m = second
    if (!plan?.ready || !h || !m) return
    const key = `${h.id}:${m.id ?? m.key}`
    if (filledFor.current === key) return
    filledFor.current = key
    void sync('auto')
  }, [plan, last, second, sync])

  const latestFile = (slot: 'HBL' | 'MBL') => files.filter((x) => x.slot === slot && x.status !== 'Superseded').sort((a, b) => b.version - a.version)[0]
  const readAgain = async (slot: 'HBL' | 'MBL') => {
    const file = latestFile(slot)
    if (!file) { setMsg(`No ${slot} is uploaded yet.`); return }
    setBusy(slot); setMsg(''); setProgress('')
    const r = await runBlCheck(file, f, setProgress)
    setBusy(''); setProgress('')
    if (r.error) setMsg(r.error)
    else { filledFor.current = ''; setOutcome(null); await load() }
  }

  const ruleResults = useMemo(() => checkRules(rules, { HBL: last.HBL?.read ?? null, MBL: last.MBL?.read ?? null }, facts), [rules, last, facts])
  const failing = ruleResults.filter((r) => r.status === 'fails')
  const hasFile = (slot: 'HBL' | 'MBL') => !!latestFile(slot)
  const startTeach = (list: Unread[], from = 0) => {
    const seen = new Set<string>()
    const l = list.filter((u) => { const k = `${u.slot}:${u.field}`; if (seen.has(k) || !latestFile(u.slot) || !last[u.slot]) return false; seen.add(k); return true })
    if (l.length) { setMsg(''); setTeach({ list: l, i: Math.min(from, l.length - 1) }) }
  }
  const nextTeach = () => setTeach((t) => (t && t.i + 1 < t.list.length ? { ...t, i: t.i + 1 } : null))
  const showing = teach ? teach.list[teach.i] : null
  // RKS motion 41: once a field has been shown on the page, its row comes into view and flashes (replay checks motionOn)
  const flashShown = (u: Unread) => window.setTimeout(() => {
    const el = document.querySelector(`[data-bl-field="${u.slot}:${u.field}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'nearest' })
    replay(el, 'm-flash', 1300)
  }, 350)

  if (checks === null) return null
  return (
    <BkCard title="BL check" tag={failing.length ? <span className="text-[12px] font-medium text-accent-coral">{failing.length} rule{failing.length === 1 ? '' : 's'} not met</span> : undefined}>
      <div className="space-y-3" data-testid="bl-check-card">
        {!last.HBL && !last.MBL && <p className="text-[12.5px] text-muted">Upload the HBL or MBL (PDF, scan or photo) and it is read here by itself. Nothing has been read yet.</p>}
        {foreign && <div className="space-y-2 rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-[12.5px] text-accent-coral" role="status" data-testid="bl-other-shipment">
          <p className="flex items-start gap-2 font-semibold"><ShieldAlert size={14} className="mt-0.5 shrink-0" /><span>{OTHER_SHIPMENT}</span></p>
          {canTake && canTeach && <div className="flex flex-wrap items-center gap-2"><Button size="sm" variant="secondary" disabled={syncing} onClick={() => void take()} data-testid="bl-take-anyway">{syncing ? 'Taking…' : 'Take the containers anyway'}</Button><span className="text-[11.5px] text-muted">Only if this is the right BL. Nothing else is changed.</span></div>}
          {!plan && outcome && <p className={outcome.error ? 'text-accent-coral' : 'text-heading'}>Booking: {outcomeText(outcome)}.</p>}
        </div>}
        {plan && <SyncBlock plan={plan} second={secondName} outcome={outcome} synced={synced} syncing={syncing} onFill={() => void sync('manual')} />}
        <OneDocFlag boxes={oneDoc} have={boxes.map((b) => String(b.no ?? '').replace(/\s+/g, '').toUpperCase()).filter(Boolean)} />
        {failing.length > 0 && (
          <div className="m-stagger space-y-1 rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-[12.5px] text-accent-coral" style={STAGGER_120} data-testid="bl-rule-flag">
            {failing.map((r, i) => <div key={i} className="flex items-start gap-2"><ShieldAlert size={14} className="mt-0.5 shrink-0" /><span><b>{r.rule.label}</b> ({r.slot}): {r.detail}</span></div>)}
          </div>
        )}
        {(['HBL', 'MBL'] as const).map((slot) => {
          const c = last[slot]
          if (!c && !hasFile(slot)) return null
          return (
            <SlotBlock key={slot} slot={slot} check={c} facts={facts} busy={busy === slot} progress={busy === slot ? progress : ''} canRead={hasFile(slot) && !busy} onRead={() => void readAgain(slot)} onSeen={rks && canTeach ? load : undefined}
              onShow={canTeach && hasFile(slot) ? startTeach : undefined} />
          )
        })}
        {last.HBL?.read && second?.read && <HblMbl h={last.HBL.read} m={second.read} second={secondName} fill={outcome?.fill ?? null} onShow={canTeach ? startTeach : undefined} />}
        {ruleResults.length > 0 && (
          <details className="rounded-btn border border-line bg-surface">
            <summary className="cursor-pointer px-3 py-2 text-[12.5px] font-semibold text-heading">BL check rules · {ruleResults.filter((r) => r.status === 'passes').length} of {ruleResults.length} met</summary>
            <ul className="space-y-1 border-t border-line px-3 py-2 text-[12px]">
              {ruleResults.map((r, i) => (
                <li key={i} className="flex items-start gap-2">
                  {r.status === 'passes' ? <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-ok" /> : r.status === 'fails' ? <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-coral" /> : <HelpCircle size={13} className="mt-0.5 shrink-0 text-wa" />}
                  <span className="min-w-0 flex-1"><span className="text-heading">{r.rule.label}</span> <span className="text-muted">({r.slot}) {r.detail}</span></span>
                  {(() => {
                    const fd = r.status === 'could not read' && (r.slot === 'HBL' || r.slot === 'MBL') && r.rule.field ? unreadField(r.rule.field) : null
                    return fd && canTeach && hasFile(r.slot as 'HBL' | 'MBL') ? <ShowWhereBtn onClick={() => startTeach([{ slot: r.slot as 'HBL' | 'MBL', field: fd, label: TEACH_LABEL[fd] ?? fd }])} /> : null
                  })()}
                </li>
              ))}
            </ul>
          </details>
        )}
        {msg && <p className={`text-[12px] ${/^Saved/.test(msg) ? 'text-ok' : 'text-accent-coral'}`}>{msg}</p>}
      </div>
      {showing && teach && f.dbId && latestFile(showing.slot) && last[showing.slot] && (
        <BlShowWhere file={latestFile(showing.slot)} check={last[showing.slot]} slot={showing.slot} field={showing.field} ffId={f.dbId}
          issue={`The ${showing.slot} ${showing.label} could not be read.`} step={teach.list.length > 1 ? `${teach.i + 1} of ${teach.list.length}` : undefined}
          bookingBoxes={boxes.map((b) => String(b.no ?? '').replace(/\s+/g, '').toUpperCase())}
          onSkip={teach.i + 1 < teach.list.length ? nextTeach : undefined}
          onClose={() => { setTeach(null); void load() }}
          onDone={(c, m) => { if (c) setChecks((p) => [c, ...(p ?? []).filter((x) => x.id !== c.id)]); setMsg(m); filledFor.current = ''; setOutcome(null); void load(); onChanged(); flashShown(showing); nextTeach() }} />
      )}
    </BkCard>
  )
}

function ShowWhereBtn({ onClick, title }: { onClick: () => void; title?: string }) {
  return <button type="button" className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-btn border border-line px-1.5 py-0.5 font-sans text-[11px] text-heading hover:bg-surface-2" title={title ?? 'Drag a box around it on the page so it can be read'} onClick={onClick} data-testid="bl-show-where-open"><MapPin size={11} /> Show where</button>
}

const icon = (s: RowStatus | 'none') => s === 'match' ? <CheckCircle2 size={13} className="text-ok" /> : s === 'differs' ? <AlertTriangle size={13} className="text-accent-coral" /> : s === 'could not read' ? <HelpCircle size={13} className="text-wa" /> : <Minus size={13} className="text-muted" />

function SlotBlock({ slot, check, facts, busy, progress, canRead, onRead, onShow, onSeen }: { /** RKS, with the BL check right: a difference can be marked as seen */ onSeen?: () => Promise<void>; slot: 'HBL' | 'MBL'; check: BlCheck | null; facts: BookingFacts; busy: boolean; progress: string; canRead: boolean; onRead: () => void; onShow?: (list: Unread[], from?: number) => void }) {
  const read: BlRead | null = check?.read ?? null
  const cmp = useMemo(() => (read ? compareWithBooking(slot, cleanRead(read), facts) : []), [read, slot, facts])
  const byKey = new Map(cmp.map((r) => [r.key, r]))
  const rows: CompareRow[] = read ? [
    ...BL_FIELDS.map((fd) => byKey.get(fd.key) ?? { key: fd.key, label: fd.label, bl: (read[fd.key] as string | null | undefined) ?? null, other: null, status: ((read[fd.key] ? 'not on booking' : 'could not read') as RowStatus) }),
    ...cmp.filter((r) => !BL_FIELDS.some((fd) => fd.key === r.key)),
  ].map((r) => (r.key === 'bl_no' && byKey.get('bl_no') ? { ...byKey.get('bl_no')!, label: `${slot} number` } : r)) : []
  const diffs = cmp.filter((r) => r.status === 'differs').length
  const unread = rows.filter((r) => r.status === 'could not read').length
  // 19 Dec: the unread fields a person can show on the page, in the order of the table
  const toShow: Unread[] = rows.flatMap((r) => { const fd = r.status === 'could not read' ? unreadField(r.key) : null; return fd ? [{ slot, field: fd, label: TEACH_LABEL[fd] ?? r.label }] : [] })
  const [open, setOpen] = useState(diffs > 0)
  const said = agreeWords(rows, 'Matches the booking')
  const method = read?._method === 'ocr' || check?.method === 'ocr' ? 'scan read by OCR' : 'read from the PDF text'
  return (
    <div className={`rounded-btn border ${diffs ? 'border-accent-coral/50' : unread || (check && said.tone === 'warn') ? 'border-wa/50' : 'border-line'} bg-surface`} data-testid={`bl-check-${slot}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" className="flex flex-1 flex-wrap items-center gap-2 text-left" onClick={() => setOpen(!open)} disabled={!check}>
          <span className="text-[13px] font-semibold text-heading">{slot}</span>
          {check
            ? <span className={`text-[12px] ${WORDS_TONE[said.tone]}`} data-testid={`bl-said-${slot}`}>{said.text}</span>
            : <span className="text-[12px] text-muted">Uploaded, not read yet</span>}
          {check && <span className="text-[11px] text-muted">{method} · {check.created_by_name ?? ''} {bkDateTime(check.created_at)}</span>}
        </button>
        {onShow && toShow.length > 0 && !busy && <Button size="sm" variant="ghost" onClick={() => { setOpen(true); onShow(toShow) }} title={`Point to each field that could not be read on the ${slot}, one after the other`} data-testid={`bl-show-where-all-${slot}`}><MapPin size={13} /> Show where ({toShow.length})</Button>}
        <Button size="sm" variant="ghost" disabled={!canRead} onClick={onRead} title={`Read the latest ${slot} file again`}><RotateCw size={13} /> {busy ? (progress || 'Reading…') : check ? 'Read again' : 'Read'}</Button>
      </div>
      {check && diffs > 0 && <SeenLine check={check} slot={slot} onSeen={onSeen} />}
      {open && read && (
        <div className="overflow-x-auto">
        <table className="w-full border-t border-line text-left text-[12px]">
          <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted"><th className="w-6 px-2" /><th className="py-1 font-medium">Field</th><th className="py-1 font-medium">On the {slot}</th><th className="py-1 font-medium">On the booking</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line align-top" data-bl-field={`${slot}:${unreadField(r.key) ?? r.key}`}>
                <td className="px-2 py-1.5">{icon(r.status === 'not on booking' ? 'none' : r.status)}</td>
                <td className="py-1.5 pr-3 text-heading">{r.label}</td>
                <td className="max-w-[14rem] break-words py-1.5 pr-3 font-mono text-[11.5px]">{r.bl ?? <span className="font-sans text-wa">could not read</span>}
                  {onShow && r.status === 'could not read' && (() => { const i = toShow.findIndex((u) => u.field === unreadField(r.key)); return i >= 0 ? <ShowWhereBtn onClick={() => onShow(toShow, i)} /> : null })()}</td>
                <td className="max-w-[14rem] break-words py-1.5 pr-2 font-mono text-[11.5px] text-muted">{r.other ?? <span className="font-sans">-</span>}</td>
              </tr>
            ))}
            {read.containers.map((c) => (
              <tr key={`box:${c.no}`} className="border-t border-line align-top text-[11.5px]">
                <td className="px-2 py-1.5">{c.valid ? <Minus size={13} className="text-muted" /> : <AlertTriangle size={13} className="text-accent-coral" />}</td>
                <td className="py-1.5 pr-3 font-mono text-heading">{c.no}</td>
                <td className="py-1.5 pr-3 text-body" colSpan={2}>{[c.type, c.seal && `seal ${c.seal}`, c.packages && `${c.packages} pkgs`, c.gross_kg && `${c.gross_kg} kg gross`, c.net_kg && `${c.net_kg} kg net`].filter(Boolean).join(' · ') || 'only the number could be read'}{!c.valid && <span className="text-accent-coral"> · fails the check digit</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  )
}

/** F145: a difference that is right as it is can be marked as seen, with why. It fills nothing: one difference still stops the fill. A new read asks again. */
function SeenLine({ check, slot, onSeen }: { check: BlCheck; slot: string; onSeen?: () => Promise<void> }) {
  const [ask, setAsk] = useState(false)
  const [note, setNote] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (check.confirmed_at) return <p className="border-t border-line px-3 py-2 text-[12.5px] text-muted" data-testid="bl-seen"><b className="font-semibold text-heading">Seen</b> by {check.confirmed_by ?? 'Staff'}, {bkDateTime(check.confirmed_at)}{check.confirm_note ? `: ${check.confirm_note}` : ''}</p>
  if (!onSeen) return null
  const save = async () => {
    setBusy(true); setErr('')
    const e = await confirmBlCheck(check.id, note.trim())
    setBusy(false)
    if (e) setErr(e); else { setAsk(false); await onSeen() }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-2 text-[12.5px]" data-testid="bl-seen">
      {!ask ? <Button size="sm" variant="ghost" onClick={() => setAsk(true)}>Mark as seen</Button> : <>
        <input autoFocus value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} aria-label={`Why the ${slot} difference is right`} placeholder="Why it is right, e.g. the line changed the vessel" className="min-h-9 min-w-[14rem] flex-1 rounded-input border border-line bg-surface px-2.5 text-[16px] text-heading md:text-[13px]" />
        <Button size="sm" disabled={busy || note.trim().length < 5} why="Write why first" onClick={() => void save()}>{busy ? 'Saving…' : 'Mark as seen'}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsk(false)}>Cancel</Button>
      </>}
      {err && <span role="alert" className="text-accent-coral">{err}</span>}
    </div>
  )
}

const WORDS_TONE = { bad: 'text-accent-coral', warn: 'bk-amber', ok: 'text-ok' } as const

function HblMbl({ h, m, fill, second, onShow }: { h: BlRead; m: BlRead; fill: FillResult | null; second: 'MBL' | 'SI'; onShow?: (list: Unread[], from?: number) => void }) {
  const rows = useMemo(() => (second === 'SI' ? compareHblSi(cleanRead(h), cleanRead(m)) : compareHblMbl(cleanRead(h), cleanRead(m))), [h, m, second])
  const diffs = rows.filter((r) => r.status === 'differs').length
  const said = agreeWords(rows.map((r) => ({ status: r.status === 'not on booking' ? 'could not read' : r.status })), 'They agree')
  return (
    <details className={`rounded-btn border ${diffs ? 'border-accent-coral/50' : 'border-line'} bg-surface`} open={diffs > 0} data-testid="bl-check-hbl-mbl">
      <summary className="cursor-pointer px-3 py-2 text-[12.5px]"><span className="font-semibold text-heading">HBL against {second}</span> <span className={WORDS_TONE[said.tone]} data-testid="bl-said-hbl-mbl">{said.text}</span></summary>
      <div className="overflow-x-auto">
      <table className="w-full border-t border-line text-left text-[12px]">
        <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted"><th className="w-6 px-2" /><th className="py-1 font-medium">Field</th><th className="py-1 font-medium">HBL</th><th className="py-1 font-medium">{second}</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line align-top">
              <td className="px-2 py-1.5">{icon(r.status === 'not on booking' ? 'could not read' : r.status)}</td>
              <td className="py-1.5 pr-3 text-heading">{r.label}</td>
              <td className="max-w-[14rem] break-words py-1.5 pr-3 font-mono text-[11.5px]">{r.bl ?? <span className="font-sans text-wa">could not read</span>}
                {r.bl == null && onShow && unreadField(r.key) && <ShowWhereBtn onClick={() => onShow([{ slot: 'HBL', field: unreadField(r.key)!, label: TEACH_LABEL[unreadField(r.key)!] ?? r.label }])} />}</td>
              <td className="max-w-[14rem] break-words py-1.5 pr-2 font-mono text-[11.5px]">{r.other ?? <span className="font-sans text-wa">could not read</span>}
                {r.other == null && second === 'MBL' && onShow && unreadField(r.key) && <ShowWhereBtn onClick={() => onShow([{ slot: 'MBL', field: unreadField(r.key)!, label: TEACH_LABEL[unreadField(r.key)!] ?? r.label }])} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {fill && (
        <div className="space-y-0.5 border-t border-line px-3 py-2 text-[12px]" data-testid="bl-container-fill">
          {fill.error && <p className="text-accent-coral">Container info could not be filled: {fill.error}</p>}
          {fill.filled.length > 0 && <p className="text-ok">Added to Container info from the HBL and {second}: {fill.filled.join(', ')}.</p>}
          {fill.updated.length > 0 && <p className="text-ok">Empty seal, packages or weights filled on: {fill.updated.join(', ')}.</p>}
          {fill.held.map((a) => <p key={a.no} className="text-accent-coral">{a.diffs.some((d) => d.field === 'on the BL') ? `${a.no} not added: on the HBL ${a.diffs[0].hbl}, on the ${second} ${a.diffs[0].mbl}` : `${a.no}: left empty because the two differ: ${a.diffs.map((d) => `${d.field} HBL ${d.hbl ?? '-'} / ${second} ${d.mbl ?? '-'}`).join('; ')}`}.</p>)}
          {!fill.error && !fill.filled.length && !fill.updated.length && !fill.held.length && <p className="text-muted">Container info already has every container both documents print.</p>}
        </div>
      )}
    </details>
  )
}

const SOURCE: Record<string, string> = { auto: 'by itself', manual: 'with Fill anyway', backfill: 'by Check and sync all', server: 'by the automatic check on the server' }

/** 18 Dec: the discrepancies to bring to their attention, and the fill of the booking once there are none. */
function SyncBlock({ plan, second, outcome, synced, syncing, onFill }: { plan: ReturnType<typeof planBlSync>; second: 'MBL' | 'SI'; outcome: SyncOutcome | null; synced: Awaited<ReturnType<typeof lastSync>>; syncing: boolean; onFill: () => void }) {
  const tone = plan.issues.length ? 'border-accent-coral/50 bg-accent-coral/10' : plan.unconfirmed.length || plan.notes.length ? 'border-wa/50 bg-wa/10' : 'border-ok/40 bg-ok/10'
  const willFill = Object.keys(plan.patch).length
  return (
    <div className={`space-y-1.5 rounded-btn border px-3 py-2 text-[12.5px] ${tone}`} data-testid="bl-sync">
      {plan.issues.length > 0 && <>
        <p className="font-semibold text-accent-coral">{plan.issues.length} discrepanc{plan.issues.length === 1 ? 'y' : 'ies'} to check. The booking is not filled from the BLs until they are fixed.{plan.other ? '' : ' Containers printed on both are still added to Container info.'}</p>
        <ul className="m-stagger space-y-0.5 text-accent-coral" style={STAGGER_120}>{plan.issues.map((x, i) => <li key={i} className="flex !flex-nowrap items-start gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}</span></li>)}</ul>
      </>}
      {plan.unconfirmed.length > 0 && <>
        <p className={`font-semibold ${plan.issues.length ? 'text-heading' : 'text-wa'}`}>{plan.issues.length ? 'Also not confirmed' : 'Nothing disagrees, but these could not be confirmed. Check them on the PDF.'}</p>
        <ul className="m-stagger space-y-0.5 text-wa" style={STAGGER_120}>{plan.unconfirmed.map((x, i) => <li key={i} className="flex !flex-nowrap items-start gap-2"><HelpCircle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}</span></li>)}</ul>
        {!plan.issues.length && !plan.other && <div className="pt-1"><Button size="sm" disabled={syncing} onClick={onFill} data-testid="bl-sync-fill-anyway">{syncing ? 'Filling…' : 'Fill anyway'}</Button> <span className="text-[11.5px] text-muted">Fills only empty booking fields and Container info.</span></div>}
      </>}
      {plan.notes.length > 0 && <div data-testid="bl-sync-notes">
        <p className="font-semibold bk-amber">Left off the line's MBL. This does not stop the booking from being filled; ask the line to add it if it is needed.</p>
        <ul className="space-y-0.5 bk-amber">{plan.notes.map((x, i) => <li key={i} className="flex !flex-nowrap items-start gap-2"><HelpCircle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}</span></li>)}</ul>
      </div>}
      {plan.ready && <p className="flex items-center gap-2 text-ok"><CheckCircle2 size={14} /> HBL and {second} checked: nothing disagrees.{syncing ? ' Filling the booking…' : ''}</p>}
      {!outcome && !plan.issues.length && willFill > 0 && <p className="text-[11.5px] text-muted">Would fill: {Object.keys(plan.patch).map((k) => SYNC_LABEL[k as SyncField]).join(', ')}.</p>}
      {outcome && <p className={outcome.error ? 'text-accent-coral' : 'text-heading'}>Booking: {outcomeText(outcome)}.</p>}
      {!outcome && synced && <p className="text-[11.5px] text-muted">Last filled from the BLs {SOURCE[synced.source] ?? ''}{synced.created_by_name ? ` (${synced.created_by_name})` : ''} {bkDateTime(synced.created_at)}{Object.keys(synced.after ?? {}).length ? `: ${Object.keys(synced.after).map((k) => SYNC_LABEL[k as SyncField] ?? k).join(', ')}` : ''}.</p>}
    </div>
  )
}

