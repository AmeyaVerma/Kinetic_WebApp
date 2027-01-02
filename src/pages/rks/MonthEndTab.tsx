import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileText } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { buildReport, type CrData } from '../../lib/companyReport'
import { fundsOf } from '../../lib/companyFunds'
import { dayWord } from '../../lib/companyFigures'
import { mdReport, monthName, monthsToShow, PARTS, reportTables, type FundsIn, type Kept, type MdReport } from '../../lib/mdReport'
import { logExport } from '../../lib/exportLog'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { joinTables } from '../../lib/pageSheet'
import { numberColumns } from '../../lib/sheetNumbers'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { Card } from '../../components/ops/ui'
import { Pill } from '../../components/ops/UrgentList'
import { toastError } from '../../components/ui/Toast'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/figures/monthend.css'

/**
 * Month-end MD report (January change 41), a tab of the Company report: made and kept by the ERP on the 1st (SQL 4093), downloaded here as one PDF. RKS and Kinetic, Admins only.
 * A month from before that, or one the job could not make, is made here by an Admin and kept in the same way.
 */
interface List { today: string; first: string | null; rows: { month: string; at: string; by: string | null }[] }
const fundsIn = (k: Kept): FundsIn => { const r = buildReport(k.data.funds as CrData, k.data.company.today), f = fundsOf(r); return { weeks: f.weeks, next30: f.next30, noBills: r.noBills, left: f.rows.filter((x) => x.missing.includes('Buy') || x.missing.includes('Sell') || x.missing.includes('Slot cost')).length, of: f.rows.length } }

