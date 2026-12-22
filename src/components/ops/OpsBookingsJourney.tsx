import { useState, type ReactNode } from 'react'
import { InHero } from '../ui/heroSlot'
import type { BlPendingRow } from '../../lib/blPending'
import type { ReleaseHoldRow } from '../../lib/releaseHold'
import { OdexFilingList, type OdexDue } from './OdexFiling'

/**
 * Bookings count cards (Ameya, 20 Dec: "add no. of bls who's release bl has not been received, bl pending and booking pending ... in
 * the booking page in a creative way so we can directly go there", then "you can show these 3 as cards too" for the heading's open,
 * arriving and on hold counts; he picked mockup Option C "without the ship thingy"). RKS only, in the blue hero band.
 * Left: the three booking counts. Right: the paperwork lists as a route in shipment order: Booking pending (before sailing), BL pending,
 * Release BL not received (arrived at POD). Every row and card opens its list on this page.
 * Siddharth, 22 Dec: "To be filed on Odex" is only a number: on a phone the third count, in place of On hold; on a computer the card before
 * Release BL not received. A press opens its short list, each booking opening its Lifecycle. Where there is no Odex list (Kinetic, or it could not be read) On hold stays. On hold is still in Filters.
 */
export type JourneyKey = 'open' | 'arriving' | 'hold' | 'line' | 'bl' | 'release'

const ICON: Record<'open' | 'arriving' | 'hold' | 'odex', ReactNode> = {
  open: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M3 13h18" /></>,
  arriving: <><path d="M12 3v11" /><path d="M7 9.5l5 5 5-5" /><path d="M4 20h16" /></>,
  odex: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /><path d="M9 14l2 2 4-4" /></>,
  hold: <><circle cx="12" cy="12" r="9" /><path d="M10 9v6" /><path d="M14 9v6" /></>,
}
const Icon = ({ k }: { k: keyof typeof ICON }) => (
  <svg className="bkj-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{ICON[k]}</svg>
)
const Chev = () => (
  <svg className="bkj-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
)

/** A count, or a dash while it loads (or could not be read). */
const num = (n: number | undefined) => (n === undefined ? '–' : String(n))

/** The card lines under each paperwork count, from the same rows the lists show. */
function blSub(rows: BlPendingRow[] | undefined): { text: string; warn: boolean } | null {
  if (!rows) return null
  const arrived = rows.filter((r) => r.arrived).length
  return arrived ? { text: `${arrived} already arrived`, warn: true } : { text: rows.length ? 'None arrived yet' : 'Every BL is in', warn: false }
}
function releaseSub(rows: ReleaseHoldRow[] | undefined): { text: string; warn: boolean } | null {
  if (!rows) return null
  if (!rows.length) return { text: 'Every arrived import has its release BL', warn: false }
  const held = rows.filter((r) => r.agent_hold).length
  const late = rows.filter((r) => r.days_since_arrival > 7).length
  const parts = [late ? `${late} arrived over 7 days ago` : '', held ? `${held} on hold by agent` : ''].filter(Boolean)
  return parts.length ? { text: parts.join(' · '), warn: true } : { text: 'All arrived in the last 7 days', warn: false }
}

