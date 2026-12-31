import { useShowAll } from '../../../lib/exportAll'
import { fmtDate } from '../../../lib/dates'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { MetricCard } from '../../ui/MetricCard'
import { RowOpen } from '../../ui/RowOpen'
import { ArrowDown, ArrowUp, FileSpreadsheet, FileText, FileDown, Hourglass, Plug, Building2, AlertTriangle, ExternalLink } from 'lucide-react'
import { useAuthStore } from '../../../store/useAuthStore'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { exportTable, type ExportKind, type ExportTable } from '../../reports/ops/exportReport'
import { sortBy } from '../../reports/ops/opsReportData'
import { VIZ } from '../../reports/ops/Charts'
import { amountIn } from '../shared'
import { useFinStem, useFinanceAccess } from './financeAccess'
import { COMPANY_LABEL, type Feed, type Money, type ShowIn, type Split } from './financeApi'
import { profitTone } from '../../../lib/profitTone'
import { CountUp } from '../../ui/motionKit'
import { featureOn, useFeature } from '../../../lib/features'
import { NV_PROFIT_RULE } from '../../../lib/profitWords'
import { useCompanyKind } from '../../../lib/company'
import { isFx } from './fxFinance'
import { ExportBar } from '../../cfs/ui'

/* ── Loading a feed ──────────────────────────────────────────────────────────── */

