import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Loading } from '../ui/Loading'
import { CsvButton } from '../ui/CsvButton'
import { useDataStore } from '../../store/useDataStore'
import type { FfShipment } from '../../lib/types'
import { financialYear } from '../../lib/agents'
import { amountIn, AdminTag, thCls, useIsAdmin } from './shared'

/**
 * Screen 25, Reports (RKS): Volume, Lanes, Customers, Agents, Gross profit (Admin), Team (Admin).
 * TEU per month, import and export. Test bookings are never counted. The current month is shown as month to date.
 * Profit and Team come only from tables the database gives Admin (ff_agent_rates, lifecycle ticks by name); staff get no such tab and no profit column.
 * 1 TEU = a 20 ft container, 2 TEU = a 40 ft (or longer) container.
 */
type Tab = 'volume' | 'lanes' | 'customers' | 'agents' | 'gp' | 'team'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const teuOf = (type: string) => (/^\s*(40|45)/.test(type) ? 2 : /^\s*20/.test(type) ? 1 : 0)
const dateOf = (f: FfShipment) => String(f.requestDate || f.createdAt || '').slice(0, 10)
const teuShip = (f: FfShipment) => (f.containerTypes ?? []).reduce((a, c) => a + teuOf(c.t) * c.n, 0)
const transitOf = (f: FfShipment) => { if (!f.etd || !f.eta) return null; const d = (Date.parse(f.eta) - Date.parse(f.etd)) / 86400000; return d >= 0 && d < 120 ? d : null }

