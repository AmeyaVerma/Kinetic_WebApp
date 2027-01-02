import { useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { stepsBackTo } from '../../lib/backState'
import { isKineticCompany, isRksCompany } from '../../lib/company'
import { dayWord, rs, us } from '../../lib/companyFigures'
import type { Below, Idle, LineOver } from '../../lib/alerts'
import type { CreditRow } from '../../lib/customerFigures'
import { place } from '../../lib/ratesBoard'
import { FigCard } from '../../components/figures/FigCard'
import { FigTable } from '../../components/figures/FigTable'
import { useAlerts, type AlertsRead } from '../../components/figures/useAlerts'
import { useCompanyFigures, useSpan } from '../../components/figures/useFigures'
import { Card, OpsPage } from '../../components/ops/ui'
import { plural } from '../../components/ops/format'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { TextInput } from '../../components/ui/Field'
import { InHero } from '../../components/ui/heroSlot'
import { toastError, toastOk } from '../../components/ui/Toast'
import '../../components/figures/customers.css'
import '../../components/figures/alerts.css'

/** Alerts, exceptions only (January change 34), opened from Home. RKS and Kinetic, Admins only. Nothing here is a setting but the margin floor. */
const bkTo = (b: { id: string; nv: boolean }) => `/${b.nv ? 'nvocc' : 'freight'}/${b.id}`, teu = (n: number) => String(Math.round(n * 10) / 10)
const where = ({ b }: Below) => { const p = place(b.pod), f = place(b.fpod); return `${place(b.pol) || 'POL not set'} to ${f || p || 'POD not set'}${b.line || b.nv ? `, ${b.line?.trim() || 'Kinetic NVOCC'}` : ''}` }

export function AlertsPage() {
  const admin = useIsAdminView()
  return admin && (isRksCompany() || isKineticCompany()) ? <Page /> : <Navigate to="/home" replace />
}
function Page() {
  const { span } = useSpan(), { d } = useCompanyFigures(span), { a, read } = useAlerts(d)
  return <OpsPage title="Alerts" sub="Only what is out of line. Nothing here means all is in order">
    <InHero><div className="flex"><Back /></div></InHero>
    {a === null ? <p className="ops-err" role="alert">The alerts could not be read just now. Reload to try again.</p>
      : !a ? <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2, 3].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card> : <Body a={a} read={read} />}
  </OpsPage>
}
/** As it was left when it was opened from Home. */
function Back() {
  const go = useNavigate()
  return <Link to="/home" className="ops-btn no-underline" data-testid="alerts-back" onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; if (stepsBackTo('/home') === 1) { e.preventDefault(); go(-1) } }}><ArrowLeft size={15} aria-hidden="true" /> Back to Home</Link>
}

/** The floor under the first card: read, set or changed in place. */
function Floor({ floor, read }: { floor: number | null; read: () => Promise<void> }) {
  const [v, setV] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const save = async () => {
    const t = (v ?? '').replace(/[,\s]/g, '')
    if (t && !/^\d{1,6}(\.\d{1,2})?$/.test(t)) { toastError('Type the margin floor as a number, in USD per TEU.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('admin_figure_save', { p_key: 'margin_floor', p_scope: '', p_value: t ? Number(t) : null })
    if (!error) await read()
    setBusy(false)
    if (error) { toastError(error.message); return }
    setV(null); toastOk(t ? 'Margin floor saved' : 'Margin floor taken away')
  }
  if (v === null) return <span className="al-floor">{floor === null ? 'No margin floor is set' : `Floor ${us(floor)} per TEU`}<button type="button" className="oex-link" data-testid="floor-edit" onClick={() => setV(floor === null ? '' : String(floor))}>{floor === null ? 'Set floor' : 'Change'}</button></span>
  return <form className="al-floor" onSubmit={(e) => { e.preventDefault(); void save() }}>
    <TextInput className="oex-box" inputMode="decimal" autoFocus aria-label="Margin floor, USD per TEU" placeholder="USD" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setV(null) }} />
    <button type="submit" className="ops-btn ops-btn-primary" disabled={busy}>{busy ? 'Saving' : 'Save'}</button><button type="button" className="ops-btn" disabled={busy} onClick={() => setV(null)}>Cancel</button></form>
}

