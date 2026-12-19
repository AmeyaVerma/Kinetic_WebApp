import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { FfShipment } from '../../lib/types'
import {
  AT_FAULT, ROLL_REASONS, faultLabel, reasonLabel, rollOver, whereLabel,
  type RollFault, type RollReason, type RollWhere, type Rollover,
} from '../../lib/rollovers'
import { DateInput } from '../ui/DateInput'
import type { TranshipRow } from './useTranshipVessels'
import { bkDate } from './ui'

const NEW_LEG = 'new'
const vv = (vessel: string | null | undefined, voyage: string | null | undefined) => [vessel, voyage].filter(Boolean).join(' ') || '-'
const dayDiff = (from: string | null | undefined, to: string | null | undefined) => {
  if (!from || !to) return null
  return Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86400000)
}
const daysText = (n: number | null) => (n == null ? '' : n === 0 ? 'no days added' : n > 0 ? `+${n} day${n === 1 ? '' : 's'}` : `${n} day${n === -1 ? '' : 's'}`)

/**
 * RKS change 7 (19 Dec): Roll over, on the lifecycle's "On board / sailed" step. Where (POL before it sails, or a transhipment
 * port), the old vessel and voyage, the new vessel, voyage and ETA, the reason (Customer or Line/Agent) and a comment. Saving switches
 * the booking (POL) or the transhipment leg to the new vessel and ETA through ff_roll_over (SQL 1570); every roll-over is kept.
 * 1995 (Ameya 19 Dec): the same form also opens from Shipment details, beside Add transhipment vessel, and both need the reason and
 * who is at fault (agent, line, customer or forwarder). Both save through ff_roll_over into the one roll-over list.
 */
