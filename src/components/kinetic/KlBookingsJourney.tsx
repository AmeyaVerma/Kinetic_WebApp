import { InHero } from '../ui/heroSlot'

/**
 * The NVOCC bookings counts, drawn as the RKS Bookings header (ops/OpsBookingsJourney; its look is bookings-journey.css): the booking counts on the left, what
 * waits at each stage on the right in shipment order. Each opens its list (Siddharth, 24 Dec: Kinetic like RKS).
 */
export type NvJourneyKey = 'open' | 'arriving' | 'hold' | 'sailing' | 'bl' | 'over' | 'toclose'
const PATH: Record<'open' | 'arriving' | 'hold', string[]> = {
  open: ['M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z', 'M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2', 'M3 13h18'],
  arriving: ['M12 3v11', 'M7 9.5l5 5 5-5', 'M4 20h16'],
  hold: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M10 9v6', 'M14 9v6'],
}
const Svg = ({ d, cls }: { d: string[]; cls: string }) => <svg className={cls} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d.map((p) => <path key={p} d={p} />)}</svg>
const Chev = () => <Svg cls="bkj-chev" d={['M9 6l6 6-6 6']} />
const num = (n: number | null | undefined) => (n === undefined || n === null ? '–' : String(n))

export function KlBookingsJourney({ n, blRed, active, onOpen }: { n: Partial<Record<NvJourneyKey, number | null>>; blRed?: number; active: NvJourneyKey | null; onOpen: (k: NvJourneyKey) => void }) {
  const rows: { k: 'open' | 'arriving' | 'hold'; label: string }[] = [{ k: 'open', label: 'Open bookings' }, { k: 'arriving', label: 'Arriving, next 15 days' }, { k: 'hold', label: 'On hold' }]
  const stops: { k: NvJourneyKey; stage: string; label: string; sub: string; warn?: boolean }[] = [
    { k: 'sailing', stage: 'Before sailing', label: 'Sailing soon', sub: n.sailing ? 'In the next 15 days' : 'None in the next 15 days' },
    { k: 'bl', stage: 'BL stage', label: 'BL pending', sub: blRed ? `${blRed} urgent` : n.bl ? 'Not urgent yet' : 'Every BL is done', warn: !!blRed },
    { k: 'over', stage: 'At destination', label: 'Over free days', sub: n.over ? 'Empties still out' : 'No box is over', warn: !!n.over },
    { k: 'toclose', stage: 'Finish', label: 'To be closed', sub: n.toclose ? 'Every empty is back' : 'Nothing waiting' },
  ]
  return (
    <InHero fallback={false}>
      <section className="bkj bkj-odex-on bkj-four" aria-label="Booking counts" data-testid="kl-nvocc-figures">
        <div className="bkj-left"><p className="bkj-label">Bookings</p>
          <div className="bkj-rows">{rows.map((r) => <button key={r.k} type="button" className="bkj-row" data-testid={`journey-${r.k}`} aria-pressed={active === r.k} onClick={() => onOpen(r.k)}><Svg cls="bkj-ico" d={PATH[r.k]} /><span className="bkj-row-label">{r.label}</span><span className="bkj-num">{num(n[r.k])}</span><Chev /></button>)}</div>
        </div>
        <div className="bkj-right"><p className="bkj-label">What is waiting, in order</p>
          <ol className="bkj-route m-stagger">{stops.map((s) => (
            <li key={s.k} className={s.warn ? 'bkj-warn' : undefined}><button type="button" className="bkj-stop" data-testid={`journey-${s.k}`} aria-pressed={active === s.k} onClick={() => onOpen(s.k)}>
              <span className="bkj-stage">{s.stage}<Chev /></span><span className="bkj-main"><span className="bkj-big">{num(n[s.k])}</span><span className="bkj-name">{s.label}</span></span>
              {n[s.k] !== undefined && n[s.k] !== null && <span className={`bkj-sub${s.warn ? ' bkj-sub-warn' : ''}`}>{s.sub}</span>}
            </button></li>))}</ol>
        </div>
      </section>
    </InHero>
  )
}
