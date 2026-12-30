import { useEffect, useMemo, useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { Link } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { CsvButton } from '../../components/ui/CsvButton'
import { CONTAINER_OP_STATUSES } from '../../lib/types'
import { POSITION_SIZES, positionReport } from '../../lib/klPositionReport'
import { loadFleet, type FleetLoad } from '../kinetic/klFleet'
import { BackLink } from '../../components/ui/BackLink'

const SIZE_COLUMNS = POSITION_SIZES.map((key) => ({ key, label: key }))

/** Counted from the container states of the Fleet page (lib/klPositionReport), never typed. */
export function ContainerPositionReportPage() {
  const [fleet, setFleet] = useState<FleetLoad | null>(null)
  useEffect(() => { let live = true; void loadFleet().then((r) => { if (live) setFleet(r) }); return () => { live = false } }, [])
  const report = useMemo(() => positionReport(fleet?.boxes ?? []), [fleet])
  const allRows = report.rows, totalsRow = report.total
  const left = [report.gone && `${report.gone} off-hire, lost or leased out`, report.otherSize && `${report.otherSize} of another size`, report.noState && `${report.noState} with no state yet`].filter(Boolean).join(', ')

  const csvRows = useMemo(
    () =>
      allRows.map((r, i) => {
        const row: Record<string, unknown> = { 'Sr No': i + 1, Location: r.label }
        for (const status of CONTAINER_OP_STATUSES) {
          for (const size of SIZE_COLUMNS) {
            row[`${status.label} ${size.label}`] = r.counts[`${status.value}:${size.key}`]
          }
        }
        row.Total = r.total
        return row
      }),
    [allRows],
  )

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/mnr" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> MNR
        </BackLink>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Container Position Report</h1>
            <p className="mt-1 text-sm text-muted">
              Containers by place, state and size.
            </p>
          </div>
          <CsvButton filename="container-position-report" rows={csvRows} />
        </div>
      </div></HeroTitle>

      {fleet?.error && <p role="alert" className="text-sm text-accent-coral">The fleet could not be read: {fleet.error}</p>}
      {fleet && !fleet.error && (
        <p className="text-xs text-muted">
          Counted from the same states as the <Link to="/fleet" className="font-medium text-link hover:underline">Fleet page</Link>.{left ? ` Not counted here: ${left}.` : ''} MT includes empties back at a depot, in repair or on hold. Loaded in CFS is not kept in Fleet, so it stays empty.
        </p>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <thead>
              <tr>
                <th
                  rowSpan={2}
                  className="sticky left-0 z-10 border-b border-r border-line bg-surface-2 px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted"
                >
                  Sr
                </th>
                <th
                  rowSpan={2}
                  className="sticky left-9 z-10 border-b border-r border-line bg-surface-2 px-4 py-2 text-[11px] font-semibold uppercase tracking-wide text-muted"
                >
                  Location
                </th>
                {CONTAINER_OP_STATUSES.map((status) => (
                  <th
                    key={status.value}
                    colSpan={2}
                    className="border-b border-l border-line bg-primary/10 px-3 py-1.5 text-center text-[11px] font-semibold uppercase tracking-wide text-primary"
                  >
                    {status.label}
                  </th>
                ))}
                <th
                  rowSpan={2}
                  className="border-b border-l border-line bg-oks px-4 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-ok"
                >
                  Total
                </th>
              </tr>
              <tr>
                {CONTAINER_OP_STATUSES.map((status) =>
                  SIZE_COLUMNS.map((size) => (
                    <th
                      key={`${status.value}-${size.key}`}
                      className="border-b border-l border-line bg-surface-2/60 px-3 py-1.5 text-center font-mono text-[10px] font-semibold text-muted"
                    >
                      {size.label}
                    </th>
                  )),
                )}
              </tr>
            </thead>
            <tbody>
              {!fleet && <tr><td colSpan={3 + CONTAINER_OP_STATUSES.length * 2} className="px-4 py-6 text-center text-sm text-muted">Loading…</td></tr>}
              {fleet && allRows.map((r, i) => (
                <tr key={r.key} className={r.key === '?' ? 'bg-accent-orange/5' : undefined}>
                  <td className="sticky left-0 z-10 border-b border-r border-line bg-surface px-3 py-2 font-mono text-xs text-muted">
                    {i + 1}
                  </td>
                  <td className="sticky left-9 z-10 border-b border-r border-line bg-surface px-4 py-2 text-xs font-medium text-body">
                    {r.label}
                  </td>
                  {CONTAINER_OP_STATUSES.map((status) =>
                    SIZE_COLUMNS.map((size) => (
                      <td
                        key={`${status.value}-${size.key}`}
                        className="border-b border-l border-line px-3 py-2 text-center font-mono text-xs text-body"
                      >
                        {r.counts[`${status.value}:${size.key}`] || <span className="text-muted">—</span>}
                      </td>
                    )),
                  )}
                  <td className="border-b border-l border-line bg-oks/40 px-4 py-2 text-center font-mono text-xs font-semibold text-ok">
                    {r.total}
                  </td>
                </tr>
              ))}
              <tr>
                <td
                  colSpan={2}
                  className="sticky left-0 z-10 border-r border-line bg-surface-2 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-heading"
                >
                  Total
                </td>
                {CONTAINER_OP_STATUSES.map((status) =>
                  SIZE_COLUMNS.map((size) => (
                    <td
                      key={`${status.value}-${size.key}`}
                      className="border-l border-line bg-surface-2 px-3 py-2 text-center font-mono text-xs font-semibold text-heading"
                    >
                      {totalsRow.counts[`${status.value}:${size.key}`]}
                    </td>
                  )),
                )}
                <td className="border-l border-line bg-[#10B981] px-4 py-2 text-center font-mono text-xs font-bold text-white">
                  {totalsRow.total}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
