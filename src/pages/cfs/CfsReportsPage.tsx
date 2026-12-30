import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { useYard, type YardRow } from '../../lib/cfs/yard'
import { useRows, daysBetween, fmtDate, istDay, teu, inr } from '../../lib/cfs/core'
import { Pick } from '../../components/cfs/Pickers'
import { Card, ErrorLine, ExportBar, Input, Lab, Note, Pills, Select, useCan } from '../../components/cfs/ui'
import { useBackState } from '../../lib/backState'

type Cell = string | number | null | undefined
type Tone = 'red' | 'amber' | undefined
interface Rep { headers: string[]; rows: Cell[][]; tones?: Tone[]; totals?: Cell[]; money?: number[]; note?: string; chips?: { key: string; label: string; n: number }[] }
import { useCredits } from '../../lib/cfs/useCredits'
import { billDue, invoiceDue, noteTotal, SMALL } from '../../lib/cfs/money'
interface Inv { id: string; invoice_no: string; invoice_date: string; partner_code: string; job_order_id: string | null; customer_name: string; place_of_supply: string | null; subtotal: number; cgst: number; sgst: number; igst: number; total: number; paid_amount: number; paid_on: string | null; status: string }
interface Bill { id: string; vendor_name: string; partner_code: string | null; total: number; paid_amount: number; due_date: string | null; bill_date: string; status: string | null; net_payable: number | null }
interface Noc { job_order_id: string; noc_no: string | null; noc_at: string | null; cancelled_at?: string | null }

// Siddharth's 16 reports (Reports tab sheet, 10 Dec), in his order and words
const KEYS = [
  ['r01', 'R01 Job orders received', 'rep'], ['r02', 'R02 Gate in (CFS IN)', 'rep'], ['r03', 'R03 Gate out (CFS OUT)', 'rep'], ['r04', 'R04 Pipeline by ETA', 'rep'],
  ['r05', 'R05 Port pendency', 'rep'], ['r06', 'R06 CFS pendency (in CFS, not out)', 'rep'], ['r07', 'R07 CFS pendency summary', 'rep'], ['r08', 'R08 CFS OUT detail', 'rep'],
  ['r09', 'R09 Empty container report', 'rep'], ['r10', 'R10 Enbloc DMR', 'rep'], ['r11', 'R11 Customer receiving report', 'rep'], ['r12', 'R12 Unbilled cargo', 'unbilled'],
  ['r13', 'R13 Customer outstanding with ageing', 'money'], ['r14', 'R14 Vendor payable with ageing', 'money'], ['r15', 'R15 Customer activity', 'rep'], ['r16', 'R16 Sales register', 'money'],
] as const
type Key = (typeof KEYS)[number][0]
/** UI review fix 7 (Ameya, 21 Dec): the 16 reports grouped in the picker, so the yard, customer and money reports are easy to find. */
const GROUPS = [['Yard and boxes', ['r01', 'r02', 'r03', 'r04', 'r05', 'r06', 'r07', 'r08', 'r09', 'r10']], ['Customers', ['r11', 'r15']], ['Billing and money', ['r12', 'r13', 'r14', 'r16']]] as const
const sz = (s: string | null) => (s ? Number(s.slice(0, 2)) || s : '')
const inRange = (d: string | null | undefined, a: string, b: string) => !!d && (!a || istDay(d) >= a) && (!b || istDay(d) <= b)
const r2 = (n: number) => Math.round(n * 100) / 100
const sum = (a: Cell[]) => r2(a.reduce<number>((s, x) => s + (typeof x === 'number' ? x : 0), 0))
const col = (rows: Cell[][], i: number) => sum(rows.map((r) => r[i]))
const bucket = (days: number) => (days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3)

/** Reports R01 to R16 from Siddharth's Reports tab sheet. Each one: filters, chips with counts, red and amber rows, totals, Excel and PDF with the same rows.
 *  The CFS selector on top changes every report. Money reports (R13, R14, R16 and R15's money columns) are for Accounts and Admin. */
