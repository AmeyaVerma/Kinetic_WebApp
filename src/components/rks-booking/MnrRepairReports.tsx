import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Download } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { REPAIR_STATUSES, costText, repairMatches, repairsBy, totalText, type RepairRow, type RepairStatus } from '../../lib/rksRepairs'
import { downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { shownNo } from '../../lib/containerSlots'
import { BkCard, bkDate } from './ui'

type View = 'status' | 'by'
/**
 * MNR > Repairs (RKS, Ameya 19 Dec, SQL 1613): the Repair status report (booking no., customer, container no., repair cost, with status,
 * line and invoice) and the number of containers repaired per line and per customer. Every booking, open or closed. Costs only for Admin.
 */
export function MnrRepairReports({ today, companyName, logo }: { today: string; companyName: string; logo: string | null | undefined }) {
  const navigate = useNavigate()
  const [rows, setRows] = useState<RepairRow[] | null>(null)
  const [ready, setReady] = useState(true)
  const [err, setErr] = useState('')
  const [view, setView] = useState<View>('status')
  const [status, setStatus] = useState<RepairStatus | ''>(''); const [line, setLine] = useState(''); const [cust, setCust] = useState(''); const [q, setQ] = useState('')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    void (async () => {
      const { data, error } = await supabase.rpc('rks_container_repairs', { p_ff: null })
      if (error && (error.code === '42883' || error.code === 'PGRST202' || /could not find the function/i.test(error.message))) { setReady(false); setRows([]); return }
      if (error) { setErr(error.message); setRows([]); return }
      setRows((data as RepairRow[]) ?? [])
    })()
  }, [])
  const all = useMemo(() => rows ?? [], [rows])
  const opts = (f: (r: RepairRow) => string | null) => [...new Set(all.map(f).filter((v): v is string => !!v))].sort()
  const shown = useMemo(() => all.filter((r) => (!status || r.status === status) && (!line || r.line_name === line) && (!cust || r.customer === cust) && repairMatches(r, q)), [all, status, line, cust, q])
  const byLine = useMemo(() => repairsBy(shown, 'line'), [shown])
  const byCust = useMemo(() => repairsBy(shown, 'customer'), [shown])
  const anyCost = shown.some((r) => r.cost_entered && r.repair_cost !== null)
  const total = totalText(shown)

  const excel = async () => {
    const filt = [status || 'All statuses', line && `Line ${line}`, cust, q && `Search ${q}`].filter(Boolean).join(' · ')
    const brand = sheetBrand(companyName, logo)
    if (view === 'status') {
      const cols = ['Booking no.', 'Customer', 'Container no.', 'Repair cost', 'Status', 'Line', 'Type', 'Invoice no.', 'Invoice date', 'Photos', 'Remark']
      const list = shown.map((r) => [r.ref, r.customer ?? '', shownNo(r.container_no) ?? '', costText(r), r.status, r.line_name ?? '', r.size_type ?? '', r.invoice_no ?? '',
        r.invoice_date ? bkDate(r.invoice_date, true) : '', String((r.photos ?? []).length), r.remark ?? ''])
      setMsg(await downloadXlsx({ title: 'Repair status', ...brand, heading: ['Repair status report', `Date: ${bkDate(today)}`, filt], noGroups: true,
        cols: cols.map((label) => ({ label, group: 'Repairs' })), rows: list }, `Repair_status_${today}.xlsx`))
    } else {
      const cols = ['Line or customer', 'Name', 'Containers repaired', 'Repairs', 'Still pending', 'All repaired', ...(anyCost ? ['Repair cost'] : [])]
      const list = [...byLine.map((g) => ['Line', g.name, String(g.containers), String(g.repairs), String(g.pending), String(g.repaired), ...(anyCost ? [g.total] : [])]),
        ...byCust.map((g) => ['Customer', g.name, String(g.containers), String(g.repairs), String(g.pending), String(g.repaired), ...(anyCost ? [g.total] : [])])]
      setMsg(await downloadXlsx({ title: 'Repairs by line and customer', ...brand, heading: ['Containers repaired per line and per customer', `Date: ${bkDate(today)}`, filt], noGroups: true,
        cols: cols.map((label) => ({ label, group: 'Repairs' })), rows: list }, `Repairs_by_line_customer_${today}.xlsx`))
    }
  }

  if (!ready) return <p className="bk-note bk-note-warn">The repair reports start once the database update SQL 1613 is run. Repairs are added on each booking's MNR page.</p>
  if (rows === null) return <p className="bk-caption">Loading</p>
  const groupTable = (title: string, list: ReturnType<typeof repairsBy>) => (
    <div>
      <h3 className="text-sm font-semibold text-heading">{title}</h3>
      <table className="bk-table mt-1 min-w-[36rem]">
        <thead><tr><th>{title.endsWith('line') ? 'Line' : 'Customer'}</th><th>Containers repaired</th><th>Repairs</th><th>Still pending</th><th>All repaired</th>{anyCost && <th>Repair cost</th>}</tr></thead>
        <tbody>{list.map((g) => <tr key={g.name}><td className="font-semibold">{g.name}</td><td className="font-semibold">{g.containers}</td><td>{g.repairs}</td>
          <td className={g.pending ? 'text-amber-700' : 'text-muted'}>{g.pending}</td><td className={g.repaired ? 'text-emerald-700' : 'text-muted'}>{g.repaired}</td>{anyCost && <td className="bk-mono">{g.total || '–'}</td>}</tr>)}
          {!list.length && <tr><td colSpan={6} className="text-muted">No repairs match.</td></tr>}</tbody>
      </table>
    </div>
  )
  return (
    <BkCard>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md bg-surface-2 p-0.5 text-sm">
          {([['status', 'Repair status report'], ['by', 'Per line and per customer']] as const).map(([v, label]) =>
            <button key={v} onClick={() => setView(v)} className={`rounded px-3 py-1 ${view === v ? 'bg-surface font-semibold text-heading shadow-sm' : 'text-muted'}`}>{label}</button>)}
        </div>
        <button className="inline-flex items-center gap-2 rounded-md border border-line px-3 py-1.5 text-sm" disabled={!shown.length} onClick={() => void excel()}><Download size={14} /> Excel</button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px]">
        <select aria-label="Status" className="bk-input !w-auto" value={status} onChange={(e) => setStatus(e.target.value as RepairStatus | '')}><option value="">Status: All</option>{REPAIR_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
        <select aria-label="Line" className="bk-input !w-auto" value={line} onChange={(e) => setLine(e.target.value)}><option value="">Line: All</option>{opts((r) => r.line_name).map((v) => <option key={v}>{v}</option>)}</select>
        <select aria-label="Customer" className="bk-input !w-auto" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Customer: All</option>{opts((r) => r.customer).map((v) => <option key={v}>{v}</option>)}</select>
        <input aria-label="Search" className="bk-input !w-64" placeholder="Booking, container or invoice no." value={q} onChange={(e) => setQ(e.target.value)} />
        {(status || line || cust || q) && <button className="bk-link text-[13px]" onClick={() => { setStatus(''); setLine(''); setCust(''); setQ('') }}>Clear</button>}
      </div>
      {err && <p className="bk-caption mt-2 text-red-700">{err}</p>}
      {view === 'status' ? (
        <div className="mt-3 overflow-x-auto">
          <table className="bk-table min-w-[60rem]">
            <thead><tr><th>Booking no.</th><th>Customer</th><th>Container no.</th><th>Repair cost</th><th>Status</th><th>Line</th><th>Invoice</th><th>Photos</th></tr></thead>
            <tbody>{shown.map((r) => (
              <tr key={r.id} className={r.closed ? '' : 'cursor-pointer hover:bg-surface-2/60'} onClick={r.closed ? undefined : () => navigate(`/mnr-tracking/${r.ff_id}`, { state: { back: '/mnr-tracking?tab=Repairs' } })}
                title={r.closed ? 'This booking is closed, so it is not on MNR' : 'Open the booking on MNR'}>
                <td className="font-semibold text-brand">{r.ref}{r.closed && <div className="bk-caption">Closed</div>}</td>
                <td>{r.customer || '–'}</td>
                <td><span className="bk-mono">{shownNo(r.container_no) ?? 'No number yet'}</span> <span className="bk-caption">{r.size_type}</span></td>
                <td className={r.cost_entered && r.repair_cost !== null ? 'bk-mono font-semibold' : 'text-muted'}>{costText(r)}</td>
                <td className={r.status === 'Repaired' ? 'text-emerald-700' : 'font-semibold text-amber-700'}>{r.status}</td>
                <td>{r.line_name || '–'}</td>
                <td>{r.invoice_no || '–'}{r.invoice_date && <div className="bk-caption">{bkDate(r.invoice_date, true)}</div>}</td>
                <td>{(r.photos ?? []).length}</td>
              </tr>))}
              {!shown.length && <tr><td colSpan={8} className="text-muted">{all.length ? 'No repairs match.' : 'No repairs yet. Add them on a booking\'s MNR page, under Repairs.'}</td></tr>}</tbody>
          </table>
          <p className="bk-caption mt-2">{shown.length} repair{shown.length === 1 ? '' : 's'} on {new Set(shown.map((r) => r.container_id)).size} container{new Set(shown.map((r) => r.container_id)).size === 1 ? '' : 's'}{total ? ` · total ${total}` : ''}. Every booking, open or closed. Only an Admin sees the amounts.</p>
        </div>
      ) : (
        <div className="mt-3 grid gap-6 overflow-x-auto lg:grid-cols-2">
          {groupTable('Containers repaired per line', byLine)}
          {groupTable('Containers repaired per customer', byCust)}
          <p className="bk-caption lg:col-span-2">A container counts once in each list, however many repairs it had. Still pending: at least one repair not yet marked Repaired.</p>
        </div>
      )}
      {msg && <p className="bk-caption mt-2" role="status">{msg}</p>}
    </BkCard>
  )
}
