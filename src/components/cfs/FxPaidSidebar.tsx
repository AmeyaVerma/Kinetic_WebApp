import { stopAtBadDate } from '../../lib/badDate'
import { useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate, inr, todayIso, useCfsTenant } from '../../lib/cfs/core'
import { billDue, billNet, SMALL, tdsOf, toReceive } from '../../lib/cfs/money'
import { KIND, type AdvLeft } from '../../lib/cfs/advances'
import { amountText } from '../../lib/cfs/checks'
import { refAgainOk } from '../../lib/cfs/refUsed'
import { uploadProblem } from '../../lib/uploadRules'
import { openInTab } from '../../lib/openFile'
import { isTopDialog, useDialogKeys } from '../ui/useDialogKeys'
import { Button } from '../ui/Button'
import { UploadButton } from '../ui/UploadButton'
import { Input, Lab, Select, useCan } from './ui'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { TdsRefused } from '../invoicing/TdsRefused'
import { checkFxTds } from '../../lib/cfs/tds'
import { FxTdsFormatButton } from './FxTds'

export const TDS_CUT = 'Paid after TDS deduction', TDS_NONE = 'Paid in full (No TDS deducted)'
export const PAID_GREEN = '!border-green-600 !bg-green-600 !text-white hover:!bg-green-700 hover:!border-green-700 font-semibold'
const MODES = ['NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other']
const r2 = (n: number) => Math.round(n * 100) / 100
export const safeName = (n: string) => n.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80)
export const openCfsFile = (path: string) => openInTab(async () => (await supabase.storage.from('cfs-files').createSignedUrl(path, 300)).data?.signedUrl)

export interface PaidInvoice { id: string; invoice_no: string; proforma_no?: string | null; status: string; subtotal: number; total: number; paid_amount: number; customer_name: string; job_order_id: string | null }
export interface PaidBill { id: string; bill_no: string; vendor_name: string; subtotal: number; total: number; paid_amount: number; net_payable?: number | null; tds_amount?: number | null; status?: string | null; job_order_id: string | null }
/** One panel for both sides: money in on a sales invoice, money out on a purchase bill. */
export type PaidFor = { side: 'in'; inv: PaidInvoice; /** approved credit less debit notes */ credit: number } | { side: 'out'; bill: PaidBill }
interface Pay { id: string; on: string; mode: string; reference: string | null; amount: number; tds: number; advice_path: string | null; tds_letter_path: string | null; bank_txn_id: string | null; advance_id?: string | null; voided_at: string | null; void_reason: string | null; created_by_name: string | null }
interface Line { id: string; txn_date: string; narration: string | null; ref: string | null; amount: number; free: number }

/**
 * Fedrex "Paid" panel, the RKS one for a CFS (26 Dec 2026). Sales: paid after TDS or in full, the UTR, the payment advice (or the bank line, then no advice is
 * needed) and a tick that the money is in. Purchases: the same steps without the TDS choice, because the bill already carries the vendor's TDS.
 * The database checks every rule again.
 */