export function OpsBookingsJourney({ open, arriving, hold, line, blRows, releaseRows, odex, active, onOpen }: {
  open?: number; arriving?: number; hold?: number; line?: number
  blRows?: BlPendingRow[]; releaseRows?: ReleaseHoldRow[]; odex?: OdexDue | null
  active: JourneyKey | null
  onOpen: (k: JourneyKey) => void
}) {
  const [odexOpen, setOdexOpen] = useState(false)
  const rows: { k: 'open' | 'arriving' | 'hold' | 'odex'; n?: number; label: string }[] = [
    { k: 'open', n: open, label: 'Open bookings' },
    { k: 'arriving', n: arriving, label: 'Arriving this week' },
    odex === null ? { k: 'hold', n: hold, label: 'On hold' } : { k: 'odex', n: odex?.rows.length, label: 'To be filed on Odex' },
  ]
  const odexLate = odex?.rows.filter((x) => x.late > 0).length ?? 0
  const bl = blSub(blRows)
  const rel = releaseSub(releaseRows)
  const stops: { k: 'line' | 'bl' | 'release'; n?: number; label: string; stage: string; sub: { text: string; warn: boolean } | null; tag?: string }[] = [
    { k: 'line', n: line, label: 'Booking pending', stage: 'Before sailing', sub: line === undefined ? null : { text: line ? 'No line booking no. yet' : 'Every booking has its line no.', warn: false } },
    { k: 'bl', n: blRows?.length, label: 'BL pending', stage: 'BL stage', sub: bl },
    { k: 'release', n: releaseRows?.length, label: 'Release BL not received', stage: 'Arrived at POD', sub: rel, tag: 'Imports' },
  ]
  return (
    <InHero fallback={false}>
      <section className={`bkj${odex === null ? '' : ' bkj-odex-on'}`} aria-label="Booking counts" data-testid="bookings-journey">
        <div className="bkj-left">
          <p className="bkj-label">Bookings</p>
          <div className="bkj-rows">
            {rows.map((r) => r.k === 'odex' ? (
              <button key={r.k} type="button" className="bkj-row bkj-phone" data-testid="journey-odex-count" aria-expanded={odexOpen} aria-pressed={odexOpen} onClick={() => setOdexOpen((v) => !v)}>
                <Icon k="odex" /><span className="bkj-row-label">{r.label}</span><span className={`bkj-num${odexLate ? ' bkj-sub-warn' : ''}`}>{num(r.n)}</span><Chev />
              </button>
            ) : (
              <button key={r.k} type="button" className="bkj-row" data-testid={`journey-${r.k}`} aria-pressed={active === r.k} onClick={() => onOpen(r.k as JourneyKey)}>
                <Icon k={r.k} /><span className="bkj-row-label">{r.label}</span><span className="bkj-num">{num(r.n)}</span><Chev />
              </button>
            ))}
          </div>
          {odexOpen && odex && <div className="bkj-phone"><OdexFilingList data={odex} /></div>}
        </div>
        <div className="bkj-right">
          <p className="bkj-label">Shipment paperwork, in order</p>
          <ol className="bkj-route m-stagger">
            {stops.flatMap((s) => [s.k === 'release' && odex !== null && (
            <li key="odex" className={`bkj-wide${odexLate ? ' bkj-warn' : ''}`}>
              <button type="button" className="bkj-stop" data-testid="journey-odex-stop" aria-expanded={odexOpen} aria-pressed={odexOpen} onClick={() => setOdexOpen((v) => !v)}>
                <span className="bkj-stage">Before arrival<Chev /></span>
                <span className="bkj-main"><span className="bkj-big">{num(odex?.rows.length)}</span><span className="bkj-name">To be filed on Odex</span><span className="bkj-tag">Imports</span></span>
                {odex && <span className={`bkj-sub${odexLate ? ' bkj-sub-warn' : ''}`}>{odexLate ? `${odexLate} overdue` : odex.rows.length ? 'Due today' : 'Nothing due'}</span>}
              </button>
            </li>), (
              <li key={s.k} className={s.sub?.warn ? 'bkj-warn' : undefined}>
                <button type="button" className="bkj-stop" data-testid={`journey-${s.k}`} aria-pressed={active === s.k} onClick={() => onOpen(s.k)}>
                  <span className="bkj-stage">{s.stage}<Chev /></span>
                  <span className="bkj-main"><span className="bkj-big">{num(s.n)}</span><span className="bkj-name">{s.label}</span>{s.tag && <span className="bkj-tag">{s.tag}</span>}</span>
                  {s.sub && <span className={`bkj-sub${s.sub.warn ? ' bkj-sub-warn' : ''}`}>{s.sub.text}</span>}
                </button>
              </li>)])}
          </ol>
          {odexOpen && odex && <div className="bkj-wide bkj-odex-side"><OdexFilingList data={odex} /></div>}
        </div>
      </section>
    </InHero>
  )
}
