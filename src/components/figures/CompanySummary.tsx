import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { approvalList, canPreApprove } from '../../lib/invoiceApprovals'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { deltasOf, openOf, perTeu, rs, rsShort, us, type Delta, type Figures, type FigurePick } from '../../lib/companyFigures'
import { profitTone } from '../../lib/profitTone'
import { isFx } from '../finance/section/fxFinance'
import { plural } from '../ops/format'
import { ProfitCards } from '../profit/ProfitCards'
import { AdminOnlyTag, useIsAdminView } from '../ui/AdminOnlyTag'
import { AlertsStrip } from './AlertsStrip'
import { FileButtons } from './FigTable'
import { FigCard, SpanPicker, spanLine } from './FigCard'
import { useCompanyFigures, useSpan } from './useFigures'

/**
 * The company summary with a period (January changes 5, 6, 16 and 25): on the Home of an Admin and in the MD view, RKS and Kinetic; on Finance only its
 * profit cards. Every figure stands against an earlier one and opens its details. Admins only, in the database too (SQL 4083). Fedrex keeps its own cards.
 */
export function CompanySummary({ only }: { only?: 'profit' }) {
  const admin = useIsAdminView()
  if (isFx()) return <ProfitCards />
  return admin && (isRksCompany() || isKineticCompany()) ? <Summary only={only} /> : null
}

const readAsks = async () => { const r = await approvalList(); return r.error ? null : r.rows.filter((x) => x.for_me || canPreApprove(x)).length }
function usePending(off: boolean): number | null | undefined {
  const [n, setN] = useState<number | null | undefined>(undefined)
  const read = useCallback(() => { void readAsks().then(setN, () => setN(null)) }, [])
  useEffect(() => { if (!off) read() }, [off, read])
  return n
}
export const typesOf = (f: Figures) => { const i = f.booked.filter((b) => b.type === 'Import').length, e = f.booked.filter((b) => b.type === 'Export').length, o = f.booked.length - i - e; return [i && `${i} import`, e && `${e} export`, o && `${o} other`].filter(Boolean).join(' · ') }
export const taxWords = (f: Figures) => (f.noTax.length ? 'Tax rate is not set' : f.rates.length === 1 ? `Net profit less income tax at ${f.rates[0]}%` : 'Net profit less income tax')

