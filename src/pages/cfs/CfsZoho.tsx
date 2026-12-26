import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Card, Chip, ErrorLine, Input, Lab, Note, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { fmtDT, todayIso, useCfsTenant, useConfig, useRows } from '../../lib/cfs/core'
import { exportRefusal } from '../../lib/exportLog'
import { downloadCsv } from '../../lib/csv'
import { ZOHO_BILL, ZOHO_CREDIT, ZOHO_INVOICE, zohoBills, zohoCredits, zohoInvoices, type ZBill, type ZInv, type ZLine } from '../../lib/cfs/zohoExport'

type R = Record<string, unknown>
/** Zoho for Fedrex: the live link is not connected; until then the same documents go across as files for Zoho's own Import. */
export function CfsZohoPanel() {
  const tenant = useCfsTenant(); const cfg = useConfig(); const can = useCan()
  const log = useRows<{ id: string; at: string; entity: string; action: string; detail: string | null }>('cfs_sync_log', { order: 'at', limit: 20 })
  const t = todayIso(); const [from, setFrom] = useState(`${t.slice(0, 7)}-01`); const [to, setTo] = useState(t); const [busy, setBusy] = useState(''); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null)
  const page = async (table: string, sel: string, f: (q: any) => any): Promise<R[]> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const out: R[] = []
    for (let i = 0; ; i += 1000) { const { data, error } = await f(supabase.from(table).select(sel).eq('tenant_id', tenant)).order('id').range(i, i + 999); if (error) throw new Error(error.message); out.push(...(data as R[])); if (data.length < 1000) return out }
  }
  const linesOf = async (table: string, key: string, ids: string[]) => { const m = new Map<string, ZLine[]>(); for (let i = 0; i < ids.length; i += 100) for (const l of await page(table, '*', (q) => q.in(key, ids.slice(i, i + 100)))) m.set(String(l[key]), [...(m.get(String(l[key])) ?? []), l as unknown as ZLine]); m.forEach((v) => v.sort((a, b) => Number((a as unknown as R).sr ?? 0) - Number((b as unknown as R).sr ?? 0))); return m }
  const make = async (what: 'invoices' | 'credits' | 'bills') => {
    setBusy(what); setErr(null); setMsg(null)
    try {
      const jos = new Map((await page('cfs_job_orders', 'id, jo_no', (q) => q)).map((j) => [String(j.id), String(j.jo_no)])); const jn = (r: R) => (r.job_order_id ? jos.get(String(r.job_order_id)) ?? null : null)
      let head: string[] = ZOHO_INVOICE; let rows: (string | number)[][] = []; let n = 0
      if (what === 'invoices') {
        const inv = await page('cfs_invoices', '*', (q) => q.eq('status', 'issued').gte('invoice_date', from).lte('invoice_date', to)); const l = await linesOf('cfs_invoice_lines', 'invoice_id', inv.map((i) => String(i.id)))
        n = inv.length; rows = zohoInvoices(inv.sort((a, b) => String(a.invoice_no).localeCompare(String(b.invoice_no))).map((i) => ({ inv: { ...(i as unknown as ZInv), jo_no: jn(i) }, lines: l.get(String(i.id)) ?? [] })))
      } else if (what === 'credits') {
        const nt = await page('cfs_notes', '*', (q) => q.eq('status', 'approved').eq('kind', 'credit').gte('note_date', from).lte('note_date', to)); const ids = [...new Set(nt.map((x) => String(x.invoice_id)))]
        const inv = new Map<string, ZInv>(); for (let i = 0; i < ids.length; i += 100) for (const x of await page('cfs_invoices', '*', (q) => q.in('id', ids.slice(i, i + 100)))) inv.set(String(x.id), x as unknown as ZInv)
        const l = await linesOf('cfs_note_lines', 'note_id', nt.map((x) => String(x.id)))
        head = ZOHO_CREDIT; n = nt.length; rows = zohoCredits(nt.filter((x) => inv.has(String(x.invoice_id))).map((x) => ({ note_no: String(x.note_no), note_date: String(x.note_date), reason: (x.reason as string | null) ?? null, inv: inv.get(String(x.invoice_id))!, lines: l.get(String(x.id)) ?? [{ description: String(x.reason ?? 'Credit'), sac: '996711', qty: 1, rate: Number(x.amount), amount: Number(x.amount), gst_rate: Number(x.amount) ? Math.round((Number(x.gst ?? 0) / Number(x.amount)) * 100) : 0 }] })))
      } else {
        const b = await page('cfs_bills', '*', (q) => q.eq('status', 'approved').gte('bill_date', from).lte('bill_date', to)); const v = new Map((await page('cfs_vendors', 'id, gstin', (q) => q)).map((x) => [String(x.id), (x.gstin as string | null) ?? null])); const l = await linesOf('cfs_bill_lines', 'bill_id', b.map((x) => String(x.id)))
        head = ZOHO_BILL; n = b.length; rows = zohoBills(b.map((x) => ({ bill: { ...(x as unknown as ZBill), gst_mode: String(x.gst_mode ?? 'intra'), vendor_gstin: v.get(String(x.vendor_id)) ?? null, jo_no: jn(x) }, lines: l.get(String(x.id)) ?? [{ description: String(x.description ?? 'CFS charges'), sac: '996711', qty: 1, rate: Number(x.subtotal), amount: Number(x.subtotal), gst_rate: Number(x.subtotal) ? Math.round((Number(x.gst) / Number(x.subtotal)) * 100) : 0 }] })))
      }
      if (!rows.length) setMsg('Nothing between these dates.'); else {
        // a file without its amounts would go into Zoho wrong: all of it or nothing
        const no = await exportRefusal(head); if (no) { setErr(no); return }
        await downloadCsv(`zoho-${what}-${from}-to-${to}.csv`, rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))); setMsg(`${n} ${what === 'credits' ? 'credit notes' : what} in the file. In Zoho Books use Import on the same page; they come in as drafts.`) }
    } catch (e) { setErr(e instanceof Error ? e.message : 'The file could not be made.') } finally { setBusy('') }
  }
  return (
    <div className="space-y-5">
      <Note tone="amber">Zoho Books is not connected for Fedrex yet. Ameya connects it on the server. Until then use the files below.</Note>
      <Card title="Files for Zoho Books">
        <ErrorLine msg={err} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Lab label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Lab><Lab label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Lab></div>
        <div className="mt-4 flex flex-wrap gap-2">{([['invoices', 'Sales invoices', 'cfs.invoices.view'], ['credits', 'Credit notes', 'cfs.invoices.view'], ['bills', 'Purchase bills', 'cfs.bills.view']] as const).filter((x) => can(x[2])).map(([k, l]) => <Button key={k} variant="secondary" disabled={!!busy} onClick={() => void make(k)}>{busy === k ? 'Making…' : l}</Button>)}</div>
        {msg && <p className="mt-3 text-[13px] text-mut">{msg}</p>}
      </Card>
      <Card title="Connection"><p className="text-[13.5px]">{cfg.map.zoho_plan || 'Zoho Books'} <Chip tone={cfg.map.zoho_switch === 'on' ? 'green' : 'gray'}>{cfg.map.zoho_switch === 'on' ? 'On' : 'Not connected'}</Chip></p></Card>
      <Card title="Sync log" pad={false}><Table head={['When', 'What', 'Action', 'Detail']} empty="No sync yet.">{log.rows.map((l) => <Tr key={l.id}><Td>{fmtDT(l.at)}</Td><Td>{l.entity}</Td><Td>{l.action}</Td><Td className="whitespace-normal">{l.detail}</Td></Tr>)}</Table></Card>
    </div>
  )
}
