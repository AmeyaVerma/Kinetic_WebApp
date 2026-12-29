import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { daysBetween, groupBookings, leftText, type MnrBox, type Tone } from '../../lib/rksMnr'
import { Bk, BkCard, Chip, Fact, Skel, bkDate, todayIst, type ChipKind } from '../../components/rks-booking/ui'
import { MnrContainerEdit } from '../../components/rks-booking/MnrContainerEdit'
import { MnrContainerDates } from '../../components/rks-booking/MnrContainerDates'
import { outWithDo } from '../../lib/emptyOffload'
import { DoChip, useMnrDo } from '../../components/rks-booking/mnrDo'
import { samePlace } from '../../lib/rksPendency'
import { MnrRepairs } from '../../components/rks-booking/MnrRepairs'
import { useRksLook } from '../../lib/company'
import type { MnrListState } from '../MnrTrackingPage'
import { useChangeClass } from '../../components/ui/motionKit'
import { BackLink } from '../../components/ui/BackLink'

/**
 * MNR booking page (18 Dec, Siddharth: "instead of a drop down make it look like we go inside the booking but keep only the dates there
 * w respective container info"). Route /mnr-tracking/:id, opened from a row on MNR. Styled like the booking page (header card, facts, cards)
 * but it holds only what MNR works on: the booking's MNR facts (HBL, MBL, line, vessel, ETD/ETA, free days or cut-off) and every container
 * with its dates and its own info (seal, packages, weight, depot, transporter, EIR). Dates and numbers save to the booking itself through
 * MnrContainerEdit (set_ff_container_dates), so the Container info tab and Lifecycle show the same. No amounts anywhere.
 * Data: rks_mnr_boxes() (SQL 1292 adds HBL, MBL, vessel and the container info columns), filtered to this booking.
 * RKS (19 Dec, Ameya): container dates use MnrContainerDates (calmer layout, same saves); Kinetic keeps MnrContainerEdit.
 * RKS (19 Dec, SQL 1613): a Repairs card under the dates, per container (status, who pays, damage cost, repair invoice, photos). Kinetic unchanged.
 */
const TONE_CHIP: Record<Tone, ChipKind> = { red: 'hold', amber: 'customs', green: 'delivered', grey: 'outline' }
const D = (v: string | null | undefined) => (v ? bkDate(v) : '')

/** RKS animation 47: the stage chip pops when the stage changes (a date saved moves it on). */
function StatusChip({ status }: { status: string }) {
  const pop = useChangeClass(status)
  return <span className={`inline-block ${pop}`}><Chip kind="outline">{status}</Chip></span>
}

