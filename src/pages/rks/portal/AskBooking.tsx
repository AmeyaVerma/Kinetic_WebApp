import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BTN_MAIN, LABEL, PageHead, PCard } from '../../../components/portalShell/PortalShell'
import { newThread } from '../../../components/portalShell/portalApi'
import { shortName } from '../../../components/portalShell/names'
import type { CompanyKind } from '../../../lib/company'
import { SHIP_TODAY, bookingAskText, type BookingAsk } from './rksPortalCalc'

/** Rule 13 (docs/RKS_PORTAL_RULES.md): ask for a booking or a rate. It reaches staff as a request; it never makes a booking by itself. */
export function AskBooking({ company, tenantId, canWrite }: { company: CompanyKind; tenantId: string; canWrite: boolean }) {
  const go = useNavigate()
  const [f, setF] = useState<BookingAsk>({ want: 'Booking', direction: 'Import', pol: '', pod: '', container: "20' GP", count: '1', cargo: '', hazardous: false, ready: '', note: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const set = (k: keyof BookingAsk) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }))
  const missing = !f.pol.trim() || !f.pod.trim() || !f.cargo.trim() || !f.ready || !(Number(f.count) > 0)
  const send = async () => {
    setBusy(true); setErr('')
    const { topic, body } = bookingAskText(f)
    try { const id = await newThread(tenantId, '', topic, body, []); go(`/requests?thread=${id}`) }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not send.'); setBusy(false) }
  }
  const box = 'mt-1 block w-full ops-input'
  return (
    <>
      <PageHead title="Ask for a booking or rate" back={{ to: '/shipments', label: '← Shipments' }} note={`Tell us what you want to ship. ${shortName(company)} replies under Requests.`} />
      <PCard>
        {!canWrite ? <p className="text-[13px] text-text-muted">Your login is view-only. Ask your company Admin.</p> : (
          <form className="max-w-[720px]" data-testid="ask-booking" onSubmit={(e) => { e.preventDefault(); if (!missing && !busy) void send() }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={LABEL}>I need<select className={box} value={f.want} onChange={set('want')}><option>Booking</option><option>Rate</option></select></label>
              <label className={LABEL}>Direction<select className={box} value={f.direction} onChange={set('direction')}><option>Import</option><option>Export</option></select></label>
              <label className={LABEL}>Port of loading<input className={box} value={f.pol} maxLength={80} onChange={set('pol')} /></label>
              <label className={LABEL}>Port of discharge<input className={box} value={f.pod} maxLength={80} onChange={set('pod')} /></label>
              <label className={LABEL}>Container type<select className={box} value={f.container} onChange={set('container')}>{["20' GP", "40' GP", "40' HC", "20' RF", "40' RF", "20' OT", "40' OT", 'LCL', 'Air', 'Not sure'].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className={LABEL}>{f.container === 'LCL' || f.container === 'Air' ? 'Packages' : 'How many'}<input className={box} type="number" min={1} max={9999} value={f.count} onChange={set('count')} /></label>
              <label className={LABEL}>Cargo<input className={box} value={f.cargo} maxLength={120} onChange={set('cargo')} /></label>
              <label className={LABEL}>Cargo ready on<input className={box} type="date" min={SHIP_TODAY()} value={f.ready} onChange={set('ready')} /></label>
            </div>
            <label className="mt-4 flex min-h-6 items-center gap-2 text-[13px] text-text max-md:min-h-10"><input type="checkbox" checked={f.hazardous} onChange={(e) => setF((v) => ({ ...v, hazardous: e.target.checked }))} /> Hazardous cargo</label>
            {f.hazardous && <p className="mt-1 text-[13px] text-text-muted">We will ask you for the MSDS.</p>}
            <label className={`mt-4 block ${LABEL}`}>Anything else (optional)<textarea className={box} rows={3} maxLength={2000} value={f.note} onChange={set('note')} /></label>
            {err && <p className="mt-3 text-[13px] text-danger" role="alert">{err}</p>}
            <button type="submit" disabled={busy || missing} className={`mt-4 ${BTN_MAIN} disabled:opacity-50`}>{busy ? 'Sending…' : `Send to ${shortName(company)}`}</button>
          </form>
        )}
      </PCard>
    </>
  )
}
