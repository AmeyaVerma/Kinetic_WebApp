import { useEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useDataStore } from '../../store/useDataStore'
import { useCurrentUser } from '../../store/useAuthStore'
import { useRksLook } from '../../lib/company'
import { Pill } from '../ui/Pill'
import { bookingStatus } from '../../lib/rksBookingStatus'
import { decidedStatus } from '../../lib/bookingFilters'
import { useDismiss } from '../../lib/useDismiss'
import type { FfShipment } from '../../lib/types'

/** A short "saved" note shown by the inline cells. */
function useFlash() {
  const [t, setT] = useState<{ ok: boolean; text: string } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return [t, (ok: boolean, text: string) => { setT({ ok, text }); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => setT(null), 2500) }] as const
}

/** A14: the Remark cell. Click, type, Enter or click away to save. Plain text for people who cannot edit. The change is written to History by the database. */
export function InlineRemark({ f, canEdit }: { f: FfShipment; canEdit: boolean }) {
  const fetchFf = useDataStore((s) => s.fetchFfShipments)
  const [val, setVal] = useState(f.remark ?? '')
  const [editing, setEditing] = useState(false)
  const [note, flash] = useFlash()
  useEffect(() => { if (!editing) setVal(f.remark ?? '') }, [f.remark, editing])
  const locked = !!f.lcClosed || f.workflowStatus === 'Cancelled'
  if (!canEdit || locked || !f.dbId) return <span className="block max-w-[220px] truncate text-body" title={f.remark ?? ''}>{f.remark || '—'}</span>
  const save = async () => {
    setEditing(false)
    const next = val.trim()
    if (next === (f.remark ?? '').trim()) return
    const { error } = await supabase.from('ff_shipments').update({ remark: next || null }).eq('id', f.dbId!)
    if (error) { flash(false, error.message); setVal(f.remark ?? ''); return }
    flash(true, 'Remark saved'); await fetchFf()
  }
  return (
    <span className="relative block" onClick={(e) => e.stopPropagation()}>
      {editing
        ? <input autoFocus value={val} maxLength={300} onChange={(e) => setVal(e.target.value)} onBlur={() => void save()} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setVal(f.remark ?? ''); setEditing(false) } }} className="w-full min-w-[160px] rounded-btn border border-primary bg-surface px-2 py-1 text-[13px] outline-none" />
        : <button type="button" data-cell-open onClick={() => setEditing(true)} title="Click to edit" className="block w-full max-w-[220px] truncate rounded-btn px-1 py-0.5 text-left text-body hover:bg-surface-2">{f.remark || <span className="text-muted">Add remark</span>}</button>}
      {note && <span className={`absolute left-0 top-full z-10 mt-0.5 whitespace-nowrap rounded-btn px-2 py-0.5 text-[11px] shadow ${note.ok ? 'bg-ok-soft text-ok' : 'bg-ers text-er'}`}>{note.text}</span>}
    </span>
  )
}

/**
 * A14: the Status chip with a small menu. Status itself follows the lifecycle, so the only change made here is Hold:
 * an Admin holds at once; anyone else sends a Hold request that waits in Approvals. A held booking offers Resume (Admin) or Request resume.
 * No Cancel, Delete or Void here.
 */
export function InlineStatus({ f, canHold }: { f: FfShipment; canHold: boolean }) {
  const role = String(useCurrentUser()?.role ?? '')
  const rks = useRksLook()
  const fetchFf = useDataStore((s) => s.fetchFfShipments)
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useDismiss(open, () => setOpen(false), box)
  const [note, flash] = useFlash()
  const st = bookingStatus(f)
  const chip = <Pill tone={st.tone}>{decidedStatus(f)}</Pill>
  const locked = !!f.lcClosed || f.workflowStatus === 'Cancelled'
  if (!canHold || locked || !f.dbId) return chip
  const isAdmin = role === 'admin'
  // M5 (Siddharth 184): on RKS staff hold and resume directly (0837 applies the request calls at once), so they see the Admin wording
  const direct = isAdmin || rks
  const act = async (kind: 'hold' | 'resume') => {
    setOpen(false)
    let why: string | null = null
    if (kind === 'hold') { why = window.prompt(direct ? 'Reason for the hold (required)' : 'Reason for the hold request (required). An Admin has to approve it.'); if (!why?.trim()) return }
    else if (!direct) why = window.prompt('Note for the resume request (optional)') ?? ''
    const r = kind === 'hold'
      ? (isAdmin ? await supabase.rpc('set_ff_flag', { p_id: f.dbId, p_flag: 'hold', p_reason: `Other: ${why!.trim()}` }) : await supabase.rpc('request_booking_hold', { p_id: f.dbId, p_reason: why!.trim() }))
      : (isAdmin ? await supabase.rpc('set_ff_flag', { p_id: f.dbId, p_flag: 'unhold', p_reason: null }) : await supabase.rpc('request_booking_resume', { p_id: f.dbId, p_note: why || null }))
    if (r.error) { flash(false, r.error.message); return }
    flash(true, kind === 'hold' ? (direct ? 'Booking on hold' : 'Hold request sent to Admin') : (direct ? 'Booking resumed' : 'Resume request sent to Admin'))
    await fetchFf()
  }
  return (
    <span ref={box} className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title="Status menu">{chip}</button>
      {open && (
        <>
          <span role="menu" className="absolute left-0 top-full z-20 mt-1 w-44 overflow-hidden rounded-btn border border-line bg-card py-1 text-[12px] shadow-card">
            {f.onHold
              ? <button role="menuitem" type="button" onClick={() => void act('resume')} className="block w-full px-3 py-2 text-left hover:bg-hov">{direct ? 'Resume' : 'Request resume'}</button>
              : <button role="menuitem" type="button" onClick={() => void act('hold')} className="block w-full px-3 py-2 text-left hover:bg-hov">{direct ? 'Hold' : 'Request hold'}</button>}
            <span className="block px-3 py-1.5 text-[11px] text-muted">Other statuses follow the lifecycle.</span>
          </span>
        </>
      )}
      {note && <span className={`absolute left-0 top-full z-30 mt-0.5 whitespace-nowrap rounded-btn px-2 py-0.5 text-[11px] shadow ${note.ok ? 'bg-ok-soft text-ok' : 'bg-ers text-er'}`}>{note.text}</span>}
    </span>
  )
}

/** A23: red "At risk" badge. Its tooltip lists the rules that fired. */
export function AtRiskBadge({ reasons }: { reasons: string[] | undefined }) {
  if (!reasons || reasons.length === 0) return null
  return <span title={reasons.join('\n')} className="inline-flex items-center gap-1 rounded-full bg-ers px-2 py-[2px] text-[11px] font-semibold text-er"><AlertTriangle size={11} /> At risk</span>
}

let riskCache: { at: number; map: Map<string, string[]> } | null = null
/** A23: id → reasons for every at-risk booking the person may see (empty for people without the tick). */
export function useAtRisk(): Map<string, string[]> {
  const [map, setMap] = useState<Map<string, string[]>>(riskCache?.map ?? new Map())
  useEffect(() => {
    if (riskCache && Date.now() - riskCache.at < 60_000) { setMap(riskCache.map); return }
    let live = true
    void Promise.resolve(supabase.rpc('rks_at_risk')).then(({ data }) => {
      const m = new Map<string, string[]>()
      for (const r of (Array.isArray(data) ? data : []) as { ff_id: string; reasons: string[] }[]) m.set(r.ff_id, r.reasons)
      riskCache = { at: Date.now(), map: m }
      if (live) setMap(m)
    }, () => undefined)
    return () => { live = false }
  }, [])
  return map
}