export function FxPaidSidebar({ what, bankLine, onClose, onChanged }: { what: PaidFor; /** opened from the Bank page for this line */ bankLine?: string; onClose: () => void; onChanged: () => void }) {
  const tenant = useCfsTenant(); const can = useCan(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const isIn = what.side === 'in'; const id = isIn ? what.inv.id : what.bill.id
  const use = can(isIn ? 'cfs.invoices.use' : 'cfs.bills.use')
  const no = isIn ? (what.inv.status === 'draft' ? what.inv.proforma_no || what.inv.invoice_no : what.inv.invoice_no) : what.bill.bill_no
  const taxable = Number(isIn ? what.inv.subtotal : what.bill.subtotal)
  const [rows, setRows] = useState<Pay[] | null>(null); const [lines, setLines] = useState<Line[]>([]); const [advs, setAdvs] = useState<AdvLeft[]>([])
  const [how, setHow] = useState<'tds' | 'full' | null>(isIn ? null : 'full')
  const [rate, setRate] = useState('2'); const [amount, setAmount] = useState(''); const [typed, setTyped] = useState(false)
  const [on, setOn] = useState(todayIso()); const [mode, setMode] = useState('NEFT/RTGS'); const [utr, setUtr] = useState(''); const [file, setFile] = useState<File | null>(null)
  const [sure, setSure] = useState<'' | 'hand' | string>(''); const [q, setQ] = useState(''); const [all, setAll] = useState(false)
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [saying, setSaying] = useState(''); const [refused, setRefused] = useState<{ r: Pay; f: File; kind: string; why: string } | null>(null); const admin = useIsAdminView()
  const [voiding, setVoiding] = useState<string | null>(null); const [why, setWhy] = useState('')

  const load = useCallback(async (quiet?: boolean) => {
    const { data, error } = isIn ? await supabase.from('cfs_receipts').select('*').eq('invoice_id', id).order('received_on').order('created_at') : await supabase.from('cfs_bill_payments').select('*').eq('bill_id', id).order('paid_on').order('created_at')
    if (error && quiet) return // what was on screen stays
    if (error) setMsg({ ok: false, text: error.message })
    setRows(((data as Record<string, unknown>[] | null) ?? []).map((r) => ({ ...(r as unknown as Pay), on: String(r.received_on ?? r.paid_on ?? ''), tds: Number(r.tds_amount ?? 0), tds_letter_path: (r.tds_letter_path as string | null) ?? null })))
  }, [id, isIn])
  const loadLines = useCallback(async () => { if (!use) return; const { data } = await supabase.rpc('cfs_bank_free', { p_side: isIn ? 'in' : 'out' }); setLines((data as Line[] | null) ?? []); if (isIn) { const a = await supabase.rpc('cfs_advances_left', { p_invoice: id }); setAdvs((a.data as AdvLeft[] | null) ?? []) } }, [isIn, use, id])
  useEffect(() => { void load(); void loadLines() }, [load, loadLines])
  const panel = useRef<HTMLElement>(null);
  useDialogKeys(panel, true, 'window')
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && isTopDialog(panel.current)) { e.preventDefault(); onClose() } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [onClose])

  const live = useMemo(() => (rows ?? []).filter((r) => !r.voided_at), [rows])
  // what was paid follows the payments listed here, so the figure is right at once after saving
  const paid = rows === null ? Number(isIn ? what.inv.paid_amount : what.bill.paid_amount) : r2(live.reduce((s, r) => s + Number(r.amount) + r.tds, 0))
  const gross = Number(isIn ? what.inv.total : what.bill.total)
  const net = isIn ? r2(gross - what.credit) : billNet(what.bill)
  const balance = isIn ? toReceive({ ...what.inv, paid_amount: paid }, new Map([[id, what.credit]])) : billDue({ ...what.bill, paid_amount: paid })
  const done = balance < SMALL
  const tdsBefore = live.reduce((s, r) => s + r.tds, 0)
  const tdsNow = isIn && how === 'tds' ? Math.max(0, Math.min(r2(tdsOf(taxable, Number(rate)) - tdsBefore), balance)) : 0
  const toGet = r2(Math.max(0, balance - tdsNow))
  useEffect(() => { if (!typed && how) setAmount(toGet > 0 ? String(toGet) : '') }, [toGet, how, typed])
  const cash = Number(amount || 0)
  // the customer cuts TDS in whole rupees: up to a rupee of difference goes into the TDS, so the invoice closes
  const off = r2(balance - tdsNow - cash); const tdsSave = tdsNow > 0 && cash > 0 && Math.abs(off) <= 1 && tdsNow + off > 0 ? r2(tdsNow + off) : tdsNow
  const left = r2(balance - tdsSave - cash); const full = cash > 0 && Math.abs(left) < SMALL; const over = left <= -SMALL
  // money the customer already keeps with us: its UTR, advice and bank line stand on the advance
  const adv = advs.find((a) => sure === `adv:${a.id}`); const fromBank = sure !== '' && sure !== 'hand' && !adv; const isCash = mode === 'Cash'
  const need = [!how ? 'how the customer paid' : '', cash > 0 ? '' : cash < 0 ? 'an amount above zero' : 'the amount', utr.trim() || adv ? '' : isCash ? 'the cash receipt no.' : 'the UTR / reference no.', file || fromBank || adv || isCash || !isIn ? '' : 'the payment advice (or pick the bank line)', sure ? '' : isIn ? 'the tick that the money came in' : 'the tick that the money went out'].filter(Boolean)
  const words = `${no} ${isIn ? what.inv.invoice_no : ''}`.toLowerCase().split(/\s+/).filter((w) => w.length > 3)
  const party = isIn ? what.inv.customer_name : what.bill.vendor_name; const partyWord = party.toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length > 3)
  const score = (l: Line) => { const t = `${l.narration ?? ''} ${l.ref ?? ''}`.toLowerCase(); return (Math.abs(l.free - toGet) <= 1 ? 4 : 0) + (words.some((w) => t.includes(w)) ? 3 : 0) + (partyWord && t.includes(partyWord) ? 2 : 0) }
  const hit = lines.filter((l) => !q || `${l.narration ?? ''} ${l.ref ?? ''} ${l.amount} ${fmtDate(l.txn_date)}`.toLowerCase().includes(q.toLowerCase())).map((l) => ({ l, s: score(l) })).sort((a, b) => b.s - a.s || b.l.txn_date.localeCompare(a.l.txn_date))
  const shown = all || q ? hit : hit.slice(0, 5)

  const pickLine = (l: Line) => { setSure(l.id); setOn(l.txn_date > todayIso() ? todayIso() : l.txn_date); setAmount(String(r2(Math.min(l.free, Math.abs(l.free - toGet) <= 1 ? l.free : toGet)))); setTyped(true); if (!utr.trim() && l.ref) setUtr(l.ref.slice(0, 60).toUpperCase()) }
  const takeAdv = (a: AdvLeft) => { setSure(`adv:${a.id}`); setOn(todayIso()); setAmount(String(r2(Math.min(Number(a.left_amount), toGet)))); setTyped(true); setFile(null) }
  const given = useRef(false)
  useEffect(() => { const l = lines.find((x) => x.id === bankLine); if (l && how && !given.current) { given.current = true; pickLine(l) } }, [lines, how, bankLine]) // eslint-disable-line react-hooks/exhaustive-deps
  const onPaste = (e: ClipboardEvent) => {
    const b = Array.from(e.clipboardData.items).find((i) => i.kind === 'file' && /^image\/(png|jpe?g)$/.test(i.type))?.getAsFile()
    if (!b) return
    e.preventDefault(); setFile(new File([b], `payment-advice-${Date.now()}.${b.type === 'image/png' ? 'png' : 'jpg'}`, { type: b.type }))
  }
  const pathFor = (f: File) => `${tenant}/${isIn ? 'receipts' : 'bills'}/${id}/${Date.now()}-${safeName(f.name)}`
  const put = async (f: File, path = pathFor(f)): Promise<string | null> => {
    const p = uploadProblem(f); if (p) { setMsg({ ok: false, text: p }); return null }
    const up = await supabase.storage.from('cfs-files').upload(path, f, { contentType: f.type, upsert: false })
    if (up.error) { setMsg({ ok: false, text: up.error.message }); return null }
    return path
  }
  const save = async () => {
    if (stopAtBadDate()) return
    setMsg(null)
    if (need.length) { setMsg({ ok: false, text: `Not saved yet. Still needed: ${need.join(', ')}.` }); return }
    if (over) { setMsg({ ok: false, text: `That is ₹ ${inr(-left)} more than is due.` }); return }
    if (!adv && !(await refAgainOk(isIn ? 'in' : 'out', utr, mode))) return
    setBusy(true)
    const path = file ? await put(file) : null
    if (file && !path) { setBusy(false); return }
    const base = { tenant_id: tenant, mode, reference: utr.trim(), amount: cash, advice_path: path, bank_txn_id: fromBank ? sure : null, created_by_name: me, ...(adv ? { mode: 'Advance', reference: adv.adv_no, advance_id: adv.id } : {}) }
    const { error } = isIn
      ? await supabase.from('cfs_receipts').insert({ ...base, invoice_id: id, received_on: on, tds_amount: tdsSave, paid_how: how, note: `${how === 'tds' ? TDS_CUT : TDS_NONE}. ${adv ? `From ${adv.kind} ${adv.adv_no}.` : fromBank ? 'Matched to the bank line.' : 'Confirmed by hand.'}` })
      : await supabase.from('cfs_bill_payments').insert({ ...base, bill_id: id, paid_on: on, note: fromBank ? 'Matched to the bank line.' : 'Confirmed by hand.' })
    if (error) { // no answer is not "not saved": the payments above are read again (kr/062)
      setBusy(false); void load(true); setMsg({ ok: false, text: /fetch|network|load failed|timed? ?out|abort/i.test(error.message) ? 'No answer from the server. Look at the payments recorded above before you press again.' : error.message }); return
    }
    const jo = isIn ? what.inv.job_order_id : what.bill.job_order_id
    if (jo && isIn) await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: jo, kind: 'payment', detail: `₹ ${inr(cash)}${tdsSave ? ` + TDS ₹ ${inr(tdsSave)}` : ''} against ${no} ${adv ? `from ${adv.kind} ${adv.adv_no}` : `by ${mode} ${utr.trim()}`}`, by_name: me })
    setUtr(''); setFile(null); setSure(''); setTyped(false); setBusy(false)
    await Promise.all([load(), loadLines()]); onChanged()
    setMsg({ ok: true, text: full ? (isIn ? `Paid.${what.inv.status === 'draft' ? ' The tax invoice can be issued now.' : ' The receipt can be made now.'}${tdsSave ? ' The TDS declaration is due within 3 days of the tax invoice. Upload it here.' : ''}` : 'Paid.') : `Saved. ₹ ${inr(left)} is still due.` })
  }
  const voidIt = async (r: Pay) => {
    if (!why.trim()) { setMsg({ ok: false, text: 'Type the reason for voiding.' }); return }
    const { error } = await supabase.from(isIn ? 'cfs_receipts' : 'cfs_bill_payments').update({ voided_at: new Date().toISOString(), void_reason: why.trim() }).eq('id', r.id)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setVoiding(null); setWhy(''); setMsg(null); await Promise.all([load(), loadLines()]); onChanged()
  }
  // SQL 3920: read against our format and this invoice before it goes up. What does not pass is not kept; an Admin can let it through with a reason
  const letter = async (r: Pay, f: File, reason?: string) => {
    const bad = uploadProblem(f); if (bad) { setMsg({ ok: false, text: bad }); return }
    setBusy(true); setMsg(null); if (!reason) setRefused(null)
    try {
      const path = pathFor(f); const a = await checkFxTds(f, path, id, { say: setSaying, reason })
      if (!a.ok) setRefused({ r, f, kind: a.kind, why: a.why ?? '' })
      else if (await put(f, path)) {
        const { error } = await supabase.from('cfs_receipts').update({ tds_letter_path: path }).eq('id', r.id)
        setMsg(error ? { ok: false, text: error.message } : { ok: true, text: reason ? 'TDS declaration uploaded with your reason.' : 'TDS declaration checked and uploaded: it matches the invoice.' }); setRefused(null); await load(); onChanged()
      }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'The file could not be checked. Try again.' }) }
    setSaying(''); setBusy(false)
  }

  const step = (n: number, ok: boolean, t: string) => <p className="mb-3 flex items-center gap-2.5 text-[14px] font-semibold text-ink"><span className={`flex h-6 w-6 items-center justify-center rounded-full text-[12px] ${ok ? 'bg-acc text-white' : 'bg-hov text-mut'}`}>{ok ? '✓' : n}</span>{t}</p>
  const fig = (l: string, v: number, sub?: string, tone = 'text-ink') => <div className="rounded-[10px] border border-line px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-mut">{l}</p><p className={`mt-1 font-mono text-[15px] font-bold ${tone}`}>₹ {inr(v)}</p>{sub && <p className="mt-0.5 text-[11px] text-mut">{sub}</p>}</div>
  const n0 = isIn ? 2 : 1; const open = use && !done && (isIn || (what.bill.status ?? 'approved') === 'approved')
  return createPortal(
    <div className="fixed inset-0 z-50" data-testid="fx-paid-sidebar">
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <aside ref={panel} role="dialog" aria-modal="true" aria-label={`Paid: ${no}`} tabIndex={-1} style={{ outline: 'none' }} onPaste={onPaste} className="absolute right-0 top-0 flex h-full w-full flex-col border-l border-line bg-card text-ink md:w-[min(900px,62vw)]">
        <header className="flex items-start justify-between border-b border-line px-6 py-5 md:px-10"><div className="min-w-0"><h3 className="text-lg font-semibold">Paid: {no}</h3><p className="mt-1 text-[13px] text-mut">{party}{isIn && what.inv.status === 'draft' ? ' · proforma' : ''}</p></div>
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-mut hover:bg-hov" aria-label="Close"><X size={16} /></button></header>
        <div className="flex-1 space-y-8 overflow-y-auto px-6 py-6 text-sm md:px-10 md:py-8">
          <div className="grid gap-3 sm:grid-cols-3">
            {fig(isIn ? 'Invoice total' : 'Bill total', gross, isIn ? (what.credit ? `${what.credit > 0 ? 'less credit' : 'plus debit'} notes ₹ ${inr(Math.abs(what.credit))}` : undefined) : net !== gross ? `less TDS ₹ ${inr(gross - net)}` : undefined)}
            {fig(isIn ? 'Received + TDS' : 'Paid', paid)}{fig('Balance', done ? 0 : balance, undefined, done ? 'text-ok' : 'text-er')}
          </div>
          {!isIn && (what.bill.status ?? 'approved') !== 'approved' && <p className="rounded-[10px] bg-was px-4 py-3 text-[13px] text-wa">This bill is not approved yet. It can be paid once it is approved.</p>}
          {open && isIn && <div>{step(1, !!how, 'How did the customer pay?')}<div className="grid gap-3 sm:grid-cols-2">
            {([['tds', TDS_CUT, 'Customer deducted TDS. The declaration is not needed now: it is due within 3 days of the tax invoice.', 'border-red-500 bg-red-50 dark:bg-transparent', 'text-red-700 dark:text-red-300'], ['full', TDS_NONE, 'Customer paid the full invoice amount.', 'border-green-600 bg-green-50 dark:bg-transparent', 'text-green-700 dark:text-green-300']] as const).map(([k, t, s, box, tx]) =>
              <button key={k} type="button" aria-pressed={how === k} onClick={() => { setHow(k); setTyped(false) }} className={`rounded-[10px] border-2 p-4 text-left ${how === k ? box : 'border-line hover:bg-hov'}`}><p className={`text-[14px] font-semibold ${tx}`}>{t}</p><p className="mt-1 text-[12px] leading-snug text-mut">{s}</p></button>)}</div>
            {how && <div className="mt-3 rounded-[10px] border border-line px-4 py-3.5 text-[13px]">
              {how === 'tds' && <div className="flex items-center justify-between gap-2"><span>TDS at <select aria-label="TDS rate" value={rate} onChange={(e) => { setRate(e.target.value); setTyped(false) }} className="h-8 rounded border border-line bg-card px-1.5 font-mono">{['0.1', '1', '2', '10'].map((x) => <option key={x} value={x}>{x}%</option>)}</select> of taxable ₹ {inr(taxable)}{tdsBefore > 0 ? ` (₹ ${inr(tdsBefore)} already recorded)` : ''}</span><b className="font-mono">₹ {inr(tdsSave)}</b></div>}
              <div className={`flex items-center justify-between ${how === 'tds' ? 'mt-2 border-t border-line pt-2' : ''}`}><span className="font-semibold">Amount to be received</span><b className="font-mono">₹ {inr(toGet)}</b></div></div>}
          </div>}
          {open && how && isIn && advs.length > 0 && <div className="rounded-[10px] border border-line px-4 py-3.5 text-[13px]"><p className="mb-2 font-semibold">This customer has money with us</p><div className="space-y-1.5">{advs.map((a) => { const on_ = sure === `adv:${a.id}`; return (
            <div key={a.id} className={`flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 ${on_ ? 'border-acc bg-accs' : 'border-line'}`}><span>{KIND[a.kind]} {a.adv_no} · {fmtDate(a.received_on)} · <b className="font-mono">₹ {inr(Number(a.left_amount))}</b> left</span>{on_ ? <button type="button" className="shrink-0 font-semibold text-acc" onClick={() => { setSure(''); setTyped(false) }}>Picked, undo</button> : <Button size="sm" variant="secondary" onClick={() => takeAdv(a)}>Use</Button>}</div>) })}</div>
            {adv && <div className="mt-3 grid gap-x-4 gap-y-3 sm:grid-cols-2"><Lab label="Amount to take from it (₹)"><Input inputMode="decimal" value={amount} onChange={(e) => { setAmount(amountText(e.target.value)); setTyped(true) }} /></Lab><Lab label="Date used"><Input type="date" max={todayIso()} value={on} onChange={(e) => setOn(e.target.value)} /></Lab></div>}
            {adv && cash > 0 && !full && !over && <p className="mt-2 text-[12px] text-mut">₹ {inr(left)} will still be due. Save it as a part payment, then record the rest.</p>}{adv && over && <p className="mt-2 text-[12px] font-medium text-er">₹ {inr(-left)} more than is due.</p>}</div>}
          {open && how && !adv && <>
            <div>{step(n0, !need.some((x) => /UTR|receipt no|advice|amount/.test(x)), isIn ? 'Payment advice and UTR' : 'Payment and UTR')}
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                <Lab label={isIn ? 'Amount received (₹)' : 'Amount paid (₹)'}><Input inputMode="decimal" value={amount} onChange={(e) => { setAmount(amountText(e.target.value)); setTyped(true) }} /></Lab>
                <Lab label={isIn ? 'Date received' : 'Date paid'}><Input type="date" max={todayIso()} value={on} onChange={(e) => setOn(e.target.value)} /></Lab>
                <Lab label="Mode"><Select value={mode} onChange={(e) => setMode(e.target.value)}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Lab>
                <Lab label={isCash ? 'Cash receipt no.' : 'UTR / reference no.'}><Input className="font-mono" maxLength={60} value={utr} onChange={(e) => setUtr(e.target.value.toUpperCase())} /></Lab>
              </div>
              <div className="mt-3 rounded-[10px] border border-dashed border-line p-4 text-[13px]"><input key={live.length} type="file" aria-label="Payment advice" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" />
                <span className="mt-1 block text-mut">{file ? `Payment advice attached: ${file.name}` : fromBank ? 'Not needed: the payment is matched to the bank line below. You can still attach it.' : `Payment advice${isIn && !isCash ? '' : ' (optional)'}: pick a file, or paste a screenshot with Ctrl+V.${isIn && !isCash ? ' Not needed if you pick the bank line below.' : ''}`}</span></div>
              {cash > 0 && !full && !over && <p className="mt-2 text-[12px] text-mut">This is a part payment: ₹ {inr(left)} will still be due.</p>}
              {over && <p className="mt-2 text-[12px] font-medium text-er">₹ {inr(-left)} more than is due.</p>}</div>
            <div>{step(n0 + 1, !!sure, 'Payment confirmed')}
              {lines.length > 0 && <div className="mb-3 space-y-1.5"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[12px] text-mut">Money {isIn ? 'in' : 'out'} from the bank statement, not matched yet. Best match first.</p><Input className="w-52" placeholder="Search name, ref, amount" value={q} onChange={(e) => setQ(e.target.value)} /></div>
                {shown.map(({ l, s }) => <div key={l.id} className={`flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-[12.5px] ${sure === l.id ? 'border-acc bg-accs' : 'border-line'}`}><span className="min-w-0"><span className="block truncate">{fmtDate(l.txn_date)} · <b className="font-mono">{inr(l.amount)}</b>{l.free < l.amount - 0.01 ? ` (${inr(l.free)} free)` : ''} · {l.narration || l.ref}</span>{s >= 4 && <span className="block text-[11.5px] text-ok">{s >= 6 ? 'Amount and name or number match' : 'Amount matches'}</span>}</span>
                  {sure === l.id ? <button type="button" className="shrink-0 font-semibold text-acc" onClick={() => setSure('')}>Picked, undo</button> : <Button size="sm" variant="secondary" onClick={() => pickLine(l)}>Pick</Button>}</div>)}
                {!q && hit.length > 5 && <button type="button" className="text-[12px] text-acc hover:underline" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${hit.length} lines`}</button>}{!shown.length && <p className="text-[12.5px] text-mut">No line matches the search.</p>}</div>}
              {isIn && fromBank && (lines.find((l) => l.id === sure)?.free ?? 0) - cash >= 1 && <p className="mb-2 text-[12px] text-mut">₹ {inr(lines.find((l) => l.id === sure)!.free - cash)} of this bank line stays open. It can be kept as an advance: Bank, button Advance.</p>}
              <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="accent-[var(--acc)]" checked={sure === 'hand'} onChange={(e) => setSure(e.target.checked ? 'hand' : '')} />{lines.length ? 'Not in the list: ' : ''}I checked the money {isIn ? 'is in' : 'left'} the bank account</label></div>
          </>}
          {done && <p className="rounded-[10px] bg-oks px-4 py-3 text-[13px] font-medium text-ok">{isIn ? 'Paid in full.' : 'This bill is paid in full.'}</p>}
          {!use && !done && <p className="text-[13px] text-mut">You can see the payments but not record one.</p>}
          {!!rows?.length && <div><p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-mut">Payments recorded</p><div className="space-y-2">{rows.map((r) => (
            <div key={r.id} className={`rounded-[10px] border border-line px-3 py-2.5 text-[12.5px] ${r.voided_at ? 'text-mut' : ''}`}><div className={`flex items-center justify-between gap-2 ${r.voided_at ? 'line-through' : ''}`}><span>{fmtDate(r.on)} · {r.mode} · <span className="font-mono">{r.reference ?? ''}</span></span><span className="font-mono">{inr(r.amount)}{r.tds ? ` + TDS ${inr(r.tds)}` : ''}</span></div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-mut"><span className="flex flex-wrap items-center gap-2">{r.advice_path ? <button type="button" className="text-acc hover:underline" onClick={() => void openCfsFile(r.advice_path!)}>Payment advice</button> : r.advance_id ? 'From the customer’s advance' : r.bank_txn_id ? 'Bank line matched' : 'No payment advice'}{r.created_by_name ? ` · ${r.created_by_name}` : ''}
                {isIn && r.tds > 0 && !r.voided_at && (r.tds_letter_path ? <button type="button" className="text-acc hover:underline" onClick={() => void openCfsFile(r.tds_letter_path!)}>TDS declaration</button> : <><span className="text-wa">TDS declaration not received</span>{use && <UploadButton variant="secondary" busy={busy} onFile={(f) => void letter(r, f)}>Upload</UploadButton>}{use && <FxTdsFormatButton invoice={id} />}</>)}</span>
                {r.voided_at ? <span>Voided: {r.void_reason}</span> : use && (voiding === r.id ? <span className="flex items-center gap-1"><Input aria-label="Reason for voiding" placeholder="Reason" value={why} onChange={(e) => setWhy(e.target.value)} /><Button size="sm" onClick={() => voidIt(r)}>Void</Button></span> : <button type="button" className="hover:underline" onClick={() => { setVoiding(r.id); setWhy('') }}>Void</button>)}</div>
              {refused?.r.id === r.id && <div className="mt-2"><TdsRefused file={refused.f} kind={refused.kind} why={refused.why} busy={busy} isAdmin={admin} onAnyway={(why_) => void letter(r, refused.f, why_)} onCancel={() => setRefused(null)} /></div>}</div>))}</div></div>}
          {saying && <p role="status" className="text-mut">{saying}</p>}
          {msg && !(open && how) && <p role="status" className={msg.ok ? 'text-ok' : 'text-er'}>{msg.text}</p>}
        </div>
        {open && how && <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line px-6 py-4 md:px-10">
          <span role="status" className={`mr-auto text-[12.5px] ${msg ? (msg.ok ? 'text-ok' : 'font-medium text-er') : 'text-mut'}`}>{msg?.text ?? (need.length ? `Still needed: ${need.join(', ')}.` : over ? `₹ ${inr(-left)} more than is due.` : !full ? `Part payment: ₹ ${inr(left)} will still be due.` : '')}</span>
          <Button size="sm" variant="secondary" disabled={busy || over} className="disabled:opacity-50" title={over ? 'Correct the amount first' : 'Saves a part payment; closes if nothing was entered'} onClick={() => { if (!utr.trim() && !file && !sure && !typed) onClose(); else return save() }}>{cash > 0 && !full && !over ? 'Save part payment' : 'Pending'}</Button>
          <Button size="sm" disabled={busy || need.length > 0 || !full} className={PAID_GREEN} onClick={save}>{busy ? 'Saving…' : 'Paid'}</Button></footer>}
      </aside>
    </div>, document.body)
}