function Summary({ only }: { only?: 'profit' }) {
  const { span, set, query } = useSpan(), { d, at, first } = useCompanyFigures(span), pending = usePending(!!only)
  const f = d ? at(span) : null, open = d ? openOf(d) : null, wait = !f
  const go = (view: string) => `/profit${query({ view })}`
  const vs = (of: FigurePick['of'], as: FigurePick['as']): Delta[] => (d ? deltasOf(span, { of, as }, at, first) : [])
  const cards = f && open && d ? {
    invoiced: { label: 'Invoiced', value: rsShort(f.invoiced), deltas: vs((x) => x.invoiced, 'percent'), sub: invoiceWords(f) }, receipts: { label: 'Receipts', value: rsShort(f.received), deltas: vs((x) => x.received, 'percent'), sub: `${plural(f.receipts.length, 'receipt')} · ${rsShort(d.outstanding.inr)} outstanding` },
    bookings: { label: 'Bookings', value: f.booked.length, deltas: vs((x) => x.booked.length, 'bookings'), sub: bookedWords(f) }, teus: { label: 'TEUs', value: f.teuBooked, deltas: vs((x) => x.teuBooked, 'TEUs'), sub: typesOf(f) || undefined },
    gross: { label: 'Gross profit', value: f.gross === null ? null : rsShort(f.gross), deltas: vs((x) => x.gross, 'rupees'), sub: `Ocean freight + local + ancillary · ${f.teu} TEUs · closed bookings only`, n: f.gross },
    net: { label: 'Net profit', value: f.net === null ? null : rsShort(f.net), deltas: vs((x) => x.net, 'rupees'), sub: f.spent === null ? 'No office expense or salary is entered' : 'Gross profit less indirect expenses', n: f.net },
    pat: { label: 'Profit after tax', value: f.after === null ? null : rsShort(f.after), deltas: vs((x) => x.after, 'rupees'), sub: taxWords(f), n: f.after },
  } : null
  const spec = () => ({ title: 'Company summary', heading: ['Company summary'], subtitle: [spanLine(span)], noGroups: true, cols: ['Figure', 'Value', 'Against the period before', 'Against last year', 'Note'].map((label) => ({ label, group: '' })), rows: cards && f && open && d ? [
    ...Object.values(cards).map((c) => [c.label, c.value === null ? 'Not known yet' : String(c.value), ...[0, 1].map((i) => word(c.deltas[i])), c.sub ?? '']),
    ['Freight profit, closed bookings', us(f.usd), '', '', `${f.teu} TEUs`], ['Local profit, closed bookings', rs(f.local), '', '', `${f.localN} of ${f.counted.length} bookings with every local invoice in`], ['Ancillary profit', rs(f.anc), '', '', ''],
    ['Unrealised freight profit, open bookings', us(open.usd), '', '', `${open.rows.length} bookings, ${open.teu} TEUs. Not counted in profit`]] : [] })
  const head = <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
    <div><h2 className="flex items-center gap-2 text-[17px] font-semibold text-text">{only ? 'Profit' : 'Company summary'} <AdminOnlyTag /></h2><p className="text-[12.5px] text-text-muted" data-testid="summary-span">{spanLine(span)}</p></div>
    <div className="flex min-w-0 flex-wrap items-start gap-2"><SpanPicker span={span} onPick={set} />{f && <FileButtons spec={spec} file={`Company summary, ${span.name}`} />}</div>
  </div>
  if (d === null) return <section aria-label="Company summary" className="space-y-3">{head}<p className="ops-err" role="alert">The figures could not be read just now. Reload to try again.</p></section>
  const freightPer = f && perTeu(f.usd, f.teu), localPer = f && perTeu(f.local, f.localTeu)
  return <section aria-label="Company summary" className="space-y-4" data-testid="company-summary">
    {head}
    {!only && <>
      <AlertsStrip d={d} />
      <div className="cf-row cf-6" data-testid="summary-row">
        <FigCard loading={wait} label="Closed bookings" value={f?.closed.length} deltas={vs((x) => x.closed.length, 'bookings')} sub={f ? `${f.counted.length} with rates` : ''} to={go('closed')} open="Open" testId="sum-closed" />
        <FigCard loading={wait} label="Freight profit" value={f && f.n ? us(f.usd) : null} blank="None yet" tone={f?.n ? profitTone(f.usd) : ''} deltas={vs((x) => (x.n ? x.usd : null), 'usd')} sub={f ? `${f.teu} TEUs` : ''} to={go('freight')} open="Open" testId="sum-freight" />
        <FigCard loading={wait} label="Profit per TEU" value={freightPer === null || freightPer === undefined ? null : us(freightPer)} blank="None yet" tone={freightPer ? profitTone(freightPer) : ''} deltas={vs((x) => perTeu(x.usd, x.teu), 'usd')} sub={localPer === null || localPer === undefined ? 'freight · local not known yet' : `freight · local ${rs(localPer)}`} to={go('perteu')} open="Open" testId="sum-perteu" />
        <FigCard loading={wait} label="Outstanding" value={d ? rsShort(d.outstanding.inr) : null} sub={d ? plural(d.outstanding.n, 'invoice') : ''} to="/money?view=owed" open="Open" testId="sum-outstanding" />
        <FigCard loading={pending === undefined} label="Pending approval" value={pending ?? null} blank="Not read" sub={pending === 1 ? 'invoice' : 'invoices'} to="/invoice-approvals" open="Open" testId="sum-pending" />
        <FigCard loading={wait} label="Closed, rates missing" value={f?.noRates.length} tone={f?.noRates.length ? 'cf-miss' : ''} sub="profit not counted" to={go('norates')} open="Open" testId="sum-norates" />
      </div>
      <div className="cf-row cf-4" data-testid="summary-cards">{(['invoiced', 'receipts', 'bookings', 'teus'] as const).map((k) => { const c = cards?.[k]; return <FigCard key={k} loading={wait} label={{ invoiced: 'Invoiced', receipts: 'Receipts', bookings: 'Bookings', teus: 'TEUs' }[k]} value={c?.value} deltas={c?.deltas} sub={c?.sub} to={go(k)} testId={`card-${k}`} /> })}</div>
    </>}
    <div className="cf-row cf-3" data-testid="profit-cards">{(['gross', 'net', 'pat'] as const).map((k) => { const c = cards?.[k]; return <FigCard key={k} loading={wait} label={{ gross: 'Gross profit', net: 'Net profit', pat: 'Profit after tax' }[k]} value={c ? c.value : undefined} tone={c?.n !== null && c?.n !== undefined ? profitTone(c.n) : ''} deltas={c && c.value !== null ? c.deltas : undefined} sub={c?.sub} to={go(k)} testId={`profit-${k}`} /> })}</div>
    {open && <Unrealised to={go('open')} usd={open.usd} n={open.rows.length} teu={open.teu} />}
    {!!f?.noRates.length && <p className="text-[13px] text-text-muted">{plural(f.noRates.length, 'closed booking')} {f.noRates.length === 1 ? 'has' : 'have'} no rates yet, so {f.noRates.length === 1 ? 'its' : 'their'} profit is not counted. <Link className="oex-link" to="/rates?view=missing">Fill rates ›</Link></p>}
  </section>
}
const word = (x?: Delta) => (!x || x.text === null ? '' : `${x.lead ? `${x.lead}: ` : ''}${x.up === null ? `same as ${x.word}` : `${x.up ? 'up' : 'down'} ${x.text} on ${x.word}`}`)
const invoiceWords = (f: Figures) => { const c = f.invoices.filter((i) => i.kind === 'Credit Note').length, n = f.invoices.length - c; return `${plural(n, 'tax invoice')}${c ? ` less ${plural(c, 'credit note')}` : ''}, with GST` }
const bookedWords = (f: Figures) => { const c = f.booked.filter((b) => b.closed).length; return `${c} closed · ${f.booked.length - c} open` }

/** Change 16: profit waiting in open bookings, kept apart from every other figure. */
export const Unrealised = ({ to, usd, n, teu }: { to: string; usd: number; n: number; teu: number }) => <Link to={to} className="cf-apart" data-testid="unrealised">
  <span><span className="cf-cap">Unrealised profit, open bookings</span><span className="cf-big block">{us(usd)}</span><span className="cf-sub block">Freight profit in {plural(n, 'open booking')}, {teu} TEUs. Not counted in profit until each booking is closed.</span></span><span className="cf-open">Open details ›</span></Link>