function Body({ a, read }: { a: AlertsRead; read: () => Promise<void> }) {
  const on = [`As on ${dayWord(a.today)}`], pair = a.idle.length > 0 && a.credit.length > 0
  const idle = a.idle.length > 0 && <div className="al-amber"><FigTable<Idle> title="Customers with no booking in 30 days" testId="al-idle" total={false} period={on} rows={a.idle} id={(r) => r.key} to={(r) => `/customers?c=${encodeURIComponent(r.key)}`} empty="" foot="Customers who booked in the last 12 months."
    cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Last booking', v: (r) => r.last, file: (r) => dayWord(r.last), show: (r) => dayWord(r.last) }, { head: 'Days since', num: true, v: (r) => r.days }, { head: 'TEUs last 90 days', num: true, v: (r) => r.teu90, fmt: teu }]} /></div>
  const credit = a.credit.length > 0 && <div className="al-red"><FigTable<CreditRow> title="Outstanding over credit limit" testId="al-credit" total={false} period={on} rows={a.credit} id={(r) => r.key} to={(r) => `/customers?c=${encodeURIComponent(r.key)}`} empty=""
    cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Outstanding', num: true, v: (r) => r.owed, fmt: rs }, { head: 'Credit limit', num: true, v: (r) => r.limit, fmt: rs }, { head: 'Over by', num: true, v: (r) => r.owed - r.limit!, fmt: rs, tone: () => 'cf-down' }]} /></div>
  return <div className="space-y-4" data-testid="alerts">
    <div className="cf-row cf-4">
      <FigCard label="Below margin floor" testId="al-c-below" value={a.floor === null ? null : a.below.length} blank="Not checked" tone={a.below.length ? 'cf-down' : ''} sub={<Floor floor={a.floor} read={read} />} />
      <FigCard label="No booking in 30 days" testId="al-c-idle" value={a.idle.length} tone={a.idle.length ? 'cf-miss' : ''} sub={a.idle.length === 1 ? 'customer' : 'customers'} />
      <FigCard label="Outstanding over credit limit" testId="al-c-credit" value={a.limits ? a.credit.length : null} blank="Not checked" tone={a.credit.length ? 'cf-down' : ''} sub={<>{a.limits ? `${a.credit.length === 1 ? 'customer' : 'customers'} · limit set for ${a.limits}` : 'No credit limit is set'} <Link className="oex-link" to="/customers?view=credit">{a.limits ? 'Open limits' : 'Set limits'}</Link></>} />
      <FigCard label="Line invoice above buy + rebate" testId="al-c-over" value={a.over.length} tone={a.over.length ? 'cf-down' : ''} sub={a.over.length ? `${us(a.over.reduce((s, r) => s + r.excess, 0))} in all` : 'bookings'} />
    </div>
    {!a.n && <p className="cs-note ok" data-testid="al-none">Nothing is out of line{a.floor === null || !a.limits ? ' in what is checked' : ''}.</p>}
    {a.below.length > 0 && <div className="al-red"><FigTable<Below> title="Bookings below the margin floor" testId="al-below" total={false} period={[...on, `Floor ${us(a.floor!)} per TEU, for Admins only`]} rows={a.below} max={15} id={(r) => r.b.id} to={(r) => bkTo(r.b)} empty="" foot="Open bookings with both rates in. Freight profit is ocean freight less buy, the incentive left out."
      cols={[{ head: 'Booking', v: (r) => r.b.ref, strong: true }, { head: 'Customer', v: (r) => (r.b.customer === '—' ? '' : r.b.customer), wrap: true }, { head: 'Lane and line', v: where, wrap: true }, { head: 'TEUs', num: true, v: (r) => r.b.teu, fmt: teu }, { head: 'Freight profit per TEU', num: true, v: (r) => r.per, fmt: us, tone: () => 'cf-down' }]} /></div>}
    {pair ? <div className="cf-row cf-2">{idle}{credit}</div> : <>{idle}{credit}</>}
    {a.over.length > 0 && <div className="al-red"><FigTable<LineOver> title="Line invoice above buy + rebate" testId="al-over" total={false} period={[...on, 'USD, for Admins only']} rows={a.over} id={(r) => r.id} to={bkTo} empty="" foot={`USD charges of the line’s invoices, detention and damage left out, against buy + rebate. ${plural(a.over.length, 'booking')}.`}
      cols={[{ head: 'Booking', v: (r) => r.ref, strong: true }, { head: 'Line', v: (r) => r.line ?? '', wrap: true }, { head: 'Line billed', num: true, v: (r) => r.billed, fmt: us }, { head: 'Buy + rebate', num: true, v: (r) => r.payable, fmt: us }, { head: 'Over by', num: true, v: (r) => r.excess, fmt: us, tone: () => 'cf-down' }]} /></div>}
  </div>
}
