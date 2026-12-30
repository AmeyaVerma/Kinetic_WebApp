import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { InHero } from '../ui/heroSlot'
import { useFoldedCounts } from '../ui/foldCounts'

/**
 * The counts over the NVOCC bookings list, in shipment order (C5, S14): the same band as on the freight list (OpsBookingsJourney), its styles, and Kinetic's own
 * stops. Left the bookings themselves, right what needs a hand on the way: sailing soon, House BLs, free days, and what can be closed. Each opens exactly the bookings it counts.
 */
export type NvStop = 'open' | 'arriving15' | 'hold' | 'sailing15' | 'bl' | 'freedays' | 'toclose'
const num = (n: number | null | undefined) => (n === undefined || n === null ? '–' : String(n))
const Chev = () => <ChevronRight className="bkj-chev" size={16} aria-hidden="true" />
const Ico = ({ children }: { children: ReactNode }) => <svg className="bkj-ico" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
const ICON: Record<'open' | 'arriving15' | 'hold', ReactNode> = {
  open: <Ico><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><path d="M3 13h18" /></Ico>,
  arriving15: <Ico><path d="M12 3v11" /><path d="M7 9.5l5 5 5-5" /><path d="M4 20h16" /></Ico>,
  hold: <Ico><circle cx="12" cy="12" r="9" /><path d="M10 9v6" /><path d="M14 9v6" /></Ico>,
}

export function KlBookingsJourney({ n, blRed, active, onOpen }: { n: Partial<Record<NvStop, number | null>>; blRed?: number; active: NvStop | null; onOpen: (k: NvStop) => void }) {
  const rows: { k: 'open' | 'arriving15' | 'hold'; label: string }[] = [{ k: 'open', label: 'Open bookings' }, { k: 'arriving15', label: 'Arriving, next 15 days' }, { k: 'hold', label: 'On hold' }]
  const stops: { k: NvStop; label: string; stage: string; sub?: string; warn?: boolean }[] = [
    { k: 'sailing15', label: 'Sailing soon', stage: 'Before sailing', sub: 'Next 15 days' },
    { k: 'bl', label: 'BL pending', stage: 'BL stage', sub: blRed ? `${blRed} red` : n.bl ? 'None late' : n.bl === 0 ? 'Every BL is in' : undefined, warn: !!blRed },
    { k: 'freedays', label: 'Free days over or ending', stage: 'Containers out', sub: n.freedays ? 'Over, or within 3 days' : n.freedays === 0 ? 'None' : undefined, warn: !!n.freedays },
    { k: 'toclose', label: 'To be closed', stage: 'Empties back', sub: n.toclose ? 'Every container is back' : n.toclose === 0 ? 'None' : undefined },
  ]
  const { folded, foldButton } = useFoldedCounts()
  return (
    <InHero fallback={false}>
      <section className={`bkj bkj-odex-on bkj-four${folded ? ' bkj-folded' : ''}`} aria-label="Booking counts" data-testid="nv-journey">
        <div className="bkj-left">
          <p className="bkj-label">Bookings</p>
          <div className="bkj-rows">{rows.map((r) => (
            <button key={r.k} type="button" className="bkj-row" data-testid={`journey-${r.k}`} aria-pressed={active === r.k} onClick={() => onOpen(r.k)}>{ICON[r.k]}<span className="bkj-row-label">{r.label}</span><span className="bkj-num">{num(n[r.k])}</span><Chev /></button>))}</div>
        </div>
        <div className="bkj-right">
          <p className="bkj-label">On the way, in order</p>
          <ol className="bkj-route m-stagger">{stops.map((s) => (
            <li key={s.k} className={s.warn ? 'bkj-warn' : undefined}>
              <button type="button" className="bkj-stop" data-testid={`journey-${s.k}`} aria-pressed={active === s.k} onClick={() => onOpen(s.k)}>
                <span className="bkj-stage">{s.stage}<Chev /></span>
                <span className="bkj-main"><span className="bkj-big">{num(n[s.k])}</span><span className="bkj-name">{s.label}</span></span>
                {s.sub && <span className={`bkj-sub${s.warn ? ' bkj-sub-warn' : ''}`}>{s.sub}</span>}
              </button>
            </li>))}</ol>
        </div>
        {foldButton}
      </section>
    </InHero>
  )
}
