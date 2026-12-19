import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, HelpCircle, Minus, RotateCw, ShieldAlert } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { listBlChecks, runBlCheck, type BlCheck } from '../../lib/blReader'
import { BL_FIELDS, type BlRead } from '../../lib/blParse'
import { checkRules, compareHblMbl, compareWithBooking, type BookingFacts, type BlRule, type CompareRow, type RowStatus } from '../../lib/blCompare'
import { loadBlRules } from '../../lib/blRules'
import { planBlSync, SYNC_LABEL, type SyncField } from '../../lib/blSyncPlan'
import { applyBlSync, bookingNow, hasSomethingToSync, lastSync, outcomeText, type SyncOutcome } from '../../lib/blSync'
import { RKS_DETAILS } from '../../lib/blOwnDetails'
import { useCompanyKind } from '../../lib/company'
import type { BookingNow } from '../../lib/blSyncPlan'
import type { FillResult } from '../../lib/blRules'
import { shownNo } from '../../lib/containerSlots'
import type { DocFile } from '../../lib/ffDocs'
import { pickBl, slotWord } from '../../lib/blPick'
import type { FfShipment } from '../../lib/types'
import { Button } from '../ui/Button'
import { BkCard, bkDateTime } from './ui'

/**
 * Final decisions (15 Dec), "BL check" card beside Arrival notice on the Documents tab: the last read of the HBL and of the MBL.
 * Every field the reader looks for shows the value read or "could not read"; each is held against the booking (live, so a later change on the
 * booking shows at once), the HBL against the MBL, and the Admin's BL check rules (Settings > Documents).
 *
 * 18 Dec (Siddharth): when both are read, "check both for the correct things" (RKS details on the MBL consignee and the HBL delivery agent,
 * HBL parties against the booking, containers and seals HBL against MBL), show every discrepancy at the top, and once there are none,
 * fill the booking (empty fields only) and Container info from the BLs by itself (blSyncPlan.ts, blSync.ts, SQL 1370). When a check could
 * not be made because a box could not be read, a person checks it on the PDF and presses Fill anyway.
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
  const rks = useCompanyKind() === 'rks'

  const loadBoxes = useCallback(async () => {
    if (!f.dbId) return
    const { data } = await supabase.from('ff_containers').select('container_no, size_type, seal_no, packages, net_weight_kg, gross_weight_kg').eq('ff_shipment_id', f.dbId).order('created_at')
    setBoxes(((data as { container_no: string | null; size_type: string | null; seal_no: string | null; packages: string | null; net_weight_kg: number | null; gross_weight_kg: number | null }[] | null) ?? [])
      .map((c) => ({ no: shownNo(c.container_no), seal: c.seal_no, packages: c.packages, gross_kg: c.gross_weight_kg, net_kg: c.net_weight_kg, type: c.size_type })))
  }, [f.dbId])
  const load = useCallback(async () => {
    if (!f.dbId) return
    const [c, r, , n, ls] = await Promise.all([listBlChecks(f.dbId), loadBlRules(), loadBoxes(), bookingNow(f.dbId), lastSync(f.dbId).catch(() => null)])
    setChecks(c); setRules(r.rules); setNow(n); setSynced(ls)
  }, [f.dbId, loadBoxes])
  useEffect(() => { void load() }, [load, files])

  // 19 Dec (Ameya): the final BL, else its draft; the SI stands in for the MBL when there is no MBL or MBL draft
  const pk = useMemo(() => pickBl(files), [files])
  const last = useMemo(() => {
    const of = (side: 'HBL' | 'MBL') => { const file = pk[side]; return file ? checks?.find((c) => c.doc_file_id === file.id) ?? null : null }
    return { HBL: of('HBL'), MBL: of('MBL') }
  }, [checks, pk])
  const word = (side: 'HBL' | 'MBL') => (pk[side] ? slotWord(pk[side]!.slot) : side)
  const facts: BookingFacts = useMemo(() => ({
    hblNo: f.hblNo, mblNo: f.mblNo, shipper: f.shipper, consignee: f.consignee, notifyParty: f.notifyParty, vessel: f.vesselName, voyage: f.voyageNo,
    pol: f.portOfLoading || f.origin, pod: f.destination, fpod: f.fpod, packages: f.packages, grossKg: f.grossWeightKg, netKg: f.netWeightKg,
    freightTerms: { HBL: f.hblFreightTerms, MBL: f.mblFreightTerms }, bookingType: f.bookingType ?? null, containers: boxes,
  }), [f, boxes])

  // both BLs read: the checks, and what would be filled
  const plan = useMemo(() => {
    const h = last.HBL?.read; const m = last.MBL?.read
    if (!h || !m || h._scanned || m._scanned || !now) return null
    return planBlSync(h, m, facts, now, rks ? RKS_DETAILS : null, { finals: pk.finals, against: pk.against })
  }, [last, facts, now, rks, pk])
  const sync = useCallback(async (source: 'auto' | 'manual') => {
    const h = last.HBL; const m = last.MBL
    if (!f.dbId || !h || !m || !plan) return
    setSyncing(true)
    try {
      if (source === 'auto' && !(await hasSomethingToSync(f.dbId, h.read, m.read, plan))) return
      const o = await applyBlSync(f.dbId, h, m, plan, source)
      if (source === 'auto' && o.error === 'Not allowed.') return   // no BL check permission: the checks still show, nothing is filled
      setOutcome(o)
      if (!o.nothing) { await load(); onChanged() }
    } finally { setSyncing(false) }
  }, [last, plan, f.dbId, load, onChanged])
  // nothing disagrees and everything was confirmed: fill the booking by itself (once per pair of reads). Drafts never fill it.
  useEffect(() => {
    const h = last.HBL; const m = last.MBL
    if (!plan?.fillable || !h || !m) return
    const key = `${h.id}:${m.id}`
    if (filledFor.current === key) return
    filledFor.current = key
    void sync('auto')
  }, [plan, last, sync])

  const latestFile = (slot: 'HBL' | 'MBL') => pk[slot]
  const readAgain = async (slot: 'HBL' | 'MBL') => {
    const file = latestFile(slot)
    if (!file) { setMsg(`No ${slot} or ${slot} draft is uploaded yet.`); return }
    setBusy(slot); setMsg(''); setProgress('')
    const r = await runBlCheck(file, f, setProgress)
    setBusy(''); setProgress('')
    if (r.error) setMsg(r.error)
    else { filledFor.current = ''; setOutcome(null); await load() }
  }

  const ruleResults = useMemo(() => checkRules(rules, { HBL: last.HBL?.read ?? null, MBL: last.MBL?.read ?? null }, facts), [rules, last, facts])
  const failing = ruleResults.filter((r) => r.status === 'fails')
  const hasFile = (slot: 'HBL' | 'MBL') => !!latestFile(slot)

  if (checks === null) return null
  return (
    <BkCard title="BL check" tag={failing.length ? <span className="text-[12px] font-medium text-accent-coral">{failing.length} rule{failing.length === 1 ? '' : 's'} not met</span> : undefined}>
      <div className="space-y-3" data-testid="bl-check-card">
        {!last.HBL && !last.MBL && <p className="text-[12.5px] text-muted">Upload the HBL or MBL (PDF, scan or photo) and it is read here by itself. Nothing has been read yet.</p>}
        {plan && <SyncBlock plan={plan} pair={`${word('HBL')} and ${word('MBL')}`} outcome={outcome} synced={synced} syncing={syncing} onFill={() => void sync('manual')} />}
        {failing.length > 0 && (
          <div className="space-y-1 rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-[12.5px] text-accent-coral" data-testid="bl-rule-flag">
            {failing.map((r, i) => <div key={i} className="flex items-start gap-2"><ShieldAlert size={14} className="mt-0.5 shrink-0" /><span><b>{r.rule.label}</b> ({r.slot}): {r.detail}</span></div>)}
          </div>
        )}
        {(['HBL', 'MBL'] as const).map((slot) => {
          const c = last[slot]
          if (!c && !hasFile(slot)) return null
          return (
            <SlotBlock key={slot} slot={slot} label={word(slot)} check={c} facts={facts} busy={busy === slot} progress={busy === slot ? progress : ''} canRead={hasFile(slot) && !busy} onRead={() => void readAgain(slot)} />
          )
        })}
        {last.HBL?.read && last.MBL?.read && <HblMbl h={last.HBL.read} m={last.MBL.read} fill={outcome?.fill ?? null} />}
        {ruleResults.length > 0 && (
          <details className="rounded-btn border border-line bg-surface">
            <summary className="cursor-pointer px-3 py-2 text-[12.5px] font-semibold text-heading">BL check rules · {ruleResults.filter((r) => r.status === 'passes').length} of {ruleResults.length} met</summary>
            <ul className="space-y-1 border-t border-line px-3 py-2 text-[12px]">
              {ruleResults.map((r, i) => (
                <li key={i} className="flex items-start gap-2">
                  {r.status === 'passes' ? <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-ok" /> : r.status === 'fails' ? <AlertTriangle size={13} className="mt-0.5 shrink-0 text-accent-coral" /> : <HelpCircle size={13} className="mt-0.5 shrink-0 text-wa" />}
                  <span><span className="text-heading">{r.rule.label}</span> <span className="text-muted">({r.slot}) {r.detail}</span></span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {msg && <p className="text-[12px] text-accent-coral">{msg}</p>}
      </div>
    </BkCard>
  )
}

const icon = (s: RowStatus | 'none') => s === 'match' ? <CheckCircle2 size={13} className="text-ok" /> : s === 'differs' ? <AlertTriangle size={13} className="text-accent-coral" /> : s === 'could not read' ? <HelpCircle size={13} className="text-wa" /> : <Minus size={13} className="text-muted" />

function SlotBlock({ slot, label, check, facts, busy, progress, canRead, onRead }: { slot: 'HBL' | 'MBL'; label: string; check: BlCheck | null; facts: BookingFacts; busy: boolean; progress: string; canRead: boolean; onRead: () => void }) {
  const read: BlRead | null = check?.read ?? null
  const cmp = useMemo(() => (read ? compareWithBooking(slot, read, facts) : []), [read, slot, facts])
  const byKey = new Map(cmp.map((r) => [r.key, r]))
  const rows: CompareRow[] = read ? [
    ...BL_FIELDS.map((fd) => byKey.get(fd.key) ?? { key: fd.key, label: fd.label, bl: (read[fd.key] as string | null | undefined) ?? null, other: null, status: ((read[fd.key] ? 'not on booking' : 'could not read') as RowStatus) }),
    ...cmp.filter((r) => !BL_FIELDS.some((fd) => fd.key === r.key)),
  ].map((r) => (r.key === 'bl_no' && byKey.get('bl_no') ? { ...byKey.get('bl_no')!, label: `${label} number` } : r)) : []
  const diffs = cmp.filter((r) => r.status === 'differs').length
  const unread = rows.filter((r) => r.status === 'could not read').length
  const [open, setOpen] = useState(diffs > 0)
  const method = read?._method === 'ocr' || check?.method === 'ocr' ? 'scan read by OCR' : 'read from the PDF text'
  return (
    <div className={`rounded-btn border ${diffs ? 'border-accent-coral/50' : unread ? 'border-wa/50' : 'border-line'} bg-surface`} data-testid={`bl-check-${slot}`}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" className="flex flex-1 flex-wrap items-center gap-2 text-left" onClick={() => setOpen(!open)} disabled={!check}>
          <span className="text-[13px] font-semibold text-heading">{label}</span>
          {check
            ? <span className={`text-[12px] ${diffs ? 'text-accent-coral' : unread ? 'text-wa' : 'text-ok'}`}>{diffs ? `${diffs} difference${diffs === 1 ? '' : 's'} with the booking` : 'Matches the booking'}{unread ? ` · ${unread} could not read` : ''}</span>
            : <span className="text-[12px] text-muted">Uploaded, not read yet</span>}
          {check && <span className="text-[11px] text-muted">{method} · {check.created_by_name ?? ''} {bkDateTime(check.created_at)}</span>}
        </button>
        <Button size="sm" variant="ghost" disabled={!canRead} onClick={onRead} title={`Read the latest ${label} file again`}><RotateCw size={13} /> {busy ? (progress || 'Reading…') : check ? 'Read again' : 'Read'}</Button>
      </div>
      {open && read && (
        <table className="w-full border-t border-line text-left text-[12px]">
          <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted"><th className="w-6 px-2" /><th className="py-1 font-medium">Field</th><th className="py-1 font-medium">On the {label}</th><th className="py-1 font-medium">On the booking</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-line align-top">
                <td className="px-2 py-1.5">{icon(r.status === 'not on booking' ? 'none' : r.status)}</td>
                <td className="py-1.5 pr-3 text-heading">{r.label}</td>
                <td className="max-w-[14rem] break-words py-1.5 pr-3 font-mono text-[11.5px]">{r.bl ?? <span className="font-sans text-wa">could not read</span>}</td>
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
      )}
    </div>
  )
}

function HblMbl({ h, m, fill }: { h: BlRead; m: BlRead; fill: FillResult | null }) {
  const rows = useMemo(() => compareHblMbl(h, m), [h, m])
  const diffs = rows.filter((r) => r.status === 'differs').length
  return (
    <details className={`rounded-btn border ${diffs ? 'border-accent-coral/50' : 'border-line'} bg-surface`} open={diffs > 0} data-testid="bl-check-hbl-mbl">
      <summary className="cursor-pointer px-3 py-2 text-[12.5px]"><span className="font-semibold text-heading">HBL against MBL</span> <span className={diffs ? 'text-accent-coral' : 'text-ok'}>{diffs ? `${diffs} difference${diffs === 1 ? '' : 's'}` : 'They agree'}</span></summary>
      <table className="w-full border-t border-line text-left text-[12px]">
        <thead><tr className="text-[10.5px] uppercase tracking-wide text-muted"><th className="w-6 px-2" /><th className="py-1 font-medium">Field</th><th className="py-1 font-medium">HBL</th><th className="py-1 font-medium">MBL</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-line align-top">
              <td className="px-2 py-1.5">{icon(r.status === 'not on booking' ? 'could not read' : r.status)}</td>
              <td className="py-1.5 pr-3 text-heading">{r.label}</td>
              <td className="max-w-[14rem] break-words py-1.5 pr-3 font-mono text-[11.5px]">{r.bl ?? <span className="font-sans text-wa">could not read</span>}</td>
              <td className="max-w-[14rem] break-words py-1.5 pr-2 font-mono text-[11.5px]">{r.other ?? <span className="font-sans text-wa">could not read</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {fill && (
        <div className="space-y-0.5 border-t border-line px-3 py-2 text-[12px]" data-testid="bl-container-fill">
          {fill.error && <p className="text-accent-coral">Container info could not be filled: {fill.error}</p>}
          {fill.filled.length > 0 && <p className="text-ok">Added to Container info from the HBL and MBL: {fill.filled.join(', ')}.</p>}
          {fill.updated.length > 0 && <p className="text-ok">Empty seal, packages or weights filled on: {fill.updated.join(', ')}.</p>}
          {fill.held.map((a) => <p key={a.no} className="text-accent-coral">{a.no} not filled: {a.diffs.map((d) => d.field === 'on the BL' ? `on the HBL ${d.hbl}, on the MBL ${d.mbl}` : `${d.field} HBL ${d.hbl ?? '-'} / MBL ${d.mbl ?? '-'}`).join('; ') || 'fails the check digit'}.</p>)}
          {!fill.error && !fill.filled.length && !fill.updated.length && !fill.held.length && <p className="text-muted">Container info already has everything both BLs agree on.</p>}
        </div>
      )}
    </details>
  )
}

const SOURCE: Record<string, string> = { auto: 'by itself', manual: 'with Fill anyway', backfill: 'by Check and sync all' }

/** 18 Dec: the discrepancies to bring to their attention, and the fill of the booking once there are none. */
function SyncBlock({ plan, pair, outcome, synced, syncing, onFill }: { plan: ReturnType<typeof planBlSync>; pair: string; outcome: SyncOutcome | null; synced: Awaited<ReturnType<typeof lastSync>>; syncing: boolean; onFill: () => void }) {
  const tone = plan.issues.length ? 'border-accent-coral/50 bg-accent-coral/10' : plan.unconfirmed.length ? 'border-wa/50 bg-wa/10' : 'border-ok/40 bg-ok/10'
  const willFill = Object.keys(plan.patch).length
  return (
    <div className={`space-y-1.5 rounded-btn border px-3 py-2 text-[12.5px] ${tone}`} data-testid="bl-sync">
      {plan.issues.length > 0 && <>
        <p className="font-semibold text-accent-coral">{plan.issues.length} discrepanc{plan.issues.length === 1 ? 'y' : 'ies'} to check. The booking is not filled from the BLs until they are fixed.</p>
        <ul className="space-y-0.5 text-accent-coral">{plan.issues.map((x, i) => <li key={i} className="flex items-start gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}</span></li>)}</ul>
      </>}
      {plan.unconfirmed.length > 0 && <>
        <p className={`font-semibold ${plan.issues.length ? 'text-heading' : 'text-wa'}`}>{plan.issues.length ? 'Also not confirmed' : 'Nothing disagrees, but these could not be confirmed. Check them on the PDF.'}</p>
        <ul className="space-y-0.5 text-wa">{plan.unconfirmed.map((x, i) => <li key={i} className="flex items-start gap-2"><HelpCircle size={13} className="mt-0.5 shrink-0" /><span><b>{x.area}:</b> {x.text}</span></li>)}</ul>
        {!plan.issues.length && !plan.finalPair && <p className="text-[11.5px] text-muted">These are drafts, so the booking is filled once the final HBL is in (and the final MBL, unless the SI stands in for it).</p>}
        {!plan.issues.length && plan.finalPair && <div className="pt-1"><Button size="sm" disabled={syncing} onClick={onFill} data-testid="bl-sync-fill-anyway">{syncing ? 'Filling…' : 'Fill anyway'}</Button> <span className="text-[11.5px] text-muted">Fills only empty booking fields and Container info.</span></div>}
      </>}
      {plan.ready && <p className="flex items-center gap-2 text-ok"><CheckCircle2 size={14} /> {pair} checked: nothing disagrees.{!plan.fillable ? ' The booking is filled once the finals are in.' : syncing ? ' Filling the booking…' : ''}</p>}
      {!outcome && !plan.issues.length && willFill > 0 && <p className="text-[11.5px] text-muted">Would fill: {Object.keys(plan.patch).map((k) => SYNC_LABEL[k as SyncField]).join(', ')}.</p>}
      {outcome && <p className={outcome.error ? 'text-accent-coral' : 'text-heading'}>Booking: {outcomeText(outcome)}.</p>}
      {!outcome && synced && <p className="text-[11.5px] text-muted">Last filled from the BLs {SOURCE[synced.source] ?? ''}{synced.created_by_name ? ` (${synced.created_by_name})` : ''} {bkDateTime(synced.created_at)}{Object.keys(synced.after ?? {}).length ? `: ${Object.keys(synced.after).map((k) => SYNC_LABEL[k as SyncField] ?? k).join(', ')}` : ''}.</p>}
    </div>
  )
}