export function CfsReportsPage() {
  const y = useYard(); const can = useCan()
  const money = can('cfs.invoices.view') && (can('cfs.notes.view') || can('cfs.approvals.view') || can('cfs.bills.view'))
  const { rows: notes, credits } = useCredits()
  const inv = useRows<Inv>('cfs_invoices', { select: 'id, invoice_no, invoice_date, partner_code, job_order_id, customer_name, place_of_supply, subtotal, cgst, sgst, igst, total, paid_amount, paid_on, status', build: (q) => q.is('deleted_at', null), limit: 20000 })
  const bills = useRows<Bill>('cfs_bills', { select: 'id, vendor_name, partner_code, total, paid_amount, due_date, bill_date, status, net_payable', limit: 20000 })
  const nocs = useRows<Noc>('cfs_noc', { select: '*', limit: 20000 })
  const [sp, setSp] = useSearchParams()
  const allowed = KEYS.filter(([, , g]) => (g === 'unbilled' ? can('cfs.unbilled.view') || money : g === 'money' ? money : can('cfs.reports.view')))
  const picked = (sp.get('r') ?? 'r06') as Key
  const k: Key = allowed.some(([key]) => key === picked) ? picked : (allowed[0]?.[0] ?? 'r12')
  const setK = (x: string) => { const n = new URLSearchParams(sp); n.set('r', x); n.delete('chip'); setSp(n, { replace: true }) }
  const chip = sp.get('chip') ?? 'all'
  const setChip = (x: string) => { const n = new URLSearchParams(sp); n.set('chip', x); setSp(n, { replace: true }) }
  const [from, setFrom] = useBackState('cfs-reports.from', ''); const [to, setTo] = useBackState('cfs-reports.to', '')
  const [cust, setCust] = useBackState('cfs-reports.cust', ''); const [line, setLine] = useBackState('cfs-reports.line', ''); const [type, setType] = useBackState('cfs-reports.type', '')
  const [view, setView] = useBackState<'month' | 'quarter' | 'year'>('cfs-reports.view', 'month')
  const keep = (r: YardRow) => (!cust || (r.jo.customer_name ?? '') === cust) && (!line || r.jo.line === line) && (!type || r.jo.jo_type === type)
  const lines = useMemo(() => [...new Set(y.list.map((j) => j.line).filter(Boolean))].sort() as string[], [y.list])
  const custs = useMemo(() => [...new Set(y.list.map((j) => j.customer_name).filter(Boolean))].sort() as string[], [y.list])
  const cfsOk = (p: string | null) => !p || y.list.length === 0 || y.list.some((j) => j.partner_code === p)

  const rep: Rep = useMemo(() => {
    const t = y.today
    const age = (r: YardRow) => (daysBetween(r.c.cfs_in_date, t) ?? 0) + 1
    const rows = y.rows.filter(keep)
    const issued = inv.rows.filter((i) => i.status === 'issued' && cfsOk(i.partner_code))
    const invOf = (joId: string) => issued.filter((i) => i.job_order_id === joId)
    const bySize = (src: YardRow[], groupBy: (r: YardRow) => string[], head: string[]): Rep => {
      const m = new Map<string, { c20: number; c40: number }>()
      src.forEach((r) => { const key = groupBy(r).join('|'); const e = m.get(key) ?? { c20: 0, c40: 0 }; if (sz(r.c.size) === 20) e.c20++; else e.c40++; m.set(key, e) })
      const out = [...m.entries()].sort().map(([key, v]) => [...key.split('|'), v.c20, v.c40, v.c20 + v.c40, v.c20 + v.c40 * 2] as Cell[])
      const g = head.length
      return { headers: [...head, "20'", "40'", 'Containers', 'TEU'], rows: out, totals: ['Total', ...Array(g - 1).fill(''), col(out, g), col(out, g + 1), col(out, g + 2), col(out, g + 3)] }
    }
    switch (k) {
      case 'r01': return bySize(rows.filter((r) => inRange(r.jo.created_at, from, to)), (r) => [r.jo.customer_name ?? '', r.jo.source === 'EDI' ? 'Enbloc' : 'BL'], ['Customer', 'Source'])
      case 'r02': return bySize(rows.filter((r) => inRange(r.c.cfs_in_date, from, to)), (r) => [r.jo.customer_name ?? ''], ['Customer'])
      case 'r03': return bySize(rows.filter((r) => inRange(r.c.cfs_out_date, from, to)), (r) => [r.jo.customer_name ?? ''], ['Customer'])
      case 'r04': {
        const jos = [...new Map(y.pipeline.filter(keep).map((r) => [r.jo.id, r.jo])).values()].sort((a, b) => (a.eta ?? '9').localeCompare(b.eta ?? '9'))
        const d = (eta: string | null) => (eta ? daysBetween(t, eta) : null)
        const n = { soon: jos.filter((j) => (d(j.eta) ?? 99) >= 0 && (d(j.eta) ?? 99) <= y.ahead).length, late: jos.filter((j) => (d(j.eta) ?? 0) < 0).length, nm: jos.filter((j) => !j.mailed_at).length }
        const pick = jos.filter((j) => chip === 'soon' ? (d(j.eta) ?? 99) >= 0 && (d(j.eta) ?? 99) <= y.ahead : chip === 'late' ? (d(j.eta) ?? 0) < 0 : chip === 'nm' ? !j.mailed_at : true)
        const boxes = (id: string, s: number) => y.pipeline.filter((r) => r.jo.id === id && sz(r.c.size) === s).length
        const out = pick.map((j) => [j.jo_no, j.bl_no ?? j.edi_ref, j.customer_name, j.line, [j.vessel, j.voyage].filter(Boolean).join(' / '), fmtDate(j.eta), d(j.eta), j.port_of_discharge, j.partner_code, j.jo_type, boxes(j.id, 20), boxes(j.id, 40), j.mailed_at ? 'Yes' : 'No'] as Cell[])
        return { headers: ['Job order', 'BL no.', 'Customer', 'Line', 'Vessel / voyage', 'ETA', 'Days to ETA', 'Terminal', 'CFS', 'BL type', "20'", "40'", 'Mailed to CFS'], rows: out,
          tones: pick.map((j) => ((d(j.eta) ?? 0) < 0 ? 'red' : !j.mailed_at ? 'amber' : undefined)), totals: ['Total', '', `${out.length} job orders`, '', '', '', '', '', '', '', col(out, 10), col(out, 11), ''],
          chips: [{ key: 'all', label: 'All', n: jos.length }, { key: 'soon', label: `Next ${y.ahead} days`, n: n.soon }, { key: 'late', label: 'ETA passed', n: n.late }, { key: 'nm', label: 'Not mailed', n: n.nm }] }
      }
      case 'r05': {
        const src = y.port.filter(keep).sort((a, b) => (a.c.port_in_date ?? '').localeCompare(b.c.port_in_date ?? ''))
        const dd = (r: YardRow) => daysBetween(r.c.port_in_date, t) ?? 0
        const out = src.map((r, i) => [i + 1, r.jo.jo_no, r.c.container_no, r.c.size, r.c.ctype ?? r.c.cargo, [r.jo.vessel, r.jo.voyage].filter(Boolean).join(' / '), r.jo.port_of_discharge, fmtDate(r.c.port_in_date), dd(r), r.jo.line, r.jo.customer_name, r.jo.partner_code, r.jo.jo_type] as Cell[])
        return { headers: ['Sr', 'Job order', 'Container', 'Size', 'Type', 'Vessel / voyage', 'Terminal', 'Discharge date', 'Days at port', 'Line', 'Customer', 'CFS', 'BL type'], rows: out,
          tones: src.map((r) => (dd(r) > y.redDays ? 'red' : dd(r) === y.redDays ? 'amber' : undefined)), totals: ['Total', '', `${out.length} boxes`, '', '', '', '', '', '', '', '', '', `${sum(src.map((r) => teu(r.c.size)))} TEU`] }
      }
      case 'r06': {
        const all = y.inCfs.filter(keep).sort((a, b) => age(b) - age(a))
        const fdl = (r: YardRow) => y.fd(r)?.left ?? 99
        const src = all.filter((r) => chip === 'long' ? age(r) > y.longDays : chip === 'free' ? fdl(r) >= 0 && fdl(r) <= y.alertDays : true)
        const paid = (r: YardRow) => { const l = invOf(r.jo.id); if (!l.length) return 'No'; const due = sum(l.map((i) => invoiceDue(i, credits))); return due < 0.5 ? 'Yes' : due < sum(l.map((i) => i.total)) ? 'Part' : 'No' }
        const out = src.map((r, i) => [i + 1, r.jo.customer_name, r.c.container_no, sz(r.c.size), r.c.ctype, teu(r.c.size), r.jo.jo_type, r.jo.partner_code, fmtDate(r.c.cfs_in_date), age(r), Math.max(0, fdl(r) === 99 ? 0 : fdl(r)), r.c.customs_status ?? (r.c.rms ? 'RMS' : r.c.scan_done ? 'Scan' : 'Pending'), ...(money ? [invOf(r.jo.id).length ? 'Yes' : 'No', paid(r)] : [])] as Cell[])
        return { headers: ['Sr', 'Party', 'Container', 'Size', 'Type', 'TEU', 'BL type', 'CFS', 'Gate in (CFS IN)', 'Ageing days', 'Free days left', 'Customs', ...(money ? ['Invoiced', 'Paid'] : [])], rows: out,
          tones: src.map((r) => (age(r) > y.longDays ? 'red' : fdl(r) <= y.alertDays ? 'amber' : undefined)), totals: ['Total', '', `${out.length} boxes`, '', '', col(out, 5), ...Array(money ? 8 : 6).fill('')],
          chips: [{ key: 'all', label: 'All', n: all.length }, { key: 'long', label: `Over ${y.longDays} days`, n: all.filter((r) => age(r) > y.longDays).length }, { key: 'free', label: 'Free days ending', n: all.filter((r) => fdl(r) >= 0 && fdl(r) <= y.alertDays).length }] }
      }
      case 'r07': {
        const m = new Map<string, number[]>()
        y.inCfs.filter(keep).forEach((r) => { const e = m.get(r.jo.customer_name ?? '') ?? [0, 0, 0, 0]; const big = sz(r.c.size) === 20 ? 0 : 1; e[big]++; if (age(r) > y.longDays) e[2 + big]++; m.set(r.jo.customer_name ?? '', e) })
        const out = [...m.entries()].sort().map(([c, v], i) => [i + 1, c, v[0], v[1], v[2], v[3], v[0] + v[1], v[0] + v[1] * 2] as Cell[])
        return { headers: ['Sr', 'Customer', 'In CFS 20', 'In CFS 40', `Over ${y.longDays} days 20`, `Over ${y.longDays} days 40`, 'Total', 'Total TEU'], rows: out, tones: out.map((r) => ((r[4] as number) + (r[5] as number) > 0 ? 'amber' : undefined)),
          totals: ['', 'Total', col(out, 2), col(out, 3), col(out, 4), col(out, 5), col(out, 6), col(out, 7)] }
      }
      case 'r08': {
        const src = rows.filter((r) => r.c.cfs_out_date && inRange(r.c.cfs_out_date, from, to)).sort((a, b) => (a.c.cfs_out_date ?? '').localeCompare(b.c.cfs_out_date ?? ''))
        const stay = (r: YardRow) => (daysBetween(r.c.cfs_in_date, r.c.cfs_out_date) ?? 0) + 1
        const out = src.map((r) => [r.jo.jo_no, r.jo.bl_no ?? r.jo.edi_ref, r.jo.customer_name, r.c.container_no, r.c.size, fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), stay(r), nocs.rows.filter((n) => n.job_order_id === r.jo.id && !n.cancelled_at).map((n) => n.noc_no).join(', '), (r.c.delivery_type ?? r.jo.delivery_type) === 'destuff' ? 'Dock destuff (loose)' : 'Factory destuff (loaded)', ...(money ? [invOf(r.jo.id).map((i) => i.invoice_no).join(', ')] : []), r.jo.delivery === 'partial' ? 'Lots' : 'Full'] as Cell[])
        return { headers: ['Job order', 'BL no.', 'Customer', 'Container', 'Size', 'CFS IN', 'CFS OUT', 'Days stayed', 'NOC for gate pass', 'Delivery mode', ...(money ? ['Invoice'] : []), 'Delivery'], rows: out,
          tones: src.map((r) => (money && !invOf(r.jo.id).length ? 'red' : undefined)), totals: ['Total', '', '', `${out.length} boxes`, '', '', 'Average', src.length ? Math.round(sum(src.map(stay)) / src.length) : 0, '', '', ...(money ? [''] : []), ''] }
      }
      case 'r09': {
        const all = rows.filter((r) => (r.c.delivery_type ?? r.jo.delivery_type) === 'destuff' && r.c.cfs_in_date).filter((r) => !from && !to ? true : inRange(r.c.cfs_in_date, from, to)).sort((a, b) => (a.jo.do_validity ?? '9').localeCompare(b.jo.do_validity ?? '9'))
        const moved = (r: YardRow) => !!r.c.empty_date
        const src = all.filter((r) => chip === 'moved' ? moved(r) : chip === 'not' ? !moved(r) : true)
        const toEnd = (r: YardRow) => (r.jo.do_validity ? daysBetween(t, r.jo.do_validity) : null)
        const out = src.map((r) => [r.c.container_no, r.jo.line, sz(r.c.size), r.c.ctype, fmtDate(r.jo.do_validity), fmtDate(r.c.cfs_in_date), fmtDate(r.c.cfs_out_date), fmtDate(r.c.empty_date), r.c.empty_depot, r.c.empty_ref, moved(r) ? 'Moved' : 'Not moved', toEnd(r)] as Cell[])
        return { headers: ['Container', 'Shipping line', 'Size', 'Type', 'DO validity', 'Destuff date (CFS IN)', 'Empty CFS OUT', 'Depot gate in', 'Depot', 'EIR no.', 'Status', 'Days to DO end'], rows: out,
          tones: src.map((r) => (!moved(r) && (toEnd(r) ?? 99) <= 2 ? 'red' : undefined)),
          chips: [{ key: 'all', label: 'All', n: all.length }, { key: 'not', label: 'Not moved', n: all.filter((r) => !moved(r)).length }, { key: 'moved', label: 'Moved', n: all.filter(moved).length }] }
      }
      case 'r10': {
        const src = rows.filter((r) => r.jo.jo_type === 'Enbloc' && (!from && !to ? true : inRange(r.jo.created_at, from, to))).sort((a, b) => a.jo.created_at.localeCompare(b.jo.created_at))
        const out = src.map((r, i) => [i + 1, r.jo.line, fmtDate(r.jo.created_at), fmtDate(r.jo.mailed_at), r.jo.bl_no || r.jo.edi_ref, r.jo.consignee, r.c.container_no, sz(r.c.size), r.c.ctype, [r.jo.vessel, r.jo.voyage].filter(Boolean).join(' / '), r.jo.port_of_discharge, fmtDate(r.jo.eta), fmtDate(r.c.port_in_date), fmtDate(r.c.cfs_in_date), fmtDate(r.jo.do_validity), (r.c.delivery_type ?? r.jo.delivery_type) === 'destuff' ? 'Dock' : 'Factory', r.c.cfs_in_date ? age(r) : '', fmtDate(r.c.cfs_out_date), r.jo.cargo_desc, (r.c as unknown as { dsr_remark?: string }).dsr_remark ?? ''] as Cell[])
        return { headers: ['Sr', 'Shipping line', 'Mail received', 'Mail sent to CFS', 'M.BL', 'Consignee', 'Container', 'Size', 'Type', 'Vessel / voyage', 'Terminal', 'ETA', 'Port in', 'CFS IN', 'DO expiry', 'Factory / dock', 'Ageing days', 'CFS OUT', 'Commodity', 'Remark'], rows: out,
          totals: ['Total', '', '', '', '', '', `${out.length} boxes`, ...Array(13).fill('')], note: line ? undefined : 'Pick the shipping line in the filters; the DMR is shared with the line.' }
      }
      case 'r11': {
        if (!cust) return { headers: ['Line'], rows: [], note: 'Pick a customer (RKS, Kinetic or any) for the receiving report.' }
        const src = rows.filter((r) => (!from && !to ? true : inRange(r.jo.eta ?? r.jo.created_at, from, to))).sort((a, b) => (a.jo.line ?? '').localeCompare(b.jo.line ?? '') || (a.jo.eta ?? '').localeCompare(b.jo.eta ?? ''))
        const out = src.map((r) => [r.jo.line, r.jo.bl_no ?? r.jo.edi_ref, r.c.container_no, sz(r.c.size), r.c.ctype, [r.jo.vessel, r.jo.voyage].filter(Boolean).join(' / '), fmtDate(r.jo.eta), fmtDate(r.c.port_in_date), fmtDate(r.c.cfs_in_date), (r.c.delivery_type ?? r.jo.delivery_type) === 'destuff' ? 'Dock' : 'Factory', r.c.cfs_in_date ? (daysBetween(r.c.cfs_in_date, r.c.cfs_out_date ?? t) ?? 0) + 1 : '', fmtDate(r.c.cfs_out_date), r.jo.partner_code] as Cell[])
        return { headers: ['Line', 'BL no.', 'Container', 'Size', 'Type', 'Vessel / voyage', 'ETA', 'Port in', 'CFS IN', 'Factory / dock', 'Ageing days', 'CFS OUT', 'CFS'], rows: out, totals: ['Total', '', `${out.length} boxes`, ...Array(10).fill('')] }
      }
      case 'r12': {
        const jos = [...new Map(rows.filter((r) => r.c.cfs_in_date && !invOf(r.jo.id).length).map((r) => [r.jo.id, r.jo])).values()]
        const boxes = (id: string) => rows.filter((r) => r.jo.id === id)
        const first = (id: string) => boxes(id).map((r) => r.c.cfs_in_date ?? '9').sort()[0]
        const out0 = jos.map((j) => { const b = boxes(j.id); const out = b.every((r) => r.c.cfs_out_date); return { j, out, row: [j.jo_no, j.bl_no ?? j.edi_ref, j.customer_name, b.length, fmtDate(first(j.id)), out ? 'Out' : 'In CFS', out ? fmtDate(b.map((r) => r.c.cfs_out_date ?? '').sort().at(-1)) : '', (daysBetween(first(j.id), t) ?? 0) + 1, b.every((r) => r.c.customs_status === 'Cleared' || r.c.rms) ? 'Done' : 'Pending', inv.rows.some((i) => i.job_order_id === j.id && i.status === 'draft') ? 'Draft' : 'None', j.partner_code] as Cell[] } })
          .filter((x) => chip === 'out' ? x.out : chip === 'in' ? !x.out : true).sort((a, b) => (b.row[7] as number) - (a.row[7] as number))
        return { headers: ['Job order', 'BL no.', 'Customer', 'Containers', 'First CFS IN', 'Stage', 'CFS OUT', 'Days since in', 'Customs', 'Invoice', 'CFS'], rows: out0.map((x) => x.row), tones: out0.map((x) => (x.out ? 'red' : undefined)),
          totals: ['Total', '', `${out0.length} job orders`, col(out0.map((x) => x.row), 3), ...Array(7).fill('')],
          chips: [{ key: 'all', label: 'All', n: jos.length }, { key: 'in', label: 'In CFS', n: jos.filter((j) => !boxes(j.id).every((r) => r.c.cfs_out_date)).length }, { key: 'out', label: 'Out, not billed', n: jos.filter((j) => boxes(j.id).every((r) => r.c.cfs_out_date)).length }] }
      }
      case 'r13': {
        const asOn = to || t
        const m = new Map<string, { n: number; b: number[]; last: string }>()
        issued.filter((i) => (!cust || i.customer_name === cust) && invoiceDue(i, credits) >= SMALL && i.invoice_date <= asOn).forEach((i) => { const e = m.get(i.customer_name) ?? { n: 0, b: [0, 0, 0, 0], last: '' }; e.n++; e.b[bucket(daysBetween(i.invoice_date, asOn) ?? 0)] += invoiceDue(i, credits); m.set(i.customer_name, e) })
        issued.forEach((i) => { const e = m.get(i.customer_name); if (e && i.paid_on && i.paid_on > e.last) e.last = i.paid_on })
        let out = [...m.entries()].map(([c, e]) => [c, e.n, e.b[0], e.b[1], e.b[2], e.b[3], sum(e.b), e.b[1] + e.b[2] + e.b[3], fmtDate(e.last)] as Cell[]).sort((a, b) => (b[6] as number) - (a[6] as number))
        const all = out.length
        if (chip === 'over') out = out.filter((r) => (r[7] as number) > 0); if (chip === 'ninety') out = out.filter((r) => (r[5] as number) > 0)
        return { headers: ['Customer', 'Open invoices', '0-30 days', '31-60', '61-90', 'Over 90', 'Total due', 'Over 30 days', 'Last receipt'], rows: out, money: [2, 3, 4, 5, 6, 7],
          tones: out.map((r) => ((r[5] as number) > 0 ? 'red' : (r[7] as number) > 0 ? 'amber' : undefined)), totals: ['Total', col(out, 1), ...[2, 3, 4, 5, 6, 7].map((i) => col(out, i)), ''],
          note: 'From the invoices in this app until Zoho Books is connected for Fedrex; then from Zoho balances. "To" date is the as-on date.',
          chips: [{ key: 'all', label: 'All', n: all }, { key: 'over', label: 'Overdue (over 30 days)', n: [...m.values()].filter((e) => e.b[1] + e.b[2] + e.b[3] > 0).length }, { key: 'ninety', label: 'Over 90 days', n: [...m.values()].filter((e) => e.b[3] > 0).length }] }
      }
      case 'r14': {
        const asOn = to || t
        const m = new Map<string, { n: number; old: string; b: number[] }>()
        bills.rows.filter((b) => cfsOk(b.partner_code) && billDue(b) >= SMALL && b.bill_date <= asOn).forEach((b) => { const due = b.due_date ?? b.bill_date; const e = m.get(b.vendor_name) ?? { n: 0, old: '9999', b: [0, 0, 0, 0] }; e.n++; if (due < e.old) e.old = due; e.b[bucket(Math.max(0, daysBetween(due, asOn) ?? 0))] += billDue(b); m.set(b.vendor_name, e) })
        let out = [...m.entries()].map(([v, e]) => [v, e.n, e.old, e.b[0], e.b[1], e.b[2], e.b[3], sum(e.b)] as Cell[]).sort((a, b) => String(a[2]).localeCompare(String(b[2])))
        const all = out.length
        const week = (d: string) => { const x = daysBetween(asOn, d) ?? 99; return x >= 0 && x <= 7 }
        if (chip === 'week') out = out.filter((r) => week(String(r[2]))); if (chip === 'over') out = out.filter((r) => String(r[2]) < asOn)
        return { headers: ['Vendor', 'Open bills', 'Oldest due date', '0-30 days', '31-60', '61-90', 'Over 90', 'Total payable'], rows: out.map((r) => r.map((c, i) => (i === 2 ? fmtDate(c as string) : c))), money: [3, 4, 5, 6, 7],
          tones: out.map((r) => (String(r[2]) < asOn ? 'red' : week(String(r[2])) ? 'amber' : undefined)), totals: ['Total', col(out, 1), '', ...[3, 4, 5, 6, 7].map((i) => col(out, i))],
          note: 'From the purchase bills in this app until Zoho Books is connected for Fedrex.',
          chips: [{ key: 'all', label: 'All', n: all }, { key: 'week', label: 'Due this week', n: [...m.values()].filter((e) => week(e.old)).length }, { key: 'over', label: 'Overdue', n: [...m.values()].filter((e) => e.old < asOn).length }] }
      }
      case 'r15': {
        const per = (at: string | null | undefined) => { if (!at) return ''; const d = istDay(at); const yy = d.slice(0, 4); const mm = Number(d.slice(5, 7)); if (view === 'year') return mm >= 4 ? `FY ${yy}-${String(Number(yy) + 1).slice(2)}` : `FY ${Number(yy) - 1}-${yy.slice(2)}`; if (view === 'quarter') { const fq = Math.floor(((mm + 8) % 12) / 3) + 1; const fy = mm >= 4 ? Number(yy) : Number(yy) - 1; return `Q${fq} FY ${fy}-${String(fy + 1).slice(2)}` } return d.slice(0, 7) }
        const m = new Map<string, { jos: Set<string>; n: number; teu: number; c20: number; c40: number; kg: number; inN: number; outN: number; billed: number; rec: number; due: number }>()
        const get = (c: string, p: string) => { const key = `${c}|${p}`; const e = m.get(key) ?? { jos: new Set<string>(), n: 0, teu: 0, c20: 0, c40: 0, kg: 0, inN: 0, outN: 0, billed: 0, rec: 0, due: 0 }; m.set(key, e); return e }
        rows.forEach((r) => { const p = per(r.jo.created_at); const e = get(r.jo.customer_name ?? '', p); e.jos.add(r.jo.id); e.n++; e.teu += teu(r.c.size); if (sz(r.c.size) === 20) e.c20++; else e.c40++; e.kg += r.c.weight ?? 0
          if (r.c.cfs_in_date) get(r.jo.customer_name ?? '', per(r.c.cfs_in_date)).inN++; if (r.c.cfs_out_date) get(r.jo.customer_name ?? '', per(r.c.cfs_out_date)).outN++ })
        if (money) issued.filter((i) => !cust || i.customer_name === cust).forEach((i) => { const e = get(i.customer_name, per(i.invoice_date)); e.billed += i.subtotal; e.rec += i.paid_amount; e.due += invoiceDue(i, credits) })
        if (money) notes.filter((n) => n.status === 'approved' && n.invoice_id).forEach((n) => { const i = issued.find((x) => x.id === n.invoice_id); if (i && (!cust || i.customer_name === cust)) get(i.customer_name, per(n.note_date)).billed += (n.kind === 'credit' ? -1 : 1) * Number(n.amount ?? 0) })
        const out = [...m.entries()].filter(([key]) => !key.endsWith('|')).sort().map(([key, e]) => { const [c, p] = key.split('|'); return [c, p, e.jos.size, e.n, e.teu, e.c20, e.c40, Math.round(e.kg / 100) / 10, e.inN, e.outN, ...(money ? [e.billed, e.rec, e.due] : [])] as Cell[] })
        return { headers: ['Customer', 'Period', 'Job orders', 'Containers', 'TEU', "20'", "40'", 'Weight (t)', 'CFS IN', 'CFS OUT', ...(money ? ['Billed (taxable)', 'Received', 'Outstanding'] : [])], rows: out, money: [10, 11, 12],
          totals: ['Total', '', col(out, 2), col(out, 3), col(out, 4), col(out, 5), col(out, 6), Math.round(sum(out.map((r) => r[7])) * 10) / 10, col(out, 8), col(out, 9), ...(money ? [col(out, 10), col(out, 11), col(out, 12)] : [])] }
      }
      case 'r16': {
        const src = inv.rows.filter((i) => i.status !== 'draft' || chip === 'draft' || chip === 'all').filter((i) => cfsOk(i.partner_code) && inRange(i.invoice_date, from, to) && (!cust || i.customer_name === cust))
          .filter((i) => chip === 'all' || i.status === chip).sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.invoice_no.localeCompare(b.invoice_no))
        const joNo = (id: string | null) => y.list.find((j) => j.id === id)?.jo_no ?? ''
        const out = src.map((i) => [i.invoice_no, fmtDate(i.invoice_date), i.partner_code, i.customer_name, i.place_of_supply, joNo(i.job_order_id), i.subtotal, i.cgst, i.sgst, i.igst, i.total, i.status === 'issued' ? 'Issued' : i.status === 'cancelled' ? 'Cancelled' : 'Draft'] as Cell[])
        // approved credit notes take away, debit notes add, on the day of the note
        if (chip === 'all' || chip === 'notes') notes.filter((n) => n.status === 'approved' && n.invoice_id && inRange(n.note_date, from, to)).forEach((n) => { const i = inv.rows.find((x) => x.id === n.invoice_id); if (!i || i.status !== 'issued' || !cfsOk(i.partner_code) || (cust && i.customer_name !== cust)) return
          const s = n.kind === 'credit' ? -1 : 1; const g = Number(n.gst ?? 0); const old = !(n.cgst || n.sgst || n.igst); const c = old ? (i.igst ? 0 : g / 2) : Number(n.cgst ?? 0); const sg = old ? (i.igst ? 0 : g / 2) : Number(n.sgst ?? 0); const ig = old ? (i.igst ? g : 0) : Number(n.igst ?? 0)
          out.push([n.note_no, fmtDate(n.note_date), i.partner_code, i.customer_name, i.place_of_supply, `against ${i.invoice_no}`, s * Number(n.amount ?? 0), s * c, s * sg, s * ig, s * noteTotal(n), n.kind === 'credit' ? 'Credit note' : 'Debit note']) })
        const live = out.filter((r) => r[11] !== 'Cancelled' && (r[11] !== 'Draft' || chip === 'draft')) // a proforma is no sale yet
        return { headers: ['Invoice no.', 'Date', 'CFS', 'Bill to', 'State', 'Job order', 'Taxable', 'CGST', 'SGST', 'IGST', 'Total', 'Status'], rows: out, money: [6, 7, 8, 9, 10],
          tones: out.map((r) => (r[11] === 'Cancelled' ? 'amber' : undefined)), totals: [chip === 'draft' ? 'Total of the proformas' : 'Total (proformas and cancelled left out)', '', '', '', '', '', ...[6, 7, 8, 9, 10].map((i) => col(live, i)), ''],
          chips: [{ key: 'all', label: 'All', n: inv.rows.length }, { key: 'issued', label: 'Issued', n: inv.rows.filter((i) => i.status === 'issued').length }, { key: 'draft', label: 'Draft', n: inv.rows.filter((i) => i.status === 'draft').length }, { key: 'cancelled', label: 'Cancelled', n: inv.rows.filter((i) => i.status === 'cancelled').length }, { key: 'notes', label: 'Credit and debit notes', n: notes.filter((n) => n.status === 'approved' && n.invoice_id).length }] }
      }
    }
  }, [k, y, from, to, cust, line, type, chip, view, inv.rows, bills.rows, nocs.rows, money, notes, credits]) // eslint-disable-line react-hooks/exhaustive-deps

  const label = KEYS.find(([key]) => key === k)?.[1] ?? ''
  // Excel gets the figure itself, the screen and the PDF show it with commas and paise
  const show = (c: Cell, j: number) => (typeof c === 'number' && rep.money?.includes(j) ? inr(c) : c ?? '')
  const exp = rep.totals ? [...rep.rows, rep.totals] : rep.rows
  return (
    <>
      <PageHeader title="Reports" subtitle="Excel and PDF hold exactly the rows on screen."
        actions={<ExportBar name={label} headers={rep.headers} rows={exp} money={rep.money ?? []} />} />
      <ErrorLine msg={y.error ?? inv.error ?? bills.error} />
      <Card className="mb-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Lab label="Report"><Select value={k} onChange={(e) => setK(e.target.value)}>{GROUPS.map(([g, keys]) => { const opts = allowed.filter(([key]) => (keys as readonly string[]).includes(key)); return opts.length ? <optgroup key={g} label={g}>{opts.map(([key, l]) => <option key={key} value={key}>{l}</option>)}</optgroup> : null })}</Select></Lab>
          <Lab label={k === 'r13' || k === 'r14' ? 'From (not used)' : 'From'}><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Lab>
          <Lab label={k === 'r13' || k === 'r14' ? 'As on' : 'To'}><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Lab>
          <Lab label={k === 'r11' ? 'Customer (required)' : 'Customer'}><Pick noun="customer" none="All" value={cust} onChange={setCust} opts={custs.map((c) => ({ id: c, name: c }))} /></Lab>
          <Lab label="Shipping line"><Pick noun="shipping line" none="All" value={line} onChange={setLine} opts={lines.map((l) => ({ id: l, name: l }))} /></Lab>
          {k === 'r15' ? <Lab label="View"><Select value={view} onChange={(e) => setView(e.target.value as typeof view)}><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option></Select></Lab>
            : <Lab label="BL type"><Select value={type} onChange={(e) => setType(e.target.value)}><option value="">All</option><option>Enbloc</option><option>DPD</option><option>Non-DPD</option></Select></Lab>}
        </div>
      </Card>
      {rep.chips && <Pills value={chip} onChange={setChip} items={rep.chips} />}
      {rep.note && <Note>{rep.note}</Note>}
      <div className="fx-card overflow-x-auto rounded-[16px] border border-line bg-card shadow-card">
        <table className="cfs-table w-full min-w-[640px] text-[13.5px]">
          <thead className="sticky top-0 bg-card"><tr className="border-b border-line text-left text-[11.5px] uppercase tracking-[0.06em] text-mut">{rep.headers.map((h) => <th key={h} className="whitespace-nowrap px-4 py-3 font-semibold">{h}</th>)}</tr></thead>
          <tbody>
            {rep.rows.map((r, i) => <tr key={i} className={`border-b border-line last:border-0 ${rep.tones?.[i] === 'red' ? 'bg-ers/50' : rep.tones?.[i] === 'amber' ? 'bg-was/50' : ''}`}>{r.map((c, j) => <td key={j} className={`whitespace-nowrap px-4 py-2.5 ${typeof c === 'number' ? 'text-right tabular-nums' : ''}`}>{show(c, j)}</td>)}</tr>)}
            {!rep.rows.length && <tr><td className="px-4 py-6 text-mut" colSpan={rep.headers.length}>No rows for these filters.</td></tr>}
            {rep.totals && rep.rows.length > 0 && <tr className="border-t-2 border-line bg-hov font-semibold">{rep.totals.map((c, j) => <td key={j} className={`whitespace-nowrap px-4 py-2.5 ${typeof c === 'number' ? 'text-right tabular-nums' : ''}`}>{show(c, j)}</td>)}</tr>}
          </tbody>
        </table>
      </div>
      {rep.tones?.some(Boolean) && <p className="mt-2 text-[12.5px] text-mut">Red rows are past the limit set in Settings; amber rows are getting close.</p>}
    </>
  )
}