export function MnrBookingPage() {
  const { id } = useParams<{ id: string }>()
  const location = useLocation()
  const st = location.state as { back?: string; mnr?: MnrListState } | null
  // Back returns to MNR as it was (tab, chip, search); a direct link goes to the MNR list
  const backTo = st?.back ?? '/mnr-tracking'
  const today = todayIst()
  const [boxes, setBoxes] = useState<MnrBox[] | null>(null)
  const [err, setErr] = useState('')
  const isRks = useRksLook() // Kinetic freight too since 26 Dec

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('rks_mnr_boxes')
    if (error) setErr(error.message)
    else setBoxes(((data as MnrBox[]) ?? []).filter((r) => r.ff_id === id))
  }, [id])
  useEffect(() => { void load() }, [load])
  // the last days saved from the delivery order's pop-up (DoCheckPrompt)
  useEffect(() => { const on = () => void load(); window.addEventListener('mnr-return-dates', on); return () => window.removeEventListener('mnr-return-dates', on) }, [load])
  // Siddharth, 23 Dec: the line's booking number beside the line (read from the booking; rks_mnr_boxes does not carry it)
  const [lineNo, setLineNo] = useState('')
  useEffect(() => {
    let live = true
    setLineNo('')
    if (id) void supabase.from('ff_shipments').select('line_booking_no').eq('id', id).maybeSingle().then(({ data }) => { if (live) setLineNo(((data as { line_booking_no: string | null } | null)?.line_booking_no ?? '').trim()) })
    return () => { live = false }
  }, [id])
  const dos = useMnrDo()
  const b = useMemo(() => (boxes?.length ? groupBookings(boxes, today)[0] : null), [boxes, today])

  const back = (
    <BackLink to={backTo} state={st?.mnr ? { mnr: st.mnr } : undefined} className="bk-link inline-flex items-center gap-1 text-[13px]"><ArrowLeft size={14} /> Back to MNR</BackLink>
  )
  if (err) return <Bk className="py-6"><p className="bk-muted text-[13px]">{err}</p><div className="mt-3">{back}</div></Bk>
  if (boxes === null) return <Bk className="space-y-4 py-2"><div aria-busy="true" className="space-y-4"><Skel h={140} /><Skel h={260} /></div></Bk>
  if (!b) {
    return (
      <Bk className="py-6">
        <p className="bk-muted py-10 text-center text-[13px]">This booking is not on MNR: it is closed, a test booking, or not an open import or export.{' '}
          {id && <Link to={`/freight/${id}`} className="bk-link">Open the booking</Link>}</p>
        <div className="text-center">{back}</div>
      </Bk>
    )
  }

  const imp = b.type === 'Import'
  const h = b.head
  const w = b.worst
  const cutoff = h.cutoff_on
  const cutoffIn = cutoff ? daysBetween(today, cutoff) : null
  const status = imp
    ? (b.noBoxes ? 'No containers added' : b.stageText)
    : b.exportText
  // RKS (Ameya 19 Dec): real port names, not "FPOD"; the final place is the FPOD when it differs from the POD, else the POD
  const finalName = ((samePlace(h.pod, h.fpod, h.pod_port_id, h.fpod_port_id) ? h.pod : h.fpod) ?? '').trim()
  const leftChip = imp
    ? (w ? `Free days: ${leftText(w)}` : null)
    : b.polStopped ? 'POL free days stopped' : b.polLeft !== null ? `POL free days: ${b.polLeft < 0 ? `${-b.polLeft} over` : `${b.polLeft} left`}` : null

  return (
    <Bk className="space-y-4 pb-10">
      <header className="bk-card">
        <div className="px-5 pt-4 pb-4">
          <nav className="bk-caption mb-2" aria-label="Breadcrumb">
            <BackLink to={backTo} state={st?.mnr ? { mnr: st.mnr } : undefined} className="bk-link">MNR</BackLink> <span aria-hidden="true">/</span> <span className="bk-text-2">{b.ref}</span>
          </nav>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="bk-title bk-mono">{b.ref}</h1>
                <Chip kind={imp ? 'transit' : 'arrived'}>{b.type}</Chip>
                <StatusChip status={status} />
                {isRks && b.nNotSet > 0 && <Chip kind="hold">Free days not set</Chip>}
                {leftChip && <Chip kind={TONE_CHIP[b.tone]}>{leftChip}</Chip>}
                {imp && <DoChip d={dos?.get(b.ff_id)} out={b.boxes.some((x) => outWithDo(x))} />}
              </div>
              <p className="bk-text-2 mt-1 text-[13px]">{[b.customer, b.route.replace(' → ', ' to '), b.sizes].filter(Boolean).join(' · ')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {back}
              <Link to={`/freight/${b.ff_id}?tab=container`} className="rounded-md border border-line px-3 py-1.5 text-sm">Open full booking</Link>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            <Fact label="HBL no." value={h.hbl_no} mono />
            <Fact label="MBL no." value={h.mbl_no} mono />
            <Fact label="Line" value={b.line} />
            <Fact label="Line booking no." value={lineNo} mono />
            <Fact label="Vessel · voyage" value={[h.vessel_name, h.voyage_no].filter(Boolean).join(' · ')} />
            <Fact label={imp ? 'Customer' : 'Shipper'} value={b.customer} wrap />
            <Fact label="ETD" value={D(h.etd)} />
            <Fact label="ETA" value={D(h.eta)} />
            <Fact label="Sailed" value={D(h.sailed_on)} />
            {imp ? (<>
              <Fact label={isRks && finalName ? `Arrived at ${finalName}` : 'Arrived at FPOD'} value={D(h.arrived_fpod_on)} />
              <Fact label="CFS" value={h.cfs_name} />
              <Fact label={isRks ? 'Last day to return' : 'Free days end'} value={isRks && b.nNotSet ? 'Free days not set' : w ? `${D(w.free_ends_on)}${w.container_no ? ` (${w.container_no})` : ''}` : b.notStarted ? 'Starts at port in' : ''} />
              <Fact label="Free days from" value={w ? D(w.clock_from) : isRks && b.nNotSet ? D(b.boxes.find((x) => x.clock_from)?.clock_from) : ''} />
            </>) : (<>
              <Fact label="Gate-in cut-off" value={cutoff ? `${D(cutoff)}${cutoffIn === null ? '' : cutoffIn < 0 ? ' (passed)' : cutoffIn === 0 ? ' (today)' : ` (in ${cutoffIn} day${cutoffIn === 1 ? '' : 's'})`}` : ''} />
              <Fact label="POL free days" value={h.export_free_days_pol === null ? 'No clock' : `${h.export_free_days_pol} days from empty pickup`} />
            </>)}
          </div>
        </div>
      </header>

      {isRks && !b.noBoxes ? <MnrContainerDates b={b} onSaved={load} /> : <BkCard title={b.noBoxes ? 'Containers' : `Container dates · ${b.boxes.length} container${b.boxes.length === 1 ? '' : 's'}`}>
        {b.noBoxes ? (
          <p className="text-[13px]">No containers are added on this booking yet{b.sizes ? ` (booked as ${b.sizes})` : ''}.{' '}
            <Link to={`/freight/${b.ff_id}?tab=container`} className="font-medium text-brand underline">Open {b.ref} to add them</Link></p>
        ) : (
          <div className="overflow-x-auto"><MnrContainerEdit b={b} onSaved={load} info /></div>
        )}
      </BkCard>}
      {isRks && !b.noBoxes && <MnrRepairs b={b} />}
    </Bk>
  )
}
