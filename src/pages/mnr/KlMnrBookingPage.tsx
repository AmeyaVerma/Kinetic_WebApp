import { Link, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { klLeftText, klTone } from '../../lib/klBoxes'
import { Bk, Chip, Fact, Skel, bkDate, type ChipKind } from '../../components/rks-booking/ui'
import type { Tone } from '../../lib/rksMnr'
import { BackLink } from '../../components/ui/BackLink'
import { KlBoxWork, useKlBooking } from '../../components/kinetic/KlBoxWork'
import { KlStageLine } from '../../components/kinetic/KlStageLine'

/** MNR page of one Kinetic NVOCC booking (/mnr-tracking/nvocc/:id), laid out like the RKS one: the facts that matter for the containers, the eight stages, and every container with its dates. */
const TONE_CHIP: Record<Tone, ChipKind> = { red: 'hold', amber: 'customs', green: 'delivered', grey: 'outline' }
export function KlMnrBookingPage() {
  const { id } = useParams<{ id: string }>()
  const { b, loading, error } = useKlBooking(id)
  const back = <BackLink to="/free-days?tab=tracking" className="bk-link inline-flex min-h-6 items-center gap-1 text-[13px] max-md:min-h-10"><ArrowLeft size={14} aria-hidden="true" /> Back to MNR</BackLink>
  if (error) return <Bk className="py-6"><p className="bk-note bk-note-danger" role="alert">{error}</p><div className="mt-3">{back}</div></Bk>
  if (loading) return <Bk className="space-y-4 py-2"><div aria-busy="true" aria-label="Loading" className="space-y-4"><Skel h={140} /><Skel h={260} /></div></Bk>
  if (!b) return <Bk className="py-10 text-center"><p className="bk-muted text-[13px]">This booking does not exist, or it is not one of this company’s.</p><div className="mt-3">{back}</div></Bk>
  const h = b.head, w = b.worst
  return (
    <Bk className="space-y-4 pb-10">
      <header className="bk-card px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><h1 className="bk-title bk-mono">{b.ref}</h1><Chip kind={b.imp ? 'transit' : 'arrived'}>{h.direction}</Chip><Chip kind="outline">{h.closed ? 'Closed' : h.stage}</Chip>
              {w && <Chip kind={TONE_CHIP[klTone(w.left)]}>{klLeftText(w.left)}</Chip>}{b.notChecked && <Chip kind="customs">Check the free days</Chip>}</div>
            <p className="bk-text-2 mt-1 text-[13px]">{[h.customer, b.route, b.sizes].filter(Boolean).join(' · ')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">{back}<Link to={`/nvocc/${encodeURIComponent(b.ref)}?tab=container`} className="inline-flex min-h-9 items-center rounded-md border border-border px-3 text-[13px] max-md:min-h-10">Open full booking</Link></div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          <Fact label="HBL no." value={h.hbl_no} mono /><Fact label="MBL no." value={h.mbl_no} mono /><Fact label="Vessel and voyage" value={h.vessel} /><Fact label={b.imp ? 'DO released' : 'Gate cut-off'} value={bkDate(b.imp ? h.do_on : h.cutoff)} />
          <Fact label="ETD" value={bkDate(h.etd)} /><Fact label="ETA" value={bkDate(h.eta)} /><Fact label={b.imp || !w?.clock ? 'Customer’s last free day' : { p: 'Gate in by', o: 'Load by', t: 'Empty back by' }[w.clock]} value={w?.last_day ? `${bkDate(w.last_day)} (${w.no})` : ''} /><Fact label="Line’s last day" value={b.lineWorst ? `${bkDate(b.lineWorst.line_last_day)} (${b.lineWorst.no})` : ''} />
        </div>
      </header>
      <KlStageLine bookingId={b.id} />
      <KlBoxWork b={b} />
    </Bk>
  )
}
