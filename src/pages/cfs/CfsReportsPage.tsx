import { useMemo, useState } from 'react'
import { PageHeader } from '../../components/ui/PageHeader'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { daysBetween, fmtDate, teu } from '../../lib/cfs/core'
import { Card, ErrorLine, ExportBar, Input, Lab, Note, Select, useCan } from '../../components/cfs/ui'

type Cell = string | number | null | undefined
interface Rep { headers: string[]; rows: Cell[][]; totals?: Cell[]; note?: string }
const KEYS = [
  ['received', 'Job orders received'], ['gatein', 'Gate in'], ['gateout', 'Gate out'], ['pipeline', 'Pipeline by ETA'], ['pendency', 'CFS pendency with ageing'],
  ['port', 'Port pendency'], ['summary', 'CFS pendency summary'], ['empty', 'Empty container report'], ['dmr', 'Enbloc DMR'], ['customer', 'Customer job orders (RKS, Kinetic or any)'], ['unbilled', 'Unbilled cargo'],
] as const
type Key = (typeof KEYS)[number][0]
const sz = (s: string | null) => (s ? Number(s.slice(0, 2)) || s : '')
const inRange = (d: string | null | undefined, a: string, b: string) => !!d && (!a || d.slice(0, 10) >= a) && (!b || d.slice(0, 10) <= b)