export function RollOverForm({ shipment: f, sailed, legs, onCancel, onSaved }: {
  shipment: FfShipment; sailed: boolean; legs: TranshipRow[]; onCancel: () => void; onSaved: (text: string) => void
}) {
  const [where, setWhere] = useState<RollWhere>(sailed ? 'TS' : 'POL')
  const [leg, setLeg] = useState<string>(legs.length ? legs[legs.length - 1].id : NEW_LEG)
  const [port, setPort] = useState('')
  const [oldVessel, setOldVessel] = useState('')
  const [oldVoyage, setOldVoyage] = useState('')
  const [vessel, setVessel] = useState('')
  const [voyage, setVoyage] = useState('')
  const [etd, setEtd] = useState('')
  const [eta, setEta] = useState('')
  const [reason, setReason] = useState<RollReason | ''>('')
  const [fault, setFault] = useState<RollFault | ''>('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const chosenLeg = where === 'TS' && leg !== NEW_LEG ? legs.find((l) => l.id === leg) ?? null : null
  const oldEta = where === 'POL' ? f.podEta ?? null : chosenLeg?.pod_eta ?? f.podEta ?? null
  const added = dayDiff(oldEta, eta)
  const typeOld = where === 'TS' && !chosenLeg

  const save = async () => {
    if (!f.dbId) return
    if (where === 'POL' && sailed) { setErr('This booking has sailed from POL. Choose At transhipment.'); return }
    if (typeOld && !port.trim()) { setErr('Type the transhipment port.'); return }
    if (!vessel.trim()) { setErr('Type the new vessel.'); return }
    if (!eta) { setErr('Type the new ETA.'); return }
    if (etd && eta < etd) { setErr('The new ETA cannot be before the new ETD.'); return }
    if (!reason) { setErr('Choose the reason.'); return }
    if (!fault) { setErr('Choose who is at fault.'); return }
    setBusy(true); setErr(null)
    const e = await rollOver({
      ffId: f.dbId, where, transhipId: chosenLeg?.id ?? null, port: typeOld ? port : undefined,
      oldVessel: typeOld ? oldVessel : undefined, oldVoyage: typeOld ? oldVoyage : undefined,
      newVessel: vessel, newVoyage: voyage, newEtd: etd || undefined, newEta: eta, reason, atFault: fault, comment,
    })
    setBusy(false)
    if (e) { setErr(e); return }
    onSaved(`Rolled over to ${vessel.trim().toUpperCase()}${voyage.trim() ? ` ${voyage.trim().toUpperCase()}` : ''}, ETA ${bkDate(eta)}${added != null ? ` (${daysText(added)})` : ''}.`)
  }

  const seg = (w: RollWhere, label: string, off: boolean, title?: string) => (
    <button type="button" aria-pressed={where === w} disabled={off} title={title} onClick={() => { setWhere(w); setErr(null) }}
      className={`rounded px-3 py-1 text-[12px] ${where === w ? 'bk-chip-transit font-semibold' : 'bk-text-2'} ${off ? 'opacity-50' : ''}`}>{label}</button>
  )

  return (
    <div className="bk-note mt-3 space-y-3" data-testid="rollover-form" role="group" aria-label="Roll over">
      <div className="flex flex-wrap items-center gap-3">
        <span className="bk-label">Rolled over</span>
        <span className="inline-flex rounded-btn border p-0.5" style={{ borderColor: 'var(--bk-row)' }} role="group" aria-label="Where it rolled over">
          {seg('POL', 'At POL', sailed, sailed ? 'It has sailed from POL' : undefined)}
          {seg('TS', 'At transhipment', false)}
        </span>
      </div>

      {where === 'TS' && legs.length > 0 && (
        <label className="bk-label block">Transhipment leg
          <select className="bk-input mt-1" value={leg} onChange={(e) => setLeg(e.target.value)}>
            {legs.map((l, i) => <option key={l.id} value={l.id}>Transhipment {i + 1}: {vv(l.vessel_name, l.voyage)}{l.port_name ? ` at ${l.port_name}` : ''}</option>)}
            <option value={NEW_LEG}>A transhipment not saved yet</option>
          </select>
        </label>
      )}

      {typeOld ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="bk-label">Transhipment port *<input className="bk-input mt-1" value={port} maxLength={120} placeholder="e.g. Colombo (LKCMB)" onChange={(e) => setPort(e.target.value)} /></label>
          <label className="bk-label">Old vessel<input className="bk-input mt-1" value={oldVessel} maxLength={120} onChange={(e) => setOldVessel(e.target.value)} /></label>
          <label className="bk-label">Old voyage<input className="bk-input mt-1" value={oldVoyage} maxLength={40} onChange={(e) => setOldVoyage(e.target.value)} /></label>
        </div>
      ) : (
        <p className="text-[12px]"><span className="bk-muted">Old vessel:</span> <span className="font-medium">{where === 'POL' ? vv(f.vesselName, f.voyageNo) : vv(chosenLeg?.vessel_name, chosenLeg?.voyage)}</span>
          <span className="bk-muted"> · ETA {bkDate(oldEta) || '-'}</span></p>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        <label className="bk-label">New vessel *<input className="bk-input mt-1" value={vessel} maxLength={120} onChange={(e) => setVessel(e.target.value)} /></label>
        <label className="bk-label">New voyage<input className="bk-input mt-1" value={voyage} maxLength={40} onChange={(e) => setVoyage(e.target.value)} /></label>
        <label className="bk-label">New ETD{where === 'POL' ? ' from POL' : ' from port'}<DateInput className="mt-1" value={etd} onChange={setEtd} aria-label="New ETD" /></label>
        <label className="bk-label">New ETA at POD *<DateInput className="mt-1" value={eta} onChange={setEta} aria-label="New ETA at POD" /></label>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
        <label className="bk-label">Reason *
          <select className="bk-input mt-1" value={reason} onChange={(e) => setReason(e.target.value as RollReason)}>
            <option value="">Choose</option>
            {(['Customer', 'Line/Agent'] as const).map((g) => (
              <optgroup key={g} label={`Due to ${g === 'Customer' ? 'customer' : 'line or agent'}`}>
                {ROLL_REASONS.filter((r) => r.group === g).map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="bk-label">At fault *
          <select className="bk-input mt-1" value={fault} onChange={(e) => setFault(e.target.value as RollFault)} aria-label="Who is at fault">
            <option value="">Choose</option>
            {AT_FAULT.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </label>
        <label className="bk-label sm:col-span-2">Comment<input className="bk-input mt-1" value={comment} maxLength={500} onChange={(e) => setComment(e.target.value)} /></label>
      </div>

      {added != null && eta && <p className="bk-caption">{daysText(added)} against the old ETA.</p>}
      {err && <p className="bk-danger text-[12px]" role="alert">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="bk-btn bk-btn-primary bk-btn-sm" disabled={busy} onClick={() => void save()}>{busy ? 'Saving' : 'Save roll-over'}</button>
        <button type="button" className="bk-btn bk-btn-ghost bk-btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

/** The marker on the lifecycle: one line per roll-over, oldest first. */
export function RollMarkers({ rows }: { rows: Rollover[] }) {
  if (!rows.length) return null
  return (
    <ul className="mt-1 space-y-0.5" data-testid="rollover-markers">
      {rows.map((r) => (
        <li key={r.id} className="bk-warning text-[11px]">
          <RotateCcw size={11} aria-hidden="true" className="mr-1 inline align-[-1px]" />
          Rolled over at {whereLabel(r.at_where, r.port_name)} on {bkDate(r.rolled_at, true)}: {vv(r.old_vessel, r.old_voyage)} → {vv(r.new_vessel, r.new_voyage)}
          {' · '}{r.reason_group}: {reasonLabel(r.reason)}{' · '}at fault: {faultLabel(r.at_fault)}{r.days_added != null ? ` · ${daysText(r.days_added)}` : ''}
          <span className="bk-muted">{r.comment ? ` · ${r.comment}` : ''}{r.rolled_by_name ? ` · by ${r.rolled_by_name}` : ''}</span>
        </li>
      ))}
    </ul>
  )
}