async function download(r: MdReport) {
  const [{ pdf }, { createElement }, { MdReportDocument }, { loadInvoiceFonts }, { loadCompany }] = await Promise.all([import('@react-pdf/renderer'), import('react'), import('../../lib/pdf/templates/MdReportDocument'), import('../../lib/pdf/templates/InvoiceDocument'), import('../../lib/ffDocs')])
  const [f, c] = await Promise.all([loadInvoiceFonts(), loadCompany()]), name = `MD report ${r.month}`
  const blob = await pdf(createElement(MdReportDocument, { r, company: c.block, logo: c.logoUrl, f, day: dayWord(r.made) }) as never).toBlob()
  const url = URL.createObjectURL(blob), a = document.createElement('a')
  a.href = url; a.download = `${name}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000)
  logExport('pdf', name)
}

/** The same figures as one sheet, the tables under each other, numbers as numbers. */
async function excel(r: MdReport, company: string, logo: string | null): Promise<string> {
  const t = reportTables(r), { spans, ...j } = joinTables(t), rowNums = j.rows.map(() => [] as ReturnType<typeof numberColumns>)
  spans.forEach(([a, b], i) => { const k = numberColumns(j.cols.map((_, c) => t[i].headers[c] ?? ''), j.rows.slice(a, b), j.rowKinds.slice(a, b)); for (let n = a; n < b; n++) rowNums[n] = k })
  return downloadXlsx({ ...j, rowNums, title: 'MD report', ...sheetBrand(company, logo), noGroups: true, heading: [`MD report, ${r.month}`, `Made on ${dayWord(r.made)}. Outstanding, funds and alerts are as on that day.`] }, `MD report ${r.month}`)
}

export function MonthEndTab() {
  const company = useAuthStore((s) => s.activeCompanyId) ?? '', brand = useCompanyBrand()
  const [list, setList] = useState<List | null | undefined>(undefined), [pick, setPick] = useState<string | null>(null), [got, setGot] = useState<Record<string, MdReport | null>>({}), [busy, setBusy] = useState<{ ym: string; word: string } | null>(null)
  const readList = useCallback(async () => { const { data, error } = await supabase.rpc('md_report_list'); setList(error ? null : (data as List)) }, [])
  useEffect(() => { void readList() }, [readList, company])
  const months = useMemo(() => (list ? monthsToShow(list.today, list.first, list.rows.map((r) => r.month.slice(0, 7))) : []), [list])
  const at = pick ?? months[0] ?? null, keptOf = (ym: string) => list?.rows.find((r) => r.month.startsWith(ym)), ready = !!at && !!keptOf(at)
  const read = useCallback(async (ym: string): Promise<MdReport | null> => {
    let r: MdReport | null = null
    try { const { data, error } = await supabase.rpc('md_report_read', { p_month: `${ym}-01` }); if (!error && data) r = mdReport(data as Kept, fundsIn(data as Kept)) } catch { /* said on the page */ }
    setGot((g) => ({ ...g, [ym]: r }))
    return r
  }, [])
  useEffect(() => { if (at && ready && got[at] === undefined) void read(at) }, [at, ready, got, read])
  const get = async (ym: string, kind: 'pdf' | 'xlsx' = 'pdf') => {
    setPick(ym); setBusy({ ym, word: 'Making it' })
    try { const r = got[ym] ?? (await read(ym)); if (!r) toastError('The report could not be read just now. Try again.'); else if (kind === 'pdf') await download(r); else { const why = await excel(r, brand.name, brand.logoUrl); if (why) toastError(why) } } catch { toastError('The file could not be made. Try again.') }
    setBusy(null)
  }
  const make = async (ym: string) => {
    setPick(ym); let bad = ''
    for (const [i, p] of PARTS.entries()) {
      setBusy({ ym, word: `${i + 1} of ${PARTS.length}` })
      const { data, error } = await supabase.rpc('md_report_make', { p_month: `${ym}-01`, p_part: p })
      if (error) { bad = error.message; break }
      if (data) break
      if (i === PARTS.length - 1) bad = 'The report could not be finished. Try again.'
    }
    if (bad) toastError(bad); else await readList()
    setBusy(null)
  }
  if (list === null) return <p className="ops-err" role="alert">The reports could not be read just now. Reload to try again.</p>
  const wait = <div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div>
  if (!list) return <Card>{wait}</Card>
  return <div className="me-two" data-testid="month-end">
    {/* the Excel and PDF in the title row give the whole report of the month shown, not what is on the screen */}
    {at && ready && <span className="hidden"><button type="button" data-own-excel disabled={!!busy} onClick={() => void get(at, 'xlsx')}>Excel</button><button type="button" data-own-pdf disabled={!!busy} onClick={() => void get(at)}>PDF</button></span>}
    <Card title="Reports">
      {!months.length ? <p className="cf-foot">The first report is made on the 1st of next month.</p> : <ul className="me-list">{months.map((ym, i) => { const k = keptOf(ym), mine = busy?.ym === ym
        return <li key={ym} className={ym === at ? 'on' : undefined}>
          <button type="button" className="me-pick" aria-pressed={ym === at} onClick={() => setPick(ym)}>{monthName(ym)}</button>
          <Pill tone={k ? 'ok' : 'muted'}>{k ? 'Ready' : 'Not made'}</Pill>
          {k ? <button type="button" className={`ops-btn ${i === 0 ? 'ops-btn-primary' : ''}`} aria-label={`PDF: MD report ${monthName(ym)}`} disabled={!!busy} onClick={() => void get(ym)}><FileText size={15} aria-hidden="true" /> {mine ? busy.word : 'PDF'}</button>
            : <button type="button" className="ops-btn" aria-label={`Make: MD report ${monthName(ym)}`} disabled={!!busy} onClick={() => void make(ym)}>{mine ? busy.word : 'Make it'}</button>}
        </li> })}</ul>}
      <p className="cf-foot">Made on the 1st of each month and kept as it was that day. Nothing is mailed by itself.</p>
    </Card>
    {at && <section className="me-back" aria-label={`MD report ${monthName(at)}`}><div className="me-sheet" data-testid="month-end-sheet">
      {!ready ? <div className="me-none"><b>{monthName(at)} is not made yet</b><p>It is from before the ERP made these reports by itself. Press Make it to make it now and keep it. The figures of the month are as of that month; Outstanding, funds and alerts are as on the day it is made.</p></div>
        : got[at] === null ? <p className="ops-err" role="alert">This report could not be read just now. Reload to try again.</p> : !got[at] ? wait : <Cover r={got[at]} logo={brand.logoUrl} name={brand.name} />}
    </div></section>}
  </div>
}
function Cover({ r, logo, name }: { r: MdReport; logo: string | null; name: string }) {
  return <>
    <div className="me-head">{logo ? <i><img src={logo} alt={name} /></i> : <b>{name}</b>}<span>MD report · {r.month}</span></div>
    <h2>{r.month} in one page</h2><p className="me-mut">{name}</p>
    <dl className="me-figs">{r.cover.map((c) => <div key={c.label}><dt>{c.label}</dt><dd>{c.value}</dd><dd className="me-sub">{c.sub}</dd></div>)}</dl>
    <h3>Inside</h3><ol>{r.sections.map((s) => <li key={s.inside}>{s.inside}</li>)}</ol>
    <p className="me-mut me-made">Made on {dayWord(r.made)}{r.by ? ` by ${r.by}` : ''}. Outstanding, funds and alerts are as on that day.</p>
  </>
}