/** Reports from Siddharth's REPORTS FOR APP sheet. Every figure comes from the same rows the yard screens use; each report has filters, totals and Excel/PDF export. */
export function CfsReportsPage() {
  const y = useYard(); const can = useCan()
  const [picked, setK] = useState<Key>('pendency')
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [cust, setCust] = useState(''); const [line, setLine] = useState(''); const [type, setType] = useState('')
  const allowed = KEYS.filter(([key]) => (key === 'unbilled' ? can('cfs.unbilled.view') : can('cfs.reports.view')))
  // Full check #16: the report shown is always one the login holds the tick for (a login with only the Unbilled tick no longer opens on CFS pendency).
  const k: Key = allowed.some(([key]) => key === picked) ? picked : (allowed[0]?.[0] ?? 'unbilled')
  const keep = (r: YardRow) => (!cust || (r.jo.customer_name ?? '').toLowerCase().includes(cust.toLowerCase())) && (!line || (r.jo.line ?? '').toLowerCase().includes(line.toLowerCase())) && (!type || r.jo.jo_type === type)
  const lines = useMemo(() => [...new Set(y.list.map((j) => j.line).filter(Boolean))] as string[], [y.list])
  const rep: Rep = useMemo(() => {
    const age = (r: YardRow) => (daysBetween(r.c.cfs_in_date, y.today) ?? 0) + 1
    const rows = y.rows.filter(keep)
    const sum = (a: number[]) => a.reduce((s, x) => s + x, 0)
    const sizeTable = (title: string, src: YardRow[], dateOf: (r: YardRow) => string | null): Rep => {
      const m = new Map<string, { c20: number; c40: number }>()
      src.forEach((r) => { const key = `${dateOf(r) ?? ''}|${r.jo.customer_name ?? ''}`; const e = m.get(key) ?? { c20: 0, c40: 0 }; if (sz(r.c.size) === 20) e.c20++; else e.c40++; m.set(key, e) })
      const out = [...m.entries()].sort().map(([key, v]) => { const [d, c] = key.split('|'); return [fmtDate(d), c, v.c20, v.c40, v.c20 + v.c40, v.c20 + v.c40 * 2] as Cell[] })
      return { headers: ['Date', 'Customer', '20', '40', 'Containers', 'TEU'], rows: out, totals: ['Total', '', sum(out.map((r) => r[2] as number)), sum(out.map((r) => r[3] as number)), sum(out.map((r) => r[4] as number)), sum(out.map((r) => r[5] as number))], note: title }
    }
    switch (k) {
      case 'received': return sizeTable('Containers on job orders created in the period.', rows.filter((r) => inRange(r.jo.created_at, from, to)), (r) => r.jo.created_at.slice(0, 10))
      case 'gatein': return sizeTable('CFS IN (gate in) in the period.', rows.filter((r) => inRange(r.c.cfs_in_date, from, to)), (r) => r.c.cfs_in_date)
      case 'gateout': return sizeTable('CFS OUT (gate out) in the period.', rows.filter((r) => inRange(r.c.cfs_out_date, from, to)), (r) => r.c.cfs_out_date)
      case 'pipeline': {
        const m = new Map<string, { c20: number; c40: number }>()
        y.pipeline.filter(keep).forEach((r) => { const key = `${r.jo.eta ?? ''}|${r.jo.customer_name ?? ''}`; const e = m.get(key) ?? { c20: 0, c40: 0 }; if (sz(r.c.size) === 20) e.c20++; else e.c40++; m.set(key, e) })
        const out = [...m.entries()].sort().map(([key, v]) => { const [d, c] = key.split('|'); return [fmtDate(d), c, v.c20, v.c40, v.c20 + v.c40] as Cell[] })
        return { headers: ['ETA', 'Customer', '20', '40', 'Total'], rows: out, totals: ['Total', '', sum(out.map((r) => r[2] as number)), sum(out.map((r) => r[3] as number)), sum(out.map((r) => r[4] as number))] }
      }
      case 'pendency': {
        const src = y.inCfs.filter(keep).sort((a, b) => age(b) - age(a))
        const out = src.map((r, i) => [i + 1, r.jo.customer_name, r.c.container_no, sz(r.c.size), r.c.ctype, teu(r.c.size), fmtDate(r.c.cfs_in_date), age(r), r.jo.partner_code, r.jo.jo_type] as Cell[])
        return { headers: ['Sr', 'Party', 'Container', 'Size', 'Type', 'TEU', 'Gate in', 'Ageing days', 'CFS', 'Type of job'], rows: out, totals: ['Total', '', out.length, '', '', sum(out.map((r) => r[5] as number)), '', '', '', ''] }
      }
      case 'port': {
        const out = y.port.filter(keep).map((r, i) => [i + 1, r.c.container_no, sz(r.c.size), r.c.ctype, r.jo.vessel, fmtDate(r.c.port_in_date), r.jo.partner_code, daysBetween(r.c.port_in_date, y.today) ?? 0] as Cell[])
        return { headers: ['Sr', 'Container', 'Size', 'Type', 'Vessel', 'Port in', 'CFS', 'Ageing days'], rows: out, totals: ['Total', out.length, '', '', '', '', '', ''] }
      }
      case 'summary': {
        const m = new Map<string, { c20: number; c40: number; long: number }>()
        y.inCfs.filter(keep).forEach((r) => { const key = r.jo.customer_name ?? ''; const e = m.get(key) ?? { c20: 0, c40: 0, long: 0 }; if (sz(r.c.size) === 20) e.c20++; else e.c40++; if (age(r) > y.longDays) e.long++; m.set(key, e) })
        const out = [...m.entries()].sort().map(([c, v], i) => [i + 1, c, v.c20, v.c40, v.long, v.c20 + v.c40, v.c20 + v.c40 * 2] as Cell[])
        return { headers: ['Sr', 'Customer', '20GP', '40HC', `Long outstanding (over ${y.longDays} days)`, 'Total', 'TEU'], rows: out, totals: ['Total', '', sum(out.map((r) => r[2] as number)), sum(out.map((r) => r[3] as number)), sum(out.map((r) => r[4] as number)), sum(out.map((r) => r[5] as number)), sum(out.map((r) => r[6] as number))] }
      }
      case 'empty': {
        const src = rows.filter((r) => (r.c.cfs_out_date || r.c.empty_date) && inRange(r.c.cfs_out_date ?? r.c.empty_date, from, to))
        const out = src.map((r, i) => [i + 1, r.c.container_no, r.jo.line, sz(r.c.size), r.c.ctype, fmtDate(r.jo.do_validity), fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), fmtDate(r.c.empty_date)] as Cell[])
        return { headers: ['Sr', 'Container', 'Shipping line', 'Size', 'Type', 'DO validity', 'Destuffing date (CFS IN)', 'CFS OUT', 'Empty depot gate in'], rows: out, note: 'The empty depot name and address are not captured yet; they are not in the job order.' }
      }
      case 'dmr': {
        const src = rows.filter((r) => r.jo.jo_type === 'Enbloc' && (!from && !to ? true : inRange(r.jo.created_at, from, to)))
        const out = src.map((r, i) => [i + 1, r.jo.line, fmtDate(r.jo.created_at), fmtDate(r.jo.mailed_at), r.jo.bl_no || r.jo.edi_ref, r.jo.consignee, r.c.container_no, sz(r.c.size), r.c.ctype, r.jo.vessel, fmtDate(r.jo.eta), fmtDate(r.c.port_in_date), fmtDate(r.c.cfs_in_date)] as Cell[])
        return { headers: ['Sr', 'Shipping line', 'Mail received', 'Mail sent to CFS', 'M.BL no', 'Consignee', 'Container', 'Size', 'Type', 'Vessel', 'ETA', 'Port in', 'CFS IN'], rows: out, totals: ['Total', '', '', '', '', '', out.length, '', '', '', '', '', ''] }
      }
      case 'customer': {
        const src = rows.filter((r) => (!from && !to ? true : inRange(r.jo.created_at, from, to)))
        const out = src.map((r, i) => [i + 1, r.jo.customer_name, r.jo.bl_no || r.jo.edi_ref, r.c.container_no, sz(r.c.size), r.c.ctype, r.jo.vessel, fmtDate(r.jo.eta), fmtDate(r.c.port_in_date), fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), r.jo.partner_code] as Cell[])
        return { headers: ['Sr', 'Customer', 'BL / EDI', 'Container', 'Size', 'Type', 'Vessel', 'ETA', 'Port in', 'CFS IN', 'CFS OUT', 'CFS'], rows: out, totals: ['Total', '', '', out.length, '', '', '', '', '', '', '', ''], note: 'Type a customer name in the filter (for example RKS or Kinetic) for that customer\'s report.' }
      }
      case 'unbilled': {
        const out = y.outNotInvoiced.filter(keep).map((r, i) => [i + 1, r.jo.jo_no, r.jo.customer_name, r.c.container_no, sz(r.c.size), fmtDate(r.c.cfs_out_date), daysBetween(r.c.cfs_out_date, y.today) ?? 0, r.jo.partner_code] as Cell[])
        return { headers: ['Sr', 'Job order', 'Customer', 'Container', 'Size', 'CFS OUT', 'Days since out', 'CFS'], rows: out, totals: ['Total', '', '', out.length, '', '', '', ''], note: 'Cargo that has left the CFS and has no sales invoice.' }
      }
    }
  }, [k, y, from, to, cust, line, type]) // eslint-disable-line react-hooks/exhaustive-deps
  const dated = ['received', 'gatein', 'gateout', 'empty', 'dmr', 'customer'].includes(k)
  const exp = rep.totals ? [...rep.rows, rep.totals] : rep.rows
  return (
    <>
      <PageHeader title="Reports" subtitle="Pick a report, set the filters, then export to Excel or print as PDF. The CFS selector at the top applies as well."
        actions={<ExportBar name={`report-${k}`} headers={rep.headers} rows={exp} />} />
      <ErrorLine msg={y.error} />
      <Card className="mb-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <Lab label="Report"><Select value={k} onChange={(e) => setK(e.target.value as Key)}>{allowed.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</Select></Lab>
          <Lab label="From"><Input type="date" disabled={!dated} value={from} onChange={(e) => setFrom(e.target.value)} /></Lab>
          <Lab label="To"><Input type="date" disabled={!dated} value={to} onChange={(e) => setTo(e.target.value)} /></Lab>
          <Lab label="Customer contains"><Input value={cust} onChange={(e) => setCust(e.target.value)} placeholder="any" /></Lab>
          <Lab label="Shipping line"><Select value={line} onChange={(e) => setLine(e.target.value)}><option value="">All</option>{lines.map((l) => <option key={l}>{l}</option>)}</Select></Lab>
          <Lab label="BL type"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="">All</option><option>Enbloc</option><option>DPD</option><option>Non-DPD</option></Select></Lab>
        </div>
      </Card>
      {rep.note && <Note>{rep.note}</Note>}
      <div className="overflow-x-auto rounded-[14px] border border-line bg-card">
        <table className="w-full min-w-[640px] text-[13.5px]">
          <thead><tr className="border-b border-line text-left text-[11.5px] uppercase tracking-[0.06em] text-mut">{rep.headers.map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {rep.rows.map((r, i) => <tr key={i} className="border-b border-line last:border-0">{r.map((c, j) => <td key={j} className="px-4 py-2.5">{c ?? ''}</td>)}</tr>)}
            {!rep.rows.length && <tr><td className="px-4 py-6 text-mut" colSpan={rep.headers.length}>No rows for these filters.</td></tr>}
            {rep.totals && rep.rows.length > 0 && <tr className="border-t-2 border-line bg-hov font-semibold">{rep.totals.map((c, j) => <td key={j} className="px-4 py-2.5">{c ?? ''}</td>)}</tr>}
          </tbody>
        </table>
      </div>
    </>
  )
}
