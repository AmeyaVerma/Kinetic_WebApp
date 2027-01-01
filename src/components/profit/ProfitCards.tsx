import { useSeesProfit } from '../../lib/cfs/profitView'
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Download, FileText } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { downloadPdf, downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { profitTone } from '../../lib/profitTone'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { fp, isFx } from '../finance/section/fxFinance'
import { cardLine, cardOf, figuresOf, fyWord, PERIODS, periodOf, purchaseOf, rupees, sheetOf, stepsOf, ymShort, type PBooking, type Period, type ProfitData, type ProfitFigures, type ProfitKey } from '../../lib/profitCards'
import { fmtDay, plural, todayIso } from '../ops/format'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { MetricCard } from '../ui/MetricCard'
import { Modal } from '../ui/Modal'
import { toastError, toastOk } from '../ui/Toast'
import '../finance/section/office.css'
import './profit.css'

/**
 * The four profit cards (siddharth, 30 Dec 2026): on the Home of an Admin, in the MD view and on Finance, RKS and Kinetic. A card opens what it is made of:
 * sell and buy per booking, sales against purchase, every expense, and the calculation of the tax. Admins only, in the database too (SQL 4070).
 * The open card and the period stand in the address, so Back from a booking comes back to the same list.
 */
const KEYS: ProfitKey[] = ['ocean', 'gross', 'net', 'pat']
const DOT: Record<ProfitKey, string> = { ocean: 'var(--amt-sell, var(--accent))', gross: 'var(--accent)', net: 'var(--warning)', pat: 'var(--success)' }

export function ProfitCards() {
  const sees = useSeesProfit()
  return sees && (isRksCompany() || isKineticCompany() || isFx()) ? <Cards fx={isFx()} /> : null
}

function Cards({ fx }: { fx: boolean }) {
  const [sp, setSp] = useSearchParams(), company = useAuthStore((s) => s.activeCompanyId), today = todayIso()
  const period = PERIODS.find((p) => p.key === sp.get('pperiod'))?.key ?? 'fy', open = KEYS.find((k) => k === sp.get('profit')) ?? null
  const [got, setGot] = useState<{ at: string; d: ProfitData | null } | null>(null), [n, setN] = useState(0)
  const span = periodOf(period, today), at = `${company}|${span.from}|${span.to}`
  useEffect(() => {
    let live = true
    void Promise.resolve(fx ? supabase.rpc('cfs_profit_cards', { p_from: span.from, p_to: span.to }) : supabase.rpc('profit_cards', { p_from: span.from, p_to: span.to })).then(({ data, error }) => { if (live) setGot({ at, d: error ? null : (data as ProfitData) }) }, () => { if (live) setGot({ at, d: null }) })
    return () => { live = false }
  }, [at, n]) // eslint-disable-line react-hooks/exhaustive-deps
  const d = got?.at === at ? got.d : undefined, f = useMemo(() => (d ? figuresOf(d) : null), [d])
  const set = useCallback((k: Record<string, string | null>, replace = false) => setSp((p) => { const q = new URLSearchParams(p); for (const [a, v] of Object.entries(k)) { if (v === null) q.delete(a); else q.set(a, v) } return q }, { replace }), [setSp])
  const pick = (p: Period) => set({ pperiod: p === 'fy' ? null : p }, true)
  const label = period === 'fy' || period === 'lastfy' ? `April ${span.from.slice(0, 4)} to March ${span.to.slice(0, 4)}` : ymShort(span.from)

  return (
    <section aria-label="Profit" data-testid="profit-cards" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-text">Profit <AdminOnlyTag label={fx ? 'Only who may see profit' : undefined} /><span className="text-[12.5px] font-normal text-text-muted">{label}</span></h2>
        <Periods value={period} onPick={pick} />
      </div>
      {d === null ? <p className="ops-err" role="alert">The profit could not be read just now. Reload to try again.</p>
        : <div className="pfc-grid">
          {KEYS.map((k) => {
            const l = f && cardLine(k, f, fx)
            return <MetricCard key={k} testId={`profit-${k}`} label={cardOf(k, fx).name} title={`${cardOf(k, fx).rule}. Click for the details.`} color={DOT[k]} loading={!l} onOpen={() => set({ profit: k })}
              value={l ? (l.value === null ? <span className="pfc-blank">{l.blank}</span> : <span className={profitTone(l.value)}>{rupees(l.value)}</span>) : undefined}
              sub={l ? <><span className="block">{l.sub}</span><span className="block">{cardOf(k, fx).rule}</span></> : ''} />
          })}
        </div>}
      <Modal open={!!open} wide onClose={() => set({ profit: null }, true)} title={open ? cardOf(open, fx).name : ''} subtitle={open ? `${cardOf(open, fx).rule}. ${label}.` : undefined}>
        {open && <div data-testid={`profit-detail-${open}`} className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3"><Periods value={period} onPick={pick} />{d && f && <Files k={open} d={d} f={f} period={label} />}</div>
          {d === null ? <p className="ops-err" role="alert">The profit could not be read just now. Close this and try again.</p> : !d || !f ? <div aria-busy="true" className="space-y-3">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-9 rounded-chip" />)}</div>
            : <Detail k={open} d={d} f={f} go={(k) => set({ profit: k }, true)} again={() => setN((x) => x + 1)} />}
        </div>}
      </Modal>
    </section>
  )
}

const Periods = ({ value, onPick }: { value: Period; onPick: (p: Period) => void }) => <div role="group" aria-label="Period" className="oex-tabs">{PERIODS.map((p) => <button key={p.key} type="button" className="oex-tab" aria-pressed={p.key === value} onClick={() => onPick(p.key)}>{p.label}</button>)}</div>

function Files({ k, d, f, period }: { k: ProfitKey; d: ProfitData; f: ProfitFigures; period: string }) {
  const brand = useCompanyBrand(), [busy, setBusy] = useState('')
  const get = async (kind: 'excel' | 'pdf') => {
    setBusy(kind)
    try { const m = await (kind === 'excel' ? downloadXlsx : downloadPdf)({ ...sheetOf(k, d, f, period), ...sheetBrand(brand.name, brand.logoUrl) }, `${cardOf(k, d.fx).name}, ${period}`); if (m) toastError(m) } catch { toastError('The file could not be made. Try again.') }
    setBusy('')
  }
  return <div className="flex gap-2">
    <button type="button" className="ops-btn" disabled={!!busy} onClick={() => void get('excel')}><Download size={15} aria-hidden="true" /> {busy === 'excel' ? 'Making it' : 'Excel'}</button>
    <button type="button" className="ops-btn" disabled={!!busy} onClick={() => void get('pdf')}><FileText size={15} aria-hidden="true" /> {busy === 'pdf' ? 'Making it' : 'PDF'}</button>
  </div>
}

function Steps({ k, f, fx, open }: { k: ProfitKey; f: ProfitFigures; fx?: boolean; /** a line that has its own card */ open?: (k: ProfitKey) => void }) {
  const to: Record<string, ProfitKey> = { 'Gross profit': 'gross', 'Indirect expenses': 'net', 'Net profit': 'net' }
  return <table className="pfc-steps keep" data-testid="profit-steps"><caption className="sr-only">How it is worked out</caption><tbody>{stepsOf(k, f, fx).map((s) => {
    const card = open && to[s.label] !== k ? to[s.label] : undefined
    return <tr key={s.label} className={s.kind === 'total' ? 'pfc-total' : undefined}>
      <th scope="row"><span aria-hidden="true" className="pfc-sign">{s.kind === 'less' ? '−' : s.kind === 'total' ? '=' : ''}</span>{s.kind === 'less' && <span className="sr-only">Less </span>}{card ? <button type="button" className="oex-link" onClick={() => open!(card)}>{s.label}</button> : s.label}</th>
      <td className={s.kind === 'total' ? profitTone(s.value) : ''}>{s.value === null ? <span className="pfc-none">{s.note ?? 'Not known yet'}</span> : <>{rupees(s.value)}{s.note && <span className="pfc-none"> ({s.note})</span>}</>}</td></tr>
  })}</tbody></table>
}

const link = (b: PBooking) => (isFx() ? `/cfs/job-orders/${b.id}?tab=invoicing` : `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`)
const Who = ({ b }: { b: PBooking }) => <><Link className="oex-link" to={link(b)}>{b.ref}</Link><span className="oex-mut block text-[12px]">{[b.customer === '—' ? '' : b.customer, b.lane].filter(Boolean).join(' · ')}</span></>
const Num = ({ v, cls = '' }: { v: number | null; cls?: string }) => <td className={`r ${v === null ? 'oex-mut' : cls}`}>{v === null ? '–' : rupees(v)}</td>
const Heads = ({ l }: { l: string[] }) => <thead><tr>{l.map((h, i) => <th key={h} scope="col" className={i ? 'r' : undefined}>{h}</th>)}</tr></thead>
const Fold = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <details className="border-t border-border"><summary className="oex-sum">{title}</summary>{note && <p className="oex-mut pb-2 text-[12.5px]">{note}</p>}<div className="overflow-x-auto pb-2">{children}</div></details>

function Detail({ k, d, f, go, again }: { k: ProfitKey; d: ProfitData; f: ProfitFigures; go: (k: ProfitKey) => void; again: () => void }) {
  const fx = !!d.fx, BK = fx ? 'Job order' : 'Booking', bk = BK.toLowerCase()
  if (k === 'ocean') return <>
    <Steps k={k} f={f} fx={d.fx} />
    {f.ocean.rows.length ? <div className="overflow-x-auto"><table className="oex-table keep pfc-list"><Heads l={[BK, 'Containers', fx ? 'Billed' : 'Sell', fx ? 'CFS bills' : 'Buy', 'Profit']} />
      <tbody>{f.ocean.rows.map((b) => <tr key={b.id}><td><Who b={b} /></td><td className="r">{b.n}</td><Num v={b.sell} cls="amt-sell" /><Num v={b.buy} cls="amt-buy" /><Num v={b.sell! - b.buy!} cls={profitTone(b.sell! - b.buy!)} /></tr>)}</tbody>
      <tfoot><tr><td>Total</td><td className="r">{f.ocean.rows.reduce((a, b) => a + b.n, 0)}</td><Num v={f.ocean.sell} /><Num v={f.ocean.buy} /><Num v={f.ocean.profit} /></tr></tfoot></table></div>
      : <p className="oex-ask">{fx ? 'No job order in this period is finished: billed, and the bill of the CFS approved.' : 'No booking in this period has both its sell and its buy.'}</p>}
    {f.ocean.open.length > 0 && <Fold title={fx ? `${plural(f.ocean.open.length, 'job order')} not counted: not finished` : `${plural(f.ocean.open.length, 'booking')} not counted: sell or buy is missing`} note={fx ? 'Gross profit says what each one misses.' : 'Open a booking to enter it.'}><table className="oex-table keep pfc-list"><Heads l={[BK, 'Containers', fx ? 'Billed' : 'Sell', fx ? 'CFS bills' : 'Buy']} />
      <tbody>{f.ocean.open.map((b) => <tr key={b.id}><td><Who b={b} /></td><td className="r">{b.n}</td><Num v={b.sell} cls="amt-sell" /><Num v={b.buy} cls="amt-buy" /></tr>)}</tbody></table></Fold>}
    <p className="oex-mut text-[12.5px]">{fx ? 'Without GST. Approved credit notes are taken off. Other billing is taken off in the gross profit.' : 'Rates times containers, without local charges, rebate or incentive.'}{d.usd ? ` USD at ₹${d.usd}, the latest rate in the ERP.` : ''}</p>
  </>
  if (k === 'gross') return <>
    <Steps k={k} f={f} fx={d.fx} />
    {f.gross.rows.length + f.gross.loose.length > 0 ? <div className="overflow-x-auto"><table className="oex-table keep pfc-list"><Heads l={[BK, 'Sales', 'Purchase', 'Gross profit']} />
      <tbody>{f.gross.rows.map((b) => <tr key={b.id}><td><Who b={b} /></td><Num v={b.sales} cls="amt-sell" /><td className="r"><span className="amt-buy">{rupees(purchaseOf(b))}</span>{Math.round(b.freight) !== 0 && <span className="oex-mut block text-[12px]">{rupees(b.freight)} is {fx ? 'other billing' : 'ocean freight'}</span>}</td><Num v={b.gross} cls={profitTone(b.gross)} /></tr>)}
        {f.gross.loose.map((x) => <tr key={x.name + x.m}><td><b className="font-semibold">{x.name}</b><span className="oex-mut block text-[12px]">{ymShort(x.m)}, on no {bk}</span></td><Num v={x.sales} cls="amt-sell" /><Num v={x.bills} cls="amt-buy" /><Num v={x.gross} cls={profitTone(x.gross)} /></tr>)}</tbody>
      <tfoot><tr><td>Total</td><Num v={f.gross.sales} /><Num v={f.gross.purchase} /><Num v={f.gross.profit} /></tr></tfoot></table></div>
      : <p className="oex-ask">No {bk} in this period has every sales and purchase invoice in, so there is no gross profit yet.</p>}
    {f.gross.open.length > 0 && <Fold title={`${plural(f.gross.open.length, bk)} not counted: an invoice is missing`} note="Counting them now would show the sales without their cost."><table className="oex-table keep pfc-list pfc-miss"><Heads l={[BK, 'Sales', 'Purchase', 'Missing']} />
      <tbody>{f.gross.open.map((b) => <tr key={b.id}><td><Who b={b} /></td><Num v={b.sales} cls="amt-sell" /><Num v={purchaseOf(b)} cls="amt-buy" /><td className="pfc-words">{b.missing.join(', ')}</td></tr>)}</tbody></table></Fold>}
    {f.gross.looseOpen.length > 0 && <p className="oex-ask">{f.gross.looseOpen.map((x) => `${x.name}, ${ymShort(x.m)}`).join('; ')}: not counted, the exchange rate is missing.</p>}
    {f.gross.none.length > 0 && <Fold title={`${plural(f.gross.none.length, bk)} with no invoice yet`}><ul className="pfc-refs">{f.gross.none.map((b) => <li key={b.id}><Link className="oex-link" to={link(b)}>{b.ref}</Link></li>)}</ul></Fold>}
    <p className="oex-mut text-[12.5px]">{fx ? 'Without GST, both CFS together. A job order counts in the month of its first tax invoice, with everything billed and bought for it. Other billing is in the purchase.' : <>Without GST. Ocean freight, local charges and every other line are in it. A booking counts in the month of its first tax invoice, else of its arrival{d.bookings.some((b) => b.nv) ? '; NVOCC in the month of sailing' : ''}.</>}</p>
  </>
  if (k === 'net') return <>
    <Steps k={k} f={f} fx={d.fx} open={go} />
    {f.net.months.length ? <div className="overflow-x-auto"><table className="oex-table keep pfc-list"><Heads l={['Indirect expense', 'Amount']} />
      {f.net.months.map((m) => <tbody key={m.m}><tr className="pfc-band"><th scope="rowgroup">{ymShort(m.m)}</th><td className="r">{rupees(m.inr)}</td></tr>{m.rows.map((e, i) => <tr key={i}><td>{e.name}</td><td className="r">{rupees(e.inr)}</td></tr>)}</tbody>)}
      <tfoot><tr><td>Total</td><td className="r">{rupees(f.net.expenses)}</td></tr></tfoot></table></div>
      : <p className="oex-ask">{fx ? 'No office expense' : 'No office expense and no staff salary'} is entered for this period, so the net profit is not known. Without them it would only repeat the gross profit.</p>}
    {f.net.typed && f.net.gaps.length > 0 && <div className="oex-ask"><b className="font-semibold">The real net profit is lower than this.</b><ul className="mt-1 list-disc pl-5">{f.net.gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>}
    {d.zoho_loose.n > 0 && <p className="oex-ask">{plural(d.zoho_loose.n, 'bill')} in Zoho, {rupees(d.zoho_loose.inr)} without GST, {d.zoho_loose.n === 1 ? 'is' : 'are'} on no booking and {d.zoho_loose.n === 1 ? 'is' : 'are'} not in these figures. Office bills among them have to be entered under Office expenses, line bills linked to their booking.</p>}
    <p className="flex flex-wrap gap-2"><Link className="ops-btn no-underline" to={fp('/finance/office-expenses')}>Enter office expenses</Link></p>
    <p className="oex-mut text-[12.5px]">Office expenses before the GST that is claimed back, in the month they are for. {fx ? 'Type salaries there as one total for the month.' : 'Salaries as one total for the month.'}</p>
  </>
  return <>
    <Steps k={k} f={f} fx={d.fx} open={go} />
    <TaxRate key={`${d.fy}|${d.tax?.at}`} d={d} again={again} />
    {f.net.gaps.length > 0 && f.net.typed && <div className="oex-ask"><ul className="list-disc pl-5">{f.net.gaps.map((g) => <li key={g}>{g}</li>)}</ul></div>}
    {!f.net.typed && <p className="oex-ask">The net profit is not known yet, because no office expense {fx ? '' : 'or salary '}is entered for this period. The tax is worked out as soon as it is.</p>}
    <p className="oex-mut text-[12.5px]">An estimate for this period: the tax rate on the net profit, none on a loss. Depreciation, expenses the tax office does not allow and losses of earlier years are not in it, so the final tax comes from the accountant.</p>
  </>
}

function TaxRate({ d, again }: { d: ProfitData; again: () => void }) {
  const [v, setV] = useState(d.tax ? String(d.tax.rate) : ''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const n = Number(v.trim().replace(/%$/, ''))
    if (!v.trim() || !Number.isFinite(n) || n < 0 || n > 60) return setErr('Type a percentage between 0 and 60.')
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('profit_tax_rate_set', { p_fy: d.fy, p_rate: n })
    setBusy(false)
    if (error) return setErr(error.message)
    toastOk(`Tax rate for ${fyWord(d.fy)} saved: ${n}%`); again()
  }
  return <form onSubmit={(e) => void save(e)} className="rounded-card border border-border p-4" data-testid="tax-rate">
    <label className="oex-lab" htmlFor="tax-rate-box">Income tax rate for {fyWord(d.fy)}, in %</label>
    <div className="flex flex-wrap items-center gap-2"><input id="tax-rate-box" className="oex-box" style={{ width: 120 }} inputMode="decimal" value={v} aria-invalid={!!err} aria-describedby="tax-rate-note" onChange={(e) => { setV(e.target.value); setErr('') }} />
      <button type="submit" className="ops-btn ops-btn-primary" disabled={busy || (!!d.tax && Number(v) === d.tax.rate)}>{busy ? 'Saving' : 'Save'}</button></div>
    {err && <p role="alert" className="oex-err">{err}</p>}
    <p id="tax-rate-note" className="oex-mut mt-2 text-[12.5px]">{d.tax ? `Set by ${d.tax.by ?? 'an Admin'} on ${fmtDay(d.tax.at)}.` : 'Not set yet. Ask the accountant for the full rate, with surcharge and cess.'}</p>
  </form>
}
