import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Banner, Empty, MONO, PageHead, Pager, PAGE_SIZE, PCard, P_TD, P_TH } from '../../../components/portalShell/PortalShell'
import { InHero } from '../../../components/ui/heroSlot'
import { HeroFigures } from '../../../components/ui/rksCards'
import { Loading } from '../../../components/ui/Loading'
import { applyPortalTab } from '../../../lib/portalHost'
import { boxLine, day, loadRksDetention, type RksBox, type RksShipmentRow } from './rksPortal'

const TONE = { ok: 'text-success', warn: 'text-warning', bad: 'text-danger', muted: 'text-text-muted' }

/** Kinetic: every box not back yet, with its free days. Free days only: no rate and no amount (docs/KINETIC_PORTAL_RULES.md, rule 1). */
export function FreeDaysPage({ rows }: { rows: RksShipmentRow[] }) {
  const navigate = useNavigate()
  const [boxes, setBoxes] = useState<RksBox[] | null>(null)
  const [err, setErr] = useState('')
  const [page, setPage] = useState(0)
  useEffect(() => { applyPortalTab('kinetic', 'customer', 'Free days') }, [])
  useEffect(() => { void loadRksDetention().then(setBoxes).catch((e: unknown) => { setBoxes([]); setErr(e instanceof Error ? e.message : 'Could not load your containers.') }) }, [])
  if (!boxes) return <Loading />
  const exports_ = new Set(rows.filter((r) => (r.direction ?? '').toLowerCase() === 'export').map((r) => r.ref))
  // the ones to act on first; a box without checked free days or not started has no count and goes last
  const out = boxes.filter((b) => !b.returnedOn).sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999) || a.ref.localeCompare(b.ref)).map((b) => ({ b, line: boxLine(b, { export: exports_.has(b.ref) }) }))
  const n = (t: keyof typeof TONE) => out.filter((x) => x.line.tone === t).length
  const shown = out.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const to = (ref: string) => `/shipments/${encodeURIComponent(ref)}`
  return (
    <>
      <PageHead title="Free days" note="Your containers that are not back yet." />
      <InHero>
        <HeroFigures testId="portal-free-days" items={[
          { label: 'Containers', value: out.length }, { label: '3 days or less left', value: n('warn') }, { label: 'Over free days', value: n('bad'), tone: n('bad') ? 'danger' : undefined },
        ]} />
      </InHero>
      {err && <Banner tone="bad">{err}</Banner>}
      <PCard pad={false}>
        {out.length === 0 ? <Empty>No containers are out.</Empty> : <>
          <div className="hidden md:block"><table className="w-full" data-testid="free-days">
            <thead className="bg-surface-head"><tr>
              <th className={P_TH}>Container</th><th className={P_TH}>Size</th><th className={P_TH}>Booking</th><th className={P_TH}>Counted from</th><th className={P_TH}>Free until</th><th className={P_TH}>Free days</th>
            </tr></thead>
            <tbody>
              {shown.map(({ b, line }) => (
                <tr key={`${b.ref}-${b.containerNo}`} className="cursor-pointer border-t border-row-line hover:bg-surface-head" onClick={() => navigate(to(b.ref))}>
                  <td className={`${P_TD} ${MONO} font-semibold`}>{b.containerNo}</td>
                  <td className={P_TD}>{b.sizeType ?? '—'}</td>
                  <td className={P_TD}><Link to={to(b.ref)} className={MONO} onClick={(e) => e.stopPropagation()}>{b.ref}</Link></td>
                  <td className={P_TD}>{day(b.dischargedOn)}</td>
                  <td className={P_TD}>{b.freeDays == null ? '—' : day(b.freeEndsOn)}</td>
                  <td className={P_TD}><span className={`font-medium ${TONE[line.tone]}`}>{left(b, line.text)}</span></td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <ul className="divide-y divide-row-line md:hidden">
            {shown.map(({ b, line }) => (
              <li key={`${b.ref}-${b.containerNo}`}><Link to={to(b.ref)} className="block px-5 py-3 text-[13px]">
                <span className="flex justify-between gap-2"><b className={MONO}>{b.containerNo}</b><span className={`${MONO} text-text-muted`}>{b.ref}</span></span>
                <span className={`mt-1 block font-medium ${TONE[line.tone]}`}>{line.text}</span>
              </Link></li>
            ))}
          </ul>
          <Pager page={page} total={out.length} onPage={setPage} />
        </>}
      </PCard>
    </>
  )
}

/** The dates have their own columns here, so this one only counts. */
function left(b: RksBox, text: string): string {
  if (b.freeDays == null) return 'Not set yet'
  if (!b.dischargedOn || b.overDays > 0) return text
  return b.daysLeft == null ? '—' : `${b.daysLeft} ${b.daysLeft === 1 ? 'day' : 'days'} left`
}
