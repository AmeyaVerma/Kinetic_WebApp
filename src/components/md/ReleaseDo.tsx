import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { asksForNote, releaseBlock, releaseNeeds } from '../../lib/doRelease'
import { releaseDoOn } from '../../lib/quickSteps'
import { Button } from '../ui/Button'
import { TextInput, Textarea } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { fmtDay, todayIso } from '../ops/format'

/**
 * Release of a DO from Booking at a glance (25 Dec 2026), for Admins. The same check and the same tick as the Lifecycle step "DO release to CHA"
 * (rks_do_release_block, then tick_ff_step), so the rule, the history and the 10 second Undo are the ones the booking has everywhere.
 */
const note = 'rounded-btn px-3 py-2.5 text-[13px] leading-5 '
const BAD = `${note}bg-[var(--chip-hold-bg,#fee2e2)] text-[var(--chip-hold-fg,#a61b1b)]`, GOOD = `${note}bg-[var(--chip-delivered-bg,#dcf5e5)] text-[var(--chip-delivered-fg,#13663a)]`

export function ReleaseDo({ open, onClose, ship, onDone }: { open: boolean; onClose: () => void; ship: { id: string; ref: string; customer: string | null; doIn: string | null }; onDone: () => void }) {
  const [money, setBlock] = useState<string | null | undefined>(undefined) // undefined while reading, null when it could not be read
  const [date, setDate] = useState(todayIso()), [reason, setReason] = useState(''), [needNote, setNeedNote] = useState(false)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const block = typeof money === 'string' ? releaseBlock(money, ship.doIn) : money
  const check = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_do_release_block', { p_ff: ship.id })
    setBlock(error ? null : typeof data === 'string' ? data : '')
  }, [ship.id])
  useEffect(() => {
    if (!open) return
    setBlock(undefined); setDate(todayIso()); setReason(''); setNeedNote(false); setErr('')
    void check()
  }, [open, check])

  const today = todayIso(), ready = typeof block === 'string'
  const needs = ready ? releaseNeeds({ block, date, reason, today, doIn: ship.doIn, needNote }) : ''
  const go = async () => {
    if (!ready || needs || busy) return
    setBusy(true); setErr('')
    const why = await releaseDoOn(ship.id, ship.ref, date, reason.trim() || null, onDone).catch(() => 'The DO was not released. Check the connection and try again.')
    setBusy(false)
    if (!why) { onClose(); onDone(); return }
    setErr(why)
    if (asksForNote(why)) setNeedNote(true)
    void check() // an invoice may have been made or paid since the window opened
  }
  const close = () => { if (!busy) onClose() }
  return (
    <Modal open={open} onClose={close} title={`Release DO · ${ship.ref}`} subtitle={ship.customer ?? undefined}
      footer={<><Button variant="ghost" onClick={close} disabled={busy} className="max-md:min-h-11">Cancel</Button>
        <Button disabled={!ready || !!needs || busy} onClick={() => void go()} className="max-md:min-h-11" data-testid="release-do-yes">{busy ? 'Releasing...' : block ? 'Release anyway' : 'Release DO'}</Button></>}>
      <div className="space-y-4" data-testid="release-do" aria-busy={block === undefined}>
        {block === undefined ? <span className="shimmer block h-12 rounded-chip" />
          : block === null ? <p className={BAD} role="alert">The invoices could not be checked just now, so the DO cannot be released yet. <button type="button" className="min-h-9 font-semibold underline" onClick={() => { setBlock(undefined); void check() }}>Try again</button></p>
            : block ? <p className={BAD} role="alert" data-testid="release-do-why">{block}</p>
              : <p className={GOOD} data-testid="release-do-paid">The freight and local invoices of this booking are paid.</p>}
        {ready && <>
          <label className="block text-xs text-muted">Date of release{ship.doIn ? ` (DO received ${fmtDay(ship.doIn)})` : ''}
            <span className="mt-1 block"><TextInput type="date" value={date} min={ship.doIn?.slice(0, 10)} max={today} onChange={(e) => setDate(e.target.value)} /></span>
          </label>
          {(block || needNote) && <label className="block text-xs text-muted">{block ? 'Reason for releasing it now (kept in the history)' : 'Why the date is earlier (kept in the history)'}
            <span className="mt-1 block"><Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></span>
          </label>}
          <p className="min-h-[18px] text-[12px] text-text-muted" aria-live="polite">{needs}</p>
        </>}
        {err && <p className={BAD} role="alert">{err}</p>}
      </div>
    </Modal>
  )
}
