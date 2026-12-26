import type { ReactNode } from 'react'
import { hblOut, type KlGlance } from '../../lib/klGlance'
import { shortDay } from '../../lib/bookingGlance'
import { BkCard, Skel } from '../rks-booking/ui'

const Pair = ({ k, children, mono }: { k: string; children: ReactNode; mono?: boolean }) => (
  <div className="min-w-0"><div className="k">{k}</div><div className={`v ${mono ? 'bk-mono' : ''}`}>{children || <span className="bk-muted font-normal">Not yet</span>}</div></div>
)
/** How each House BL stands, in words. */
export function hblWords(g: KlGlance): { no: string; is: string }[] {
  const state = (h: KlGlance['hbl'][number]) => h.status === 'Released' ? (h.type === 'Original' ? h.back ? 'Original, back with us' : 'Original released' : `${h.type}, released`)
    : h.status === 'Issued' ? (h.type === 'Original' ? 'Original issued, not released' : `${h.type} issued`)
    : h.waiting ? 'Draft, waits for an Admin' : h.approved ? 'Draft, approved' : 'Draft'
  return g.hbl.map((h) => ({ no: h.no ?? 'No number yet', is: state(h) }))
}
/** The papers of an NVOCC booking in one look: our House BL, the line's MBL and DO, our DO. Staff only; a customer never sees the MBL number. */
export function KlPapersCard({ g, hblNo, onOpen }: { g: KlGlance | null | undefined; hblNo?: string | null; onOpen?: () => void }) {
  return (
    <BkCard title="Papers and dates" action={onOpen ? <button type="button" className="bk-link text-[13px] font-semibold" onClick={onOpen}>All documents</button> : undefined}>
      {g === undefined ? <Skel h={120} /> : g === null ? <p className="bk-danger text-[13px]">The papers could not be read. Reload the page.</p> : (
        <div className="bkt-pair keep-grid" data-testid="kl-papers">
          <Pair k="House BL">{g.hbl.length ? hblWords(g).map((h) => <span key={h.no} className="block"><span className="bk-mono">{h.no}</span><span className="block text-[12px] font-normal">{h.is}</span></span>) : hblNo ? <><span className="bk-mono">{hblNo}</span><span className="block text-[12px] font-normal">{hblOut(g) ? 'Released' : 'Not made in the ERP'}</span></> : null}</Pair>
          <Pair k="Line's MBL" mono={!!g.mbl}>{g.mbl ?? (g.mbl_in ? `Received ${shortDay(g.mbl_in, g.today)}, no number typed` : null)}</Pair>
          {g.import && <Pair k="Line's DO">{g.line_do?.on ? `Received ${shortDay(g.line_do.on, g.today)}` : g.line_do?.none ? 'Not needed' : null}</Pair>}
          {g.import && <Pair k="Our DO">{g.do ? <><span className="bk-mono">{g.do.no}</span><span className="block text-[12px] font-normal">{shortDay(g.do.on, g.today)}{g.do.till ? `, valid till ${shortDay(g.do.till, g.today)}` : ''}</span></> : g.do_marked ? `Released ${shortDay(g.do_marked, g.today)}` : null}</Pair>}
          <Pair k="ETD / ETA">{g.etd || g.eta ? `${shortDay(g.etd, g.today) || 'No ETD'} / ${shortDay(g.eta, g.today) || 'No ETA'}` : null}</Pair>
          <Pair k="Freight">{g.terms ? `${g.terms}, ${g.agent_collects ? 'the agent collects' : 'we collect'}` : <span className="bk-danger">Not set</span>}</Pair>
          {g.empties.last_day && <Pair k="Last free day">{shortDay(g.empties.last_day, g.today)}</Pair>}
          {!g.import && <Pair k="Pickup order (CRO)">{g.cro ? <><span className="bk-mono">{g.cro.no}</span>{g.cro.till ? <span className="block text-[12px] font-normal">valid till {shortDay(g.cro.till, g.today)}</span> : null}</> : null}</Pair>}
        </div>
      )}
    </BkCard>
  )
}
