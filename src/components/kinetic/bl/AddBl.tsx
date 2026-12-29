import './blMaker.css'
import { useState } from 'react'
import type { Booking } from '../../../lib/types'
import { useCurrentUser } from '../../../store/useAuthStore'
import { unusedHbl } from '../../../lib/blWarn'
import { BlPop } from './parts'

export interface MadeBl { no: string | null; status: string }
/** Whether "Make the BL" has something to ask: the booking has a House BL number already, or a BL. */
export const asksFirst = (booking: Booking, houses: MadeBl[]): boolean => houses.length > 0 || unusedHbl(booking.hblNo, []).length > 0

/** Asked before a BL takes a number, because a Kinetic number is never used again: the number the booking has already is offered first, and the BLs already there are named. */
export function AddBl({ booking, role, houses, onClose, onAdded }: { booking: Booking; role: 'House' | 'Master'; /** the live House BLs of the booking */ houses: MadeBl[]; onClose: () => void; onAdded: (id: string) => void | Promise<void> }) {
  const me = useCurrentUser(), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const spare = role === 'House' ? unusedHbl(booking.hblNo, houses.map((h) => h.no))[0] ?? null : null, there = role === 'House' ? houses : []
  const go = async (number: string | null) => {
    setBusy(true); setErr('')
    const { addKlBl } = await import('./useKlBl')
    const r = await addKlBl(booking, role, me?.name ?? null, { number, seen: houses.length })
    setBusy(false)
    if ('error' in r) setErr(r.error); else await onAdded(r.id)
  }
  const btn = (label: string, run: () => void, main = false) => <button type="button" className={`blm-btn ${main ? 'is-main' : ''}`} disabled={busy} data-first={main || undefined} onClick={run}>{busy && main ? 'One moment…' : label}</button>
  return (
    <BlPop open onClose={() => { if (!busy) onClose() }} title={there.length ? 'Add another House BL?' : `Add a ${role} BL`} footer={<>
      {btn('Cancel', onClose)}
      {spare ? <>{btn('Take a new number', () => void go(null))}{btn(`Use ${spare}`, () => void go(spare), true)}</> : btn(there.length ? 'Add another BL' : 'Add BL', () => void go(null), true)}</>}>
      <div className="space-y-3 text-[14px] text-text-2" data-testid="add-bl">
        {there.length > 0 && <div className="blm-conflict" style={{ marginTop: 0 }}>
          <p><b>This booking already has {there.map((h) => `${h.no ?? 'a House BL'} (${h.status})`).join(', ')}.</b></p>
          <p className="mt-1">Two BLs must not carry the same containers. After adding this one, open More, Container split on each draft, tick its containers and press Print only these on this BL.</p></div>}
        {spare ? <><p>The booking has House BL number <b className="text-text">{spare}</b>, and no BL is made for it here yet.</p>
          <p>A new number is used up for good, and the DO and the invoices go on printing {spare} until the House BL number is changed on the booking.</p>
          <p>If {spare} already went out from the old system, do not issue a second original for it.</p></>
          : <p>It takes the next BL number, and that number is never used again.</p>}
      </div>
      {err && <p role="alert" className="mt-3 text-[13.5px] text-danger">{err}</p>}
    </BlPop>
  )
}