export function ReportsV2({ onMore }: { onMore: () => void }) {
  const admin = useIsAdmin()
  const ffShipments = useDataStore((s) => s.ffShipments)
  const [tab, setTab] = useState<Tab>('volume')
  const [fyStart, setFyStart] = useState(financialYear().start)
  const [cust, setCust] = useState('')
  const fyEnd = `${Number(fyStart.slice(0, 4)) + 1}-03-31`
  const [gp, setGp] = useState<Map<string, number> | null>(null)
  const [team, setTeam] = useState<{ name: string; n: number }[] | null>(null)

  const custOptions = useMemo(() => [...new Set(ffShipments.filter((f) => !f.isTest && !f.parentId && f.customerName).map((f) => f.customerName as string))].sort((a, b) => a.localeCompare(b)), [ffShipments])
  const rows = useMemo(() => ffShipments.filter((f) => !f.isTest && !f.parentId && !!f.bookingType && dateOf(f) >= fyStart && dateOf(f) <= fyEnd && !!((f.portOfLoading ?? f.origin ?? '').trim() || (f.destination ?? '').trim()) && (!cust || f.customerName === cust)), [ffShipments, fyStart, fyEnd, cust])

  // Gross profit per booking in USD (USD lines only): Admin only, the database returns nothing to anyone else.
  useEffect(() => {
    if (!admin) return
    void (async () => {
      const [{ data: ar }, { data: cn }] = await Promise.all([
        supabase.from('ff_agent_rates').select('ff_shipment_id, container_type, currency, sell_rate, buy_rate, rebate_rate').eq('currency', 'USD').limit(50000),
        supabase.from('ff_containers').select('ff_shipment_id, size_type').limit(200000),
      ])
      const cnt = new Map<string, number>()
      for (const c of (cn as { ff_shipment_id: string; size_type: string | null }[]) ?? []) { const k = `${c.ff_shipment_id}|${c.size_type}`; cnt.set(k, (cnt.get(k) ?? 0) + 1) }
      const m = new Map<string, number>()
      for (const r of (ar as { ff_shipment_id: string; container_type: string; sell_rate: number; buy_rate: number; rebate_rate: number }[]) ?? [])
        m.set(r.ff_shipment_id, (m.get(r.ff_shipment_id) ?? 0) + (cnt.get(`${r.ff_shipment_id}|${r.container_type}`) ?? 0) * (Number(r.sell_rate) + Number(r.rebate_rate) - Number(r.buy_rate)))
      setGp(m)
    })()
  }, [admin])
  useEffect(() => {
    if (!admin || tab !== 'team' || team) return
    void Promise.resolve(supabase.from('ff_lifecycle_ticks').select('ticked_by_name').is('unticked_at', null).gte('done_on', fyStart).lte('done_on', fyEnd).limit(100000)).then(({ data }) => {
      const m = new Map<string, number>()
      for (const r of (data as { ticked_by_name: string | null }[]) ?? []) { const k = r.ticked_by_name ?? 'Unknown'; m.set(k, (m.get(k) ?? 0) + 1) }
      setTeam([...m].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n))
    })
  }, [admin, tab, team, fyStart, fyEnd])

  const gpOf = (f: FfShipment) => (admin && gp ? (f.dbId ? gp.get(f.dbId) ?? 0 : 0) : null)

  // month list for the financial year
  const months = useMemo(() => {
    const y = Number(fyStart.slice(0, 4))
    return Array.from({ length: 12 }, (_, i) => { const mm = (3 + i) % 12; const yy = mm >= 3 ? y : y + 1; return { key: `${yy}-${String(mm + 1).padStart(2, '0')}`, label: `${MONTHS[mm]} ${yy}` } })
  }, [fyStart])
  const nowYm = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).slice(0, 7)
  const volume = months.map((m) => {
    const inM = rows.filter((f) => dateOf(f).startsWith(m.key))
    const imp = inM.filter((f) => f.bookingType === 'Import'), exp = inM.filter((f) => f.bookingType === 'Export')
    return { ...m, impN: imp.length, expN: exp.length, impTeu: imp.reduce((a, f) => a + teuShip(f), 0), expTeu: exp.reduce((a, f) => a + teuShip(f), 0), mtd: m.key === nowYm }
  }).filter((m) => m.key <= nowYm)
  const maxTeu = Math.max(1, ...volume.map((v) => v.impTeu + v.expTeu))

  const group = (keyOf: (f: FfShipment) => string) => {
    const m = new Map<string, { key: string; n: number; teu: number; transit: number[]; profit: number }>()
    for (const f of rows) {
      const k = keyOf(f) || '—'
      const a = m.get(k) ?? { key: k, n: 0, teu: 0, transit: [], profit: 0 }
      a.n++; a.teu += teuShip(f); const t = transitOf(f); if (t !== null) a.transit.push(t); a.profit += gpOf(f) ?? 0
      m.set(k, a)
    }
    return [...m.values()].sort((a, b) => b.n - a.n)
  }
  const lanes = useMemo(() => group((f) => `${(f.portOfLoading ?? f.origin ?? '—').trim()} → ${(f.destination ?? '—').trim()}`), [rows, gp]) // eslint-disable-line react-hooks/exhaustive-deps
  const customers = useMemo(() => group((f) => f.customerName), [rows, gp]) // eslint-disable-line react-hooks/exhaustive-deps
  const agents = useMemo(() => group((f) => f.agentName ?? ''), [rows, gp]) // eslint-disable-line react-hooks/exhaustive-deps
  const avg = (a: number[]) => (a.length ? `${Math.round(a.reduce((x, y) => x + y, 0) / a.length)} days` : '—')

  const tabs: { key: Tab; label: string }[] = [{ key: 'volume', label: 'Volume' }, { key: 'lanes', label: 'Lanes' }, { key: 'customers', label: 'Customers' }, { key: 'agents', label: 'Agents' }, ...(admin ? [{ key: 'gp' as Tab, label: 'Gross profit' }, { key: 'team' as Tab, label: 'Team' }] : [])]
  const Table = ({ title, data }: { title: string; data: ReturnType<typeof group> }) => (
    <div className="overflow-x-auto rounded-card border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-4 py-2.5"><p className="text-[12px] font-semibold text-text">{data.length} {title}</p><CsvButton filename={`report-${title.toLowerCase()}`} rows={data.map((d) => ({ [title]: d.key, Bookings: d.n, TEU: d.teu, 'Average transit': avg(d.transit), ...(admin ? { 'Gross profit (USD)': Math.round(d.profit) } : {}) }))} /></div>
      <table className="w-full text-[12px]">
        <thead><tr className="bg-surface-head"><th className={thCls}>{title}</th><th className={`${thCls} text-right`}>Bookings</th><th className={`${thCls} text-right`}>TEU</th><th className={`${thCls} text-right`}>Average transit</th>{admin && <th className={`${thCls} text-right`}>Gross profit (USD)</th>}</tr></thead>
        <tbody>
          {data.map((d) => <tr key={d.key} className="h-11 border-t border-border"><td className="px-3 text-text">{d.key}</td><td className="px-3 text-right font-mono">{d.n}</td><td className="px-3 text-right font-mono">{d.teu}</td><td className="px-3 text-right text-text-2">{avg(d.transit)}</td>{admin && <td className="px-3 text-right font-mono text-text">{gp ? amountIn('USD', d.profit, 0) : '…'}</td>}</tr>)}
          {data.length === 0 && <tr><td colSpan={5} className="px-4 py-8 text-center text-text-muted">No bookings in this financial year.</td></tr>}
        </tbody>
      </table>
    </div>
  )

  const fyOptions = [0, 1, 2].map((i) => { const y = Number(financialYear().start.slice(0, 4)) - i; return { start: `${y}-04-01`, label: `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}` } })
  return (
    <div className="space-y-4" data-testid="reports-v2">
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map((t) => <button key={t.key} onClick={() => setTab(t.key)} className={`rounded px-3 py-1.5 text-[13px] font-medium ${tab === t.key ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{t.label}</button>)}
        <select aria-label="Customer" value={cust} onChange={(e) => setCust(e.target.value)} className="ml-auto max-w-[14rem] rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text"><option value="">All customers</option>{custOptions.map((c) => <option key={c} value={c}>{c}</option>)}</select>
        <select value={fyStart} onChange={(e) => setFyStart(e.target.value)} className="rounded-input border border-border bg-surface px-2 py-1.5 text-[12px] text-text">{fyOptions.map((o) => <option key={o.start} value={o.start}>{o.label}</option>)}</select>
        <button onClick={onMore} className="rounded-btn border border-border px-3 py-1.5 text-[12px] text-text hover:bg-accent-tint">More reports</button>
      </div>

      {tab === 'volume' && (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full text-[12px]">
            <thead><tr className="bg-surface-head"><th className={thCls}>Month</th><th className={`${thCls} text-right`}>Import bookings</th><th className={`${thCls} text-right`}>Import TEU</th><th className={`${thCls} text-right`}>Export bookings</th><th className={`${thCls} text-right`}>Export TEU</th><th className={thCls} style={{ width: '30%' }}>TEU</th></tr></thead>
            <tbody>
              {volume.map((v) => (
                <tr key={v.key} className="h-11 border-t border-border">
                  <td className="px-3 text-text">{v.label}{v.mtd && <span className="ml-2 rounded bg-surface-head px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">month to date</span>}</td>
                  <td className="px-3 text-right font-mono">{v.impN}</td><td className="px-3 text-right font-mono">{v.impTeu}</td>
                  <td className="px-3 text-right font-mono">{v.expN}</td><td className="px-3 text-right font-mono">{v.expTeu}</td>
                  <td className="px-3"><div className="flex h-3 overflow-hidden rounded bg-surface-head"><div className="bg-accent" style={{ width: `${(v.impTeu / maxTeu) * 100}%` }} title="Import" /><div className="bg-info" style={{ width: `${(v.expTeu / maxTeu) * 100}%` }} title="Export" /></div></td>
                </tr>
              ))}
              {volume.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-text-muted">No bookings yet in this year.</td></tr>}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-2 text-[11px] text-text-muted">Teal is import, blue is export. Test bookings are not counted. 1 TEU is a 20 ft container, a 40 ft is 2.</p>
        </div>
      )}
      {tab === 'lanes' && <Table title="Lane" data={lanes} />}
      {tab === 'customers' && <Table title="Customer" data={customers} />}
      {tab === 'agents' && <Table title="Agent" data={agents} />}
      {tab === 'gp' && admin && (
        <div className="space-y-2">
          <div className="flex items-center gap-2"><h3 className="text-[14px] font-semibold text-text">Gross profit by booking</h3><AdminTag /></div>
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full text-[12px]">
              <thead><tr className="bg-surface-head"><th className={thCls}>Booking</th><th className={thCls}>Customer</th><th className={thCls}>Lane</th><th className={`${thCls} text-right`}>TEU</th><th className={`${thCls} text-right`}>Profit (USD)</th></tr></thead>
              <tbody>
                {[...rows].map((f) => ({ f, p: gpOf(f) ?? 0 })).filter((x) => x.p !== 0).sort((a, b) => b.p - a.p).map(({ f, p }) => (
                  <tr key={f.id} className="h-11 border-t border-border"><td className="px-3 font-mono text-text">{f.ref}</td><td className="px-3 text-text-2">{f.customerName}</td><td className="px-3 text-text-2">{f.portOfLoading ?? f.origin} → {f.destination}</td><td className="px-3 text-right font-mono">{teuShip(f)}</td><td className={`px-3 text-right font-mono ${p < 0 ? 'text-danger' : 'text-success'}`}>{amountIn('USD', p, 0)}</td></tr>
                ))}
                {!gp && <tr><td colSpan={5} className="px-4 py-6"><Loading rows={2} /></td></tr>}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-text-muted">USD agent-rate lines only: (sell + rebate) − buy. INR lines are in each booking’s Rates tab.</p>
        </div>
      )}
      {tab === 'team' && admin && (
        <div className="space-y-2">
          <div className="flex items-center gap-2"><h3 className="text-[14px] font-semibold text-text">Lifecycle steps done by person</h3><AdminTag /></div>
          <div className="overflow-x-auto rounded-card border border-border bg-surface">
            <table className="w-full text-[12px]"><thead><tr className="bg-surface-head"><th className={thCls}>Person</th><th className={`${thCls} text-right`}>Steps ticked this year</th></tr></thead>
              <tbody>{(team ?? []).map((t) => <tr key={t.name} className="h-11 border-t border-border"><td className="px-3 text-text">{t.name}</td><td className="px-3 text-right font-mono">{t.n}</td></tr>)}{!team && <tr><td colSpan={2} className="px-4 py-6"><Loading rows={2} /></td></tr>}</tbody></table>
          </div>
        </div>
      )}
    </div>
  )
}
