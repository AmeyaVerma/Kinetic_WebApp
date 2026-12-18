import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { companyKindOf, COMPANY_SHORT, type CompanyKind } from '../../../lib/company'
import { fmtNum, fyLabel, fyMonths, fyRange, monthLabel, monthShort } from './opsReportData'
import { Bars, EXPORT_COLOR, IMPORT_COLOR, Panel, Tile, VIZ } from './Charts'
import { ReportTable, type Col } from './ReportTable'

/**
 * Group view: RKS, Kinetic and Fedrex volumes side by side, with a company switch. Counts only (bookings, containers, TEU).
 * The figures come from the database function ops_group_volumes (SQL file 0791), which answers only for the companies the person
 * is an Admin of. Until that file is applied the screen says so and shows nothing.
 *   RKS: freight bookings (ff_shipments). Kinetic: NVOCC bookings (bookings) plus any freight bookings it has. Fedrex: CFS job orders.
 */

interface GroupRow { company_id: string; company: string; month: string; direction: string; bookings: number; containers: number; teu: number }
const ORDER: CompanyKind[] = ['rks', 'kinetic', 'fedrex']
const COLOR: Record<CompanyKind, string> = { rks: VIZ[0], kinetic: VIZ[1], fedrex: VIZ[2] }

export function GroupVolumes({ fy }: { fy: number }) {
  const [data, setData] = useState<GroupRow[] | null>(null)
  const [err, setErr] = useState('')
  const [pick, setPick] = useState<'all' | CompanyKind>('all')
  const { from, to } = fyRange(fy)
  useEffect(() => {
    let live = true
    setData(null); setErr('')
    void Promise.resolve(supabase.rpc('ops_group_volumes', { p_from: from, p_to: to })).then(({ data: d, error }) => {
      if (!live) return
      if (error) { setErr(/function|does not exist|schema cache|PGRST202/i.test(error.message) ? 'missing' : 'failed'); return }
      setData(((d ?? []) as GroupRow[]).map((r) => ({ ...r, bookings: Number(r.bookings) || 0, containers: Number(r.containers) || 0, teu: Number(r.teu) || 0 })))
    })
    return () => { live = false }
  }, [from, to])

  const months = fyMonths(fy)
  const rows = useMemo(() => (data ?? []).filter((r) => pick === 'all' || companyKindOf(r.company) === pick), [data, pick])
  const kinds = useMemo(() => ORDER.filter((k) => (data ?? []).some((r) => companyKindOf(r.company) === k)), [data])

  if (err === 'missing') return <p className="rounded-card border border-dashed border-border px-4 py-6 text-[13px] text-text-2">The group view needs the database change in SQL file 0791 (ops_group_volumes). Once it is applied, RKS, Kinetic and Fedrex volumes show here side by side.</p>
  if (err) return <p className="text-[12px] text-danger">The group figures could not be read just now.</p>
  if (!data) return <p className="py-8 text-center text-[12px] text-text-muted">Reading the group figures…</p>

  const sum = (rs: GroupRow[], k: 'bookings' | 'containers' | 'teu') => rs.reduce((a, r) => a + r[k], 0)
  const perKind = (k: CompanyKind) => data.filter((r) => companyKindOf(r.company) === k)
  const chart = months.map((m) => {
    const inM = rows.filter((r) => r.month === m)
    return pick === 'all'
      ? { label: monthShort(m), ...Object.fromEntries(kinds.map((k) => [k, sum(inM.filter((r) => companyKindOf(r.company) === k), 'teu')])) }
      : { label: monthShort(m), Import: sum(inM.filter((r) => r.direction === 'Import'), 'teu'), Export: sum(inM.filter((r) => r.direction !== 'Import'), 'teu') }
  })
  const tableRows = (pick === 'all' ? kinds : [pick]).flatMap((k) => months.map((m) => {
    const rs = data.filter((r) => companyKindOf(r.company) === k && r.month === m)
    return { company: COMPANY_SHORT[k], month: monthLabel(m), impN: sum(rs.filter((r) => r.direction === 'Import'), 'bookings'), expN: sum(rs.filter((r) => r.direction !== 'Import'), 'bookings'), containers: sum(rs, 'containers'), teu: sum(rs, 'teu'), sortKey: `${ORDER.indexOf(k)}${m}`, monthKey: `${m}${ORDER.indexOf(k)}` }
  })).filter((r) => r.impN + r.expN + r.containers > 0)
  const cols: Col[] = [{ key: 'company', label: 'Company' }, { key: 'month', label: 'Month', sortKey: 'monthKey' }, { key: 'impN', label: 'Import bookings', num: true }, { key: 'expN', label: 'Export bookings', num: true }, { key: 'containers', label: 'Containers', num: true }, { key: 'teu', label: 'TEU', num: true }]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-text-muted">Company</span>
        <span className="inline-flex rounded-btn border border-border p-0.5 text-[12px]">
          {(['all', ...kinds] as const).map((k) => (
            <button key={k} type="button" onClick={() => setPick(k)} className={`inline-flex items-center gap-1.5 rounded px-3 py-1 ${pick === k ? 'bg-accent-tint text-accent' : 'text-text-2'}`}>
              {k !== 'all' && <span className="h-2 w-2 rounded-full" style={{ background: COLOR[k] }} />}{k === 'all' ? 'Whole group' : COMPANY_SHORT[k]}
            </button>
          ))}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={`Group TEU ${fyLabel(fy)}`} value={sum(data, 'teu')} color={VIZ[6]} sub={`${fmtNum(sum(data, 'bookings'))} bookings and jobs`} />
        {kinds.map((k) => <Tile key={k} label={COMPANY_SHORT[k]} value={`${fmtNum(sum(perKind(k), 'teu'))} TEU`} color={COLOR[k]} sub={`${fmtNum(sum(perKind(k), 'bookings'))} bookings · ${fmtNum(sum(perKind(k), 'containers'))} containers`} />)}
      </div>
      <Panel title={pick === 'all' ? 'TEU per month by company' : `${COMPANY_SHORT[pick]}: TEU per month`}
        note="RKS counts freight bookings, Kinetic counts NVOCC bookings (and any freight bookings), Fedrex counts CFS job orders. Test, voided and deleted records are left out. 1 TEU is a 20 ft container; 40 ft and 45 ft are 2.">
        <Bars data={chart} x="label" stacked={pick === 'all'}
          series={pick === 'all' ? kinds.map((k) => ({ key: k, label: COMPANY_SHORT[k], color: COLOR[k] })) : [{ key: 'Import', label: 'Import', color: IMPORT_COLOR }, { key: 'Export', label: 'Export', color: EXPORT_COLOR }]} />
      </Panel>
      <ReportTable key={pick} title={`Group volumes ${fyLabel(fy)}`} subtitle={[pick === 'all' ? 'RKS, Kinetic and Fedrex' : COMPANY_SHORT[pick]]} cols={cols} rows={tableRows} sort={{ col: 'company', desc: false }}
        total={{ company: 'Total', impN: tableRows.reduce((a, r) => a + r.impN, 0), expN: tableRows.reduce((a, r) => a + r.expN, 0), containers: tableRows.reduce((a, r) => a + r.containers, 0), teu: tableRows.reduce((a, r) => a + r.teu, 0) }} />
    </div>
  )
}
