import { useEffect, useMemo, useState } from 'react'
import { readMnrBoxes } from '../../lib/mnrBoxes'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import type { MnrBox } from '../../lib/rksMnr'
import { portTeu, type TeuGroup, type TeuStage } from '../../lib/portTeu'
import { PageHeader } from '../../components/ui/PageHeader'
import { SplitBar } from '../../components/ui/rksCards'
import { Bk, bkDate, todayIst } from '../../components/rks-booking/ui'
import { MnrLoading, MnrPanel } from '../../components/rks-booking/mnrUi'
import { CustomerTeuCard } from '../../components/ops/CustomerTeuCard'
import { EmptyOffloadReport } from '../../components/ops/EmptyOffload'
import { MnrPendencyReport } from '../../components/rks-booking/MnrPendencyReport'

/**
 * MNR for a person on the simple view (Siddharth, 22 Dec, for the MD): "mnr mai he just needs to see the ICD pendancy report, total teus for
 * Nhava Sheva and for ICD". Two TEU totals on top (lib/portTeu.ts) with TEUs per customer
 * beside them (his words later that day: "actually move teus per customer to mnr"), then the pendency report of Reports > MNR, ICD routes only.
 * For reading: dates are set on the usual MNR page by the MNR team.
 */
const STAGES: { key: TeuStage; tone: 'a' | 'b' | 'danger' | 'muted' | 'ok'; port: string; icd: string }[] = [
  { key: 'podonly', tone: 'danger', port: '', icd: 'At port, not yet at ICD' },
  { key: 'atfinal', tone: 'b', port: 'At port, not out', icd: 'At ICD, not out' },
  { key: 'out', tone: 'ok', port: 'Out, empty not back', icd: 'Out, empty not back' },
  { key: 'arrive', tone: 'a', port: 'Yet to arrive', icd: 'Yet to arrive' },
  { key: 'notadded', tone: 'muted', port: 'Booked, not added yet', icd: 'Booked, not added yet' },
  { key: 'back', tone: 'muted', port: 'Empty returned', icd: 'Empty returned' },
]

function TeuCard({ title, g, icd, words = {} }: { title: string; g: TeuGroup | undefined; icd?: boolean; words?: Partial<Record<TeuStage, string>> }) {
  const parts = g && STAGES.filter((s) => (icd ? s.icd : s.port) && (g.by[s.key] > 0 || s.key === 'atfinal' || s.key === 'podonly'))
    .map((s) => ({ key: s.key, label: words[s.key] ?? (icd ? s.icd : s.port), value: g.by[s.key], tone: s.tone }))
  return (
    <section className="overflow-hidden rounded-card border border-border bg-surface shadow-card max-sm:[&_.rkc-legend]:!grid-cols-1" data-testid={icd ? 'teu-icd' : 'teu-port'}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pt-4 max-sm:px-4">
        <h2 className="text-[14px] font-semibold text-text">{title}</h2>
        {g && <span className="text-[12px] text-text-muted">{g.containers} container{g.containers === 1 ? '' : 's'} · {g.n20} × 20 ft · {g.n40} × 40 ft</span>}
      </div>
      <p className="px-5 pt-1 max-sm:px-4 text-[32px] font-bold leading-tight tabular-nums text-text">{g ? g.teu : '–'} <span className="text-[14px] font-medium text-text-muted">TEU</span></p>
      {icd && g && g.places.length > 0 && <p className="px-5 pb-1 pt-1 max-sm:px-4 text-[12.5px] text-text-muted">{g.places.map((p) => `${p.name} ${p.teu}`).join(' · ')}</p>}
      <SplitBar parts={parts} note={g?.unsized ? `${g.unsized} more container${g.unsized === 1 ? ' has' : 's have'} no size on the booking, so ${g.unsized === 1 ? 'it is' : 'they are'} not in the TEU.` : undefined} />
    </section>
  )
}

export function SimpleMnrPage() {
  const [boxes, setBoxes] = useState<MnrBox[] | null>(null)
  const [err, setErr] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const today = todayIst()
  useEffect(() => {
    let live = true
    void readMnrBoxes().then(({ data, error }) => {
      if (!live) return
      if (error) setErr(error.message)
      else setBoxes((data as MnrBox[] | null) ?? [])
    }, (e: unknown) => { if (live) setErr(e instanceof Error ? e.message : 'Could not load the containers.') })
    return () => { live = false }
  }, [])
  const teu = useMemo(() => (boxes ? portTeu(boxes, today) : undefined), [boxes, today])
  return (
    <Bk className="space-y-5">
      <PageHeader title="MNR" subtitle={`Nhava Sheva and ICD: import containers on open bookings, as on ${bkDate(today)}`} />
      {err ? <p className="text-[13px] text-danger">{err}</p> : <>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
          <TeuCard title="Nhava Sheva" g={teu?.nhava} />
          <TeuCard title="ICD" g={teu?.icd} icd />
          {!!teu?.onward.containers && <TeuCard title={teu.onward.places.length === 1 ? teu.onward.places[0].name : 'Other final ports'} g={teu.onward} icd words={{ podonly: 'At port, not yet there', atfinal: 'There, not out' }} />}
          <CustomerTeuCard className={teu?.onward.containers ? 'xl:col-span-3' : 'lg:col-span-2 xl:col-span-1'} />
        </div>
        <h2 className="pt-1 text-[16px] font-semibold text-text">Empty offloading status</h2>
        {boxes === null ? <MnrPanel><MnrLoading /></MnrPanel> : <EmptyOffloadReport boxes={boxes} today={today} companyName={companyName} logo={logo} />}
        <h2 className="pt-1 text-[16px] font-semibold text-text">{teu?.onward.containers ? 'ICD and port pendency report' : 'ICD pendency report'}</h2>
        {boxes === null ? <MnrPanel><MnrLoading /></MnrPanel>
          : <MnrPendencyReport icdOnly boxes={boxes} today={today} companyName={companyName} logo={logo} fpodReady={!boxes.length || boxes.some((x) => 'fpod_in_on' in x)} />}
      </>}
    </Bk>
  )
}
