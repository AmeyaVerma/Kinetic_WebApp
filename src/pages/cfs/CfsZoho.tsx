import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Card, Chip, ErrorLine, Input, Lab, Note, Select, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { fmtDT, todayIso, useCfsTenant, useRows } from '../../lib/cfs/core'
import { exportRefusal } from '../../lib/exportLog'
import { downloadCsv } from '../../lib/csv'
import { zohoFunctionError } from '../../lib/zohoErrors'
import { useCurrentUser } from '../../store/useAuthStore'
import { ZOHO_BILL, ZOHO_CREDIT, ZOHO_INVOICE, zohoBills, zohoCredits, zohoInvoices, type ZBill, type ZInv, type ZLine } from '../../lib/cfs/zohoExport'

type R = Record<string, unknown>
interface Feed { connected: boolean; last_ok_at: string | null; error: string | null }
interface Reply { connected?: boolean; organisation?: string; message?: string; choose?: { id: string; name: string }[] }
/** One step, as at RKS: the three values go to the Zoho function, which keeps them in the server's vault. They are never stored or shown here. */
function ConnectZoho({ feed, onDone }: { feed: Feed | null; onDone: () => void }) {
  const admin = useCurrentUser()?.role === 'admin'; const none = { client_id: '', client_secret: '', grant_code: '', dc: 'in', org_id: '' }
  const [f, setF] = useState(none); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [orgs, setOrgs] = useState<{ id: string; name: string }[]>([])
  const connect = async () => {
    setBusy(true); setErr(null); setMsg(null)
    const { data, error } = await supabase.functions.invoke('zoho-invoice', { body: { action: 'connect', ...f } }); setBusy(false)
    if (error) { setErr(await zohoFunctionError(error)); return }
    const r = data as Reply
    if (r.choose?.length) { setOrgs(r.choose); setF((p) => ({ ...p, grant_code: '', org_id: r.choose![0].id })); setMsg('Zoho lists more than one organisation. Pick Fedrex Terminals, make a new code in Zoho and press Connect again.'); return }
    if (r.connected) { setF(none); setOrgs([]); setOpen(false); setMsg(`Connected to ${r.organisation ?? 'Zoho'}. The bank lines come to the Bank page within about ten minutes.`) } else setErr(r.message ?? 'Zoho did not connect.')
    onDone()
  }
  const box = (k: 'client_id' | 'client_secret' | 'grant_code', l: string) => <Lab label={l}><Input type={k === 'client_id' ? 'text' : 'password'} autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.trim() })} /></Lab>
  return (
    <Card title="Zoho Books" right={feed ? <Chip tone={feed.connected ? 'green' : 'amber'}>{feed.connected ? 'Connected' : 'Not connected'}</Chip> : undefined}>
      <ErrorLine msg={err} />
      {msg && <Note tone="blue">{msg}</Note>}
      <p className="text-[13.5px]">{feed?.connected ? `The bank lines come from Zoho by themselves.${feed.last_ok_at ? ` Last read ${fmtDT(feed.last_ok_at)}.` : ''}` : 'Once connected, the bank lines come from Zoho by themselves. Nothing is uploaded and nothing is written to Zoho.'}</p>
      {feed?.error && <Note tone="amber">The last bank read failed: {feed.error}</Note>}
      {!admin ? !feed?.connected && <p className="mt-2 text-[13px] text-mut">An Admin connects it here.</p> : feed?.connected && !open ? <Button className="mt-3" size="sm" variant="secondary" onClick={() => setOpen(true)}>Connect again</Button> : (
        <div className="mt-4 space-y-3 border-t border-line pt-4">
          <ol className="list-decimal space-y-1 pl-5 text-[13px] text-mut"><li>Sign in to Zoho with the login that opens the Fedrex books, then open api-console.zoho.in.</li><li>Self Client, Generate Code: scope <span className="font-mono text-ink">ZohoBooks.fullaccess.all</span>, time 10 minutes.</li><li>Paste the three values here and press Connect within the 10 minutes.</li></ol>
          <div className="grid gap-4 sm:grid-cols-2">{box('client_id', 'Client ID')}{box('client_secret', 'Client secret')}{box('grant_code', 'Code')}
            <Lab label="Data centre"><Select value={f.dc} onChange={(e) => setF({ ...f, dc: e.target.value })}><option value="in">India (zoho.in)</option><option value="com">zoho.com</option></Select></Lab>
            {orgs.length > 0 && <Lab label="Organisation"><Select value={f.org_id} onChange={(e) => setF({ ...f, org_id: e.target.value })}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select></Lab>}</div>
          <Button disabled={busy || !f.client_id || !f.client_secret || !f.grant_code} onClick={() => void connect()}>{busy ? 'Connecting…' : 'Connect'}</Button>
        </div>)}
    </Card>
  )
}

/** Zoho for Fedrex: connected once by an Admin, then the bank lines come by themselves. Invoices and bills still go across as files for Zoho's own Import. */
export function CfsZohoPanel() {
  const tenant = useCfsTenant(); const can = useCan()
  const [feed, setFeed] = useState<Feed | null>(null); const readFeed = useCallback(async () => { const { data } = await supabase.rpc('cfs_bank_feed_info'); setFeed((data as Feed | null) ?? null) }, [])
  useEffect(() => { void readFeed() }, [readFeed])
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
      <ConnectZoho feed={feed} onDone={() => void readFeed()} />
      <Card title="Invoices and bills for Zoho Books">
        <p className="mb-3 text-[13px] text-mut">These go across as files for now: Import in Zoho Books on the same page.</p>
        <ErrorLine msg={err} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Lab label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Lab><Lab label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Lab></div>
        <div className="mt-4 flex flex-wrap gap-2">{([['invoices', 'Sales invoices', 'cfs.invoices.view'], ['credits', 'Credit notes', 'cfs.invoices.view'], ['bills', 'Purchase bills', 'cfs.bills.view']] as const).filter((x) => can(x[2])).map(([k, l]) => <Button key={k} variant="secondary" disabled={!!busy} onClick={() => void make(k)}>{busy === k ? 'Making…' : l}</Button>)}</div>
        {msg && <p className="mt-3 text-[13px] text-mut">{msg}</p>}
      </Card>
      <Card title="Sync log" pad={false}><Table head={['When', 'What', 'Action', 'Detail']} empty="No sync yet.">{log.rows.map((l) => <Tr key={l.id}><Td>{fmtDT(l.at)}</Td><Td>{l.entity}</Td><Td>{l.action}</Td><Td className="whitespace-normal">{l.detail}</Td></Tr>)}</Table></Card>
    </div>
  )
}