/** Runs a feed and keeps its answer; undefined while it is being read. */
export function useFeed<T>(run: () => Promise<Feed<T>>, deps: unknown[]): Feed<T> | undefined {
  const [feed, setFeed] = useState<Feed<T> | undefined>(undefined)
  useEffect(() => {
    let live = true
    setFeed(undefined)
    run().then((f) => { if (live) setFeed(f) }, (e) => { if (live) setFeed({ state: 'error', message: e instanceof Error ? e.message : 'The figures could not be read.' }) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return feed
}

/** F57: how RKS works out profit, in the words of the Company report; the other companies keep their own note. */
export const RKS_PROFIT_RULE = 'Collect: all sales invoices less all line invoices. Prepaid: ocean freight sell less buy, plus locals. Without GST, proformas included. A booking with something missing shows "Not complete" and is not counted.'

/** Which profit rule the open company goes by, its note, and its word for cost. */
export function useProfitRule(): { rule: boolean; note: string; cost: string; nv: boolean } {
  const rule = useFeature('freight_profit'), kin = useCompanyKind() === 'kinetic', nv = useFeature('finance_nvocc') && kin
  return { rule, nv, note: nv ? `Freight, ${RKS_PROFIT_RULE.charAt(0).toLowerCase()}${RKS_PROFIT_RULE.slice(1)} ${NV_PROFIT_RULE}` : RKS_PROFIT_RULE, cost: nv ? 'Costs' : 'Line invoices' }
}

/** F163: how late an amount is, from not due to over 90 days: blue, then warmer with age. Kinetic too by the switch money_screens. */
const AGE_RKS = ['var(--viz-1)', 'color-mix(in srgb, var(--viz-4) 45%, var(--surface))', 'var(--viz-4)', 'var(--viz-2)', 'var(--viz-8)']
const AGE_OTHER = ['var(--viz-3)', 'var(--viz-1)', 'var(--viz-5)', 'var(--viz-6)', 'var(--viz-8)']
export const ageColors = (kind: string): string[] => (kind === 'rks' || featureOn('money_screens') ? AGE_RKS : AGE_OTHER)

/** What a feed shows when it has no data: the engine or Zoho is not there yet, another company, or an error. */
export function FeedNote({ feed, compact = false }: { feed: Feed<unknown> | undefined; compact?: boolean }) {
  if (feed?.state === 'ready') return null
  const box = compact ? 'flex items-start gap-2 px-1 py-1 text-[12px]' : 'flex items-start gap-3 rounded-card border border-dashed border-border bg-surface-head px-4 py-5 text-[13px]'
  if (!feed) return <p className={`${box} text-text-muted`}>Reading…</p>
  if (feed.state === 'waiting' && feed.on === 'engine') {
    return (
      <div className={box} data-testid="waiting-engine">
        <Hourglass size={compact ? 14 : 18} className="mt-0.5 shrink-0" style={{ color: VIZ[3] }} />
        <div><b className="text-text">Waiting for the profit engine</b>{!compact && <p className="mt-0.5 text-text-muted">{feed.what} comes from the one profit engine in the database. Its SQL is written but not applied on the server yet; this screen shows the figures as soon as it is.</p>}</div>
      </div>
    )
  }
  if (feed.state === 'waiting') {
    return (
      <div className={box} data-testid="waiting-zoho">
        <Plug size={compact ? 14 : 18} className="mt-0.5 shrink-0" style={{ color: VIZ[6] }} />
        <div><b className="text-text">Needs Zoho</b>{!compact && <p className="mt-0.5 text-text-muted">{feed.what} is read from Zoho Books, which is not linked to this page yet.</p>}</div>
      </div>
    )
  }
  if (feed.state === 'other-company') {
    return (
      <div className={box}>
        <Building2 size={compact ? 14 : 18} className="mt-0.5 shrink-0 text-text-muted" />
        <div><b className="text-text">{COMPANY_LABEL[feed.company]}</b>{!compact && <p className="mt-0.5 text-text-muted">{feed.company === 'all' ? 'Figures for all companies together come from the profit engine.' : 'This list reads only the company that is open. Switch company to see it, or wait for the profit engine, which reads every company.'}</p>}</div>
      </div>
    )
  }
  return (
    <div className={box}>
      <AlertTriangle size={compact ? 14 : 18} className="mt-0.5 shrink-0 text-danger" />
      <div><b className="text-text">Could not read this</b>{!compact && <p className="mt-0.5 text-text-muted">{feed.message}</p>}</div>
    </div>
  )
}

/**
 * ZF3: for figures Zoho Books does not give through its API (GST summary, GSTR-1 and GSTR-3B filing data, TDS): say so plainly and
 * open Zoho Books where the person can read it, instead of a "Needs Zoho" that looks like a missing link.
 */
export function OpenInZoho({ what, where }: { what: string; where: string }) {
  return (
    <div className="flex items-start gap-3 rounded-card border border-dashed border-border bg-surface-head px-4 py-4 text-[13px]" data-testid="open-in-zoho">
      <Plug size={18} className="mt-0.5 shrink-0" style={{ color: VIZ[6] }} />
      <div>
        <b className="text-text">{what}</b>
        <p className="mt-0.5 text-text-muted">Zoho Books does not give this through its connection, so it is read in Zoho itself: {where}.</p>
        <a className="mt-1.5 inline-flex items-center gap-1 text-link hover:underline" href="https://books.zoho.in" target="_blank" rel="noreferrer">Open Zoho Books<ExternalLink size={12} /></a>
      </div>
    </div>
  )
}

/** Draws the data of a ready feed, or the note for any other state. */
export function FeedView<T>({ feed, children }: { feed: Feed<T> | undefined; children: (data: T) => ReactNode }) {
  if (feed?.state === 'ready') return <>{children(feed.data)}</>
  return <FeedNote feed={feed as Feed<unknown> | undefined} />
}

/* ── Money ───────────────────────────────────────────────────────────────────── */

export const fmtInr = (v: number) => (Math.round(v) < 0 ? '-' : '') + '₹' + Math.abs(Math.round(v)).toLocaleString('en-IN')
export const fmtUsd = (v: number) => '$' + Math.round(v).toLocaleString('en-US')

/** An engine amount: the INR (or USD) total, with the USD part beside it and a flag for lines with no rate. */
export function MoneyText({ m, showIn, profit, count }: { m: Money | null | undefined; showIn: ShowIn; profit?: boolean; /** RKS animation 49: the figure counts up from 0 (header tiles only) */ count?: boolean }) {
  if (!m) return <span className="text-text-muted">—</span>
  // F57 (RKS): a profit with something missing is never shown as a number
  if (profit && m.open && !m.on) return <span className="whitespace-nowrap text-[12.5px] font-normal text-text-muted" title={m.missing ? `Missing: ${m.missing}` : undefined}>Not complete{!m.missing && m.open > 1 ? ` (${m.open})` : ''}</span>
  if (profit && m.on === 0 && !m.inr) return <span className="text-text-muted">—</span>
  return (
    <span className="whitespace-nowrap">
      {/* A profit, GP or margin amount: green above 0, red at 0 or below (lib/profitTone). Any other amount: red only below 0. */}
      <span className={profit ? profitTone(showIn === 'USD' ? m.usd : m.inr) : m.inr < 0 ? 'text-danger' : ''}>{count ? <CountUp value={showIn === 'USD' ? fmtUsd(m.usd) : fmtInr(m.inr)} /> : showIn === 'USD' ? fmtUsd(m.usd) : fmtInr(m.inr)}</span>
      {showIn === 'INR' && m.usdPart !== 0 && <span className="ml-1 text-[11px] text-text-muted">incl. {fmtUsd(m.usdPart)}</span>}
      {m.noRate > 0 && <span className="ml-1 rounded bg-surface-head px-1 text-[10px] text-danger" title="Lines left out because that day has no exchange rate">{m.noRate} no rate</span>}
      {profit && !!m.open && <span className="ml-1.5 text-[11px] font-normal text-text-muted" title="Bookings where a line invoice, a sales invoice or the freight terms are missing">{m.open} not complete</span>}
    </span>
  )
}
export const moneyRaw = (m: Money | null | undefined, showIn: ShowIn): number => (m ? Math.round(showIn === 'USD' ? m.usd : m.inr) : 0)

/** A plain amount kept per currency: "₹12,000 + $3,400". Never added across currencies. */
export function SplitText({ split, profit, count }: { split: Split; profit?: boolean; /** RKS animation 49: each amount counts up from 0 (header tiles only) */ count?: boolean }) {
  const parts = Object.entries(split).filter(([, v]) => v !== 0).sort(([a], [b]) => (a === 'INR' ? -1 : b === 'INR' ? 1 : a.localeCompare(b)))
  if (!parts.length) return <span>None</span>
  return <span className="whitespace-nowrap">{parts.map(([c, v], i) => <span key={c}>{i > 0 && <span className="mx-1 text-text-muted">+</span>}<span className={profit ? profitTone(v) : undefined}>{count ? <CountUp value={amountIn(c, v, 0)} /> : amountIn(c, v, 0)}</span></span>)}</span>
}
export const splitLabel = (split: Split): string => Object.entries(split).filter(([, v]) => v !== 0).map(([c, v]) => amountIn(c, v, 0)).join(' + ') || 'None'

/* ── Headline tile with "against last month" ─────────────────────────────────── */

function isMoney(v: unknown): v is Money { return !!v && typeof v === 'object' && 'inr' in (v as object) && 'usdPart' in (v as object) }

export function FigureTile({ label, hint, feed, showIn, color, onOpen, profit }: {
  label: string; hint: string; profit?: boolean; feed: Feed<{ now: Money | Split | number; before: Money | Split | number | null }> | undefined; showIn: ShowIn; color: string; onOpen?: () => void
}) {
  const body = (() => {
    if (feed?.state !== 'ready') return <div className="mt-1"><FeedNote feed={feed as Exclude<Feed<unknown>, { state: 'ready' }> | undefined} compact /></div>
    const { now, before } = feed.data
    let main: ReactNode, change: ReactNode = null
    if (isMoney(now)) {
      main = <MoneyText m={now} showIn={showIn} profit={profit} count />
      if (isMoney(before) && (moneyRaw(now, showIn) || moneyRaw(before, showIn))) {
        const a = moneyRaw(now, showIn), b = moneyRaw(before, showIn)
        change = <Delta now={a} before={b} text={showIn === 'USD' ? fmtUsd(Math.abs(a - b)) : fmtInr(Math.abs(a - b))} />
      }
    } else if (typeof now === 'number') {
      main = <CountUp value={now.toLocaleString('en-IN')} />
      if (typeof before === 'number' && (now || before)) change = <Delta now={now} before={before} text={Math.abs(now - before).toLocaleString('en-IN')} />
    } else {
      main = <SplitText split={now} profit={profit} count />
      if (before && typeof before === 'object' && !isMoney(before)) {
        const cs = [...new Set([...Object.keys(now), ...Object.keys(before)])].filter((c) => (now[c] ?? 0) || ((before as Split)[c] ?? 0))
        if (cs.length) change = <span className="flex flex-wrap gap-x-2">{cs.map((c) => { const a = now[c] ?? 0, b = (before as Split)[c] ?? 0; return <Delta key={c} now={a} before={b} text={amountIn(c, Math.abs(a - b), 0)} /> })}</span>
      }
    }
    return (
      <>
        <div className="mt-2.5 text-[24px] font-semibold leading-8 tracking-tight tabular-nums text-text">{main}</div>
        {/* final decisions: no "against last month" line when there is no figure to compare (no data yet) */}
        {change && <div className="mt-1 text-[12px] text-text-2">{change}<span className="text-text-muted"> against last month</span></div>}
      </>
    )
  })()
  // card review (20 Dec): the one card style; the whole card opens its page once the figure has arrived
  return <MetricCard label={label} color={color} title={hint} onOpen={onOpen && feed?.state === 'ready' ? onOpen : undefined}>{body}</MetricCard>
}

function Delta({ now, before, text }: { now: number; before: number; text: string }) {
  if (now === before) return <span className="text-text-muted">No change</span>
  const up = now > before
  return <span className="inline-flex items-center gap-0.5" style={{ color: up ? VIZ[2] : VIZ[7] }}>{up ? <ArrowUp size={11} /> : <ArrowDown size={11} />}{text}</span>
}

/* ── Table with Excel and PDF ────────────────────────────────────────────────── */

export interface FinCol<R> {
  key: string
  label: string
  num?: boolean
  /** The value used to sort and to export. */
  value: (r: R) => string | number
  /** How the cell shows on screen (defaults to the value). */
  render?: (r: R) => ReactNode
  /** The cell holds a link or button of its own, so the row is opened from the next cell. */
  own?: boolean
}

const th = 'px-2.5 py-2.5 text-[11px] font-semibold uppercase tracking-wide text-text-muted select-none'

/** Fedrex: its own Excel and PDF, as on every other Fedrex list. */
function FxExport({ build }: { build: () => ExportTable }) {
  const t = build(), rows = t.total ? [...t.rows, t.total] : t.rows
  return <span className="inline-flex flex-wrap items-center gap-1.5"><ExportBar name={`fedrex-${t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`} title={t.title} headers={t.headers} rows={rows} /></span>
}

/** Excel, PDF and CSV for one Finance table: Admin, or staff with the Use box of the page or report the table sits on. */
export function FinanceExport({ build }: { build: () => ExportTable }) {
  const stem = useFinStem()
  const admin = useFinanceAccess().use(stem)
  const company = useAuthStore((st) => st.companies.find((c) => c.id === st.activeCompanyId)?.name ?? '')
  const { logoUrl } = useCompanyBrand()
  const [busy, setBusy] = useState<ExportKind | null>(null)
  const [msg, setMsg] = useState('')
  if (!admin) return null
  if (isFx()) return <FxExport build={build} />
  const run = async (kind: ExportKind) => {
    setBusy(kind); setMsg('')
    try { const why = await exportTable(kind, build(), { company, logoUrl }); if (why) setMsg(why) } catch (e) { setMsg(e instanceof Error ? e.message : 'The download did not work.') } finally { setBusy(null) }
  }
  const btn = 'inline-flex items-center gap-1 rounded-btn border border-border bg-surface px-2 py-1 text-[12px] text-text hover:bg-surface-head disabled:opacity-50'
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('xlsx')}><FileSpreadsheet size={13} />{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</button>
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('pdf')}><FileText size={13} />{busy === 'pdf' ? 'Preparing…' : 'PDF'}</button>
      <button type="button" className={btn} disabled={!!busy} onClick={() => void run('csv')}><FileDown size={13} />CSV</button>
      {msg && <span className="text-[11px] text-danger">{msg}</span>}
    </span>
  )
}

/** A bare day (2026-12-28) as every other screen writes it, 28/12/2026, on the page and in the download. The sorting keeps the bare day. */
const plainDay = <T extends string | number>(v: T): T | string => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? fmtDate(v) : v)

/** A sortable table with a totals line, Excel/PDF/CSV, and a click on a line to open what sits behind it. */
export function FinTable<R>({ title, subtitle, cols, rows, total, empty = 'Nothing for this choice.', onRow, href, toolbar, initialSort }: {
  title: string
  subtitle?: string[]
  cols: FinCol<R>[]
  rows: R[]
  /** The totals line (shown and downloaded). */
  total?: Record<string, string | number>
  empty?: string
  onRow?: (r: R) => void
  /** The page the row opens, so that its first cell is a real link. Nothing back: this row opens nothing. */
  href?: (r: R) => string | undefined
  toolbar?: ReactNode
  initialSort?: { col: string; desc: boolean }
}) {
  const [sort, setSort] = useState(initialSort ?? { col: cols.find((c) => c.num)?.key ?? cols[0].key, desc: true })
  const [all, setAll] = useShowAll()
  const sorted = useMemo(() => {
    const c = cols.find((x) => x.key === sort.col)
    return c ? sortBy(rows, (r) => c.value(r), sort.desc) : rows
  }, [rows, cols, sort])
  const shown = all ? sorted : sorted.slice(0, 300)
  const door = onRow ? cols.findIndex((c) => !c.own) : -1
  const click = (c: FinCol<R>) => setSort((x) => (x.col === c.key ? { col: c.key, desc: !x.desc } : { col: c.key, desc: !!c.num }))
  const build = (): ExportTable => ({
    title, subtitle,
    headers: cols.map((c) => c.label),
    rows: sorted.map((r) => cols.map((c) => plainDay(c.value(r)))),
    total: total ? cols.map((c) => total[c.key] ?? '') : undefined,
  })
  return (
    <div className="rounded-card border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="text-[13px] font-semibold text-text">{title}</span>
        <span className="text-[12px] text-text-muted">{rows.length.toLocaleString('en-IN')} {rows.length === 1 ? 'line' : 'lines'}</span>
        {toolbar}
        <span className="ml-auto"><FinanceExport build={build} /></span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="bg-surface-head">
              {cols.map((c) => (
                <th key={c.key} className={`${th} ${c.num ? 'text-right' : 'text-left'}`} aria-sort={sort.col === c.key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                  <button type="button" onClick={() => click(c)} className={`inline-flex items-center gap-1 uppercase hover:text-text ${sort.col === c.key ? 'text-text' : ''}`}>
                    {c.label}{sort.col === c.key && (sort.desc ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} onClick={onRow ? () => onRow(r) : undefined} className={`h-10 border-t border-border ${onRow ? 'cursor-pointer hover:bg-surface-head' : ''}`}>
                {cols.map((c, ci) => (
                  <td key={c.key} className={`px-2.5 ${c.num ? 'text-right font-mono text-text' : 'text-text-2'} ${ci === 0 ? 'text-text' : ''}`}>
                    {((v: ReactNode) => (ci !== door ? v : !href ? <RowOpen>{v}</RowOpen> : href(r) ? <RowOpen href={href(r)}>{v}</RowOpen> : v))(c.render ? c.render(r) : (() => { const v = c.value(r); return typeof v === 'number' ? v.toLocaleString('en-IN') : plainDay(v) || '—' })())}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={cols.length} className="px-4 py-10 text-center text-text-muted">{empty}</td></tr>}
          </tbody>
          {total && rows.length > 0 && (
            <tfoot>
              <tr className="h-10 border-t-2 border-border bg-surface-head font-semibold">
                {cols.map((c) => <td key={c.key} className={`px-2.5 ${c.num ? 'text-right font-mono' : ''} text-text`}>{typeof total[c.key] === 'number' ? (total[c.key] as number).toLocaleString('en-IN') : total[c.key] ?? ''}</td>)}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {sorted.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="w-full border-t border-border px-3 py-2 text-[12px] text-accent hover:bg-surface-head">Show all {sorted.length.toLocaleString('en-IN')} lines (the downloads always have them all)</button>
      )}
    </div>
  )
}

/** A short line under a heading that says which rule a figure follows. */
export function RuleNote({ children }: { children: ReactNode }) {
  return <p className="text-[11px] text-text-muted">{children}</p>
}
