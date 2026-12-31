import { stopAtBadDate } from '../../lib/badDate'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDate, inr, todayIso, useCfsTenant, useRows } from '../../lib/cfs/core'
import { customerOfLine, KIND, type Advance } from '../../lib/cfs/advances'
import { amountText } from '../../lib/cfs/checks'
import { refAgainOk } from '../../lib/cfs/refUsed'
import { uploadProblem } from '../../lib/uploadRules'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { toast } from '../ui/Toast'
import { ErrorLine, Input, Lab, Select } from './ui'
import { Pick } from './Pickers'
import { safeName } from './FxPaidSidebar'

const MODES = ['NEFT/RTGS', 'IMPS', 'UPI', 'Cheque', 'DD', 'Cash', 'Other']
interface Line { id: string; txn_date: string; narration: string | null; ref: string | null; amount: number; free: number }

/**
 * An advance or deposit a customer pays before there is an invoice, or (with `of`) money given back of one. The money is tied to its bank line, or a payment advice
 * is attached. The database gives the number and checks every rule again.
 */
export function AdvanceForm({ of, left = 0, bankLine, onClose, onDone }: { of?: Advance; /** what is left of it */ left?: number; /** opened from the Bank page for this line */ bankLine?: string; onClose: () => void; onDone: () => void }) {
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const customers = useRows<{ id: string; name: string; status: string | null }>('cfs_customers', { select: 'id, name, status', order: 'name', asc: true, limit: 5000 })
  const [lines, setLines] = useState<Line[]>([]); const [q, setQ] = useState(''); const [line, setLine] = useState('')
  const [f, setF] = useState({ customer: of?.customer_id ?? '', kind: 'advance' as 'advance' | 'deposit', amount: of ? String(left) : '', on: todayIso(), mode: 'NEFT/RTGS', ref: '', note: '', jo: '' })
  const [file, setFile] = useState<File | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const up = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const jobs = useRows<{ id: string; jo_no: string | null; customer_id: string | null; customer_name: string | null }>('cfs_job_orders', { select: 'id, jo_no, customer_id, customer_name', order: 'created_at', limit: 5000 })
  const active = useMemo(() => customers.rows.filter((c) => c.status !== 'Inactive'), [customers.rows])
  useEffect(() => { void supabase.rpc('cfs_bank_free', { p_side: of ? 'out' : 'in' }).then(({ data }) => setLines((data as Line[] | null) ?? [])) }, [of])
  const pick = (l: Line) => { setLine(l.id); setF((x) => ({ ...x, amount: of ? String(Math.min(left, Number(l.free))) : String(l.free), on: l.txn_date > todayIso() ? todayIso() : l.txn_date, ref: x.ref || (l.ref ?? '').slice(0, 60).toUpperCase() })) }
  // from the Bank page: that line, and the customer whose name stands in it
  useEffect(() => { const l = lines.find((x) => x.id === bankLine); if (l) pick(l) }, [lines, bankLine]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = lines.find((x) => x.id === line)
  useEffect(() => { if (cur && !of && !f.customer && active.length) { const c = customerOfLine({ ...cur, credit: Number(cur.amount), debit: 0, free: Number(cur.free) }, active); if (c) up({ customer: c }) } }, [cur, active]) // eslint-disable-line react-hooks/exhaustive-deps
  const party = of?.customer_name ?? active.find((c) => c.id === f.customer)?.name ?? ''; const word = party.toLowerCase().split(/[^a-z0-9]+/).find((w) => w.length > 3)
  const mine = jobs.rows.filter((j) => j.customer_id === f.customer || (!j.customer_id && !!party && j.customer_name === party))
  const text = (l: Line) => `${l.narration ?? ''} ${l.ref ?? ''} ${l.amount} ${fmtDate(l.txn_date)}`.toLowerCase()
  const score = (l: Line) => (l.id === line ? 9 : 0) + (word && text(l).includes(word) ? 2 : 0) + (Number(f.amount) > 0 && Math.abs(Number(l.free) - Number(f.amount)) <= 1 ? 1 : 0)
  const shown = lines.filter((l) => !q || text(l).includes(q.toLowerCase())).sort((a, b) => score(b) - score(a) || b.txn_date.localeCompare(a.txn_date)).slice(0, 5)
  const what = of ? 'refund' : KIND[f.kind].toLowerCase(); const cash = f.mode === 'Cash'

  const save = async () => {
    if (stopAtBadDate()) return
    setErr(null); const amount = Number(f.amount)
    const need = [f.customer ? '' : 'the customer', !of && f.kind === 'deposit' && !f.jo ? 'the job order' : '', amount > 0 ? '' : amount < 0 ? 'an amount above zero' : 'the amount', f.on ? '' : 'the date', f.ref.trim() ? '' : cash ? 'the cash receipt number' : 'the UTR or reference number', of || line || file || cash ? '' : 'the bank line or the payment advice'].filter(Boolean)
    if (need.length) { setErr(`Still needed: ${need.join(', ')}.`); return }
    if (of && amount > left + 0.005) { setErr(`Only ₹ ${inr(left)} is left of ${of.adv_no}.`); return }
    if (!of && !(await refAgainOk('in', f.ref, f.mode))) return
    setBusy(true); let path: string | null = null
    if (file) {
      const bad = uploadProblem(file); path = `${tenant}/receipts/advances/${Date.now()}-${safeName(file.name)}`
      const problem = bad ?? (await supabase.storage.from('cfs-files').upload(path, file, { contentType: file.type, upsert: false })).error?.message
      if (problem) { setBusy(false); setErr(problem); return }
    }
    const { data, error } = await supabase.from('cfs_advances').insert({ tenant_id: tenant, kind: of ? 'refund' : f.kind, of_id: of?.id ?? null, job_order_id: !of && f.kind === 'deposit' ? f.jo : null, customer_id: f.customer, customer_name: party, received_on: f.on, mode: f.mode, reference: f.ref.trim().toUpperCase(), amount, bank_txn_id: line || null, advice_path: path, note: f.note.trim() || null, created_by_name: me }).select('adv_no').single()
    setBusy(false)
    if (error) { setErr(error.message); return }
    toast(`${of ? 'Refund' : KIND[f.kind]} ${(data as { adv_no: string }).adv_no} saved`); onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={of ? `Give back from ${of.adv_no}` : 'Advance or deposit from a customer'} subtitle={of ? `${of.customer_name}. ₹ ${inr(left)} is left. This records money already sent; it sends nothing.` : 'Money received before there is an invoice. It can then pay this customer’s proformas and invoices.'}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => save()}>{busy ? 'Saving…' : `Save ${what}`}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        {!of && <Lab label="Customer"><Pick noun="customer" placeholder="Pick the customer…" value={f.customer} onChange={(v) => up({ customer: v, jo: '' })} opts={active} /></Lab>}
        {!of && <Lab label="Kind"><Select value={f.kind} onChange={(e) => up({ kind: e.target.value as 'advance' | 'deposit' })}><option value="advance">Advance (for coming invoices)</option><option value="deposit">Deposit (kept as security)</option></Select></Lab>}
        {!of && f.kind === 'deposit' && <Lab label="Job order"><Select value={f.jo} onChange={(e) => up({ jo: e.target.value })}><option value="">{f.customer ? (mine.length ? 'Pick the job order…' : 'No job order of this customer') : 'Pick the customer first'}</option>{mine.map((j) => <option key={j.id} value={j.id}>{j.jo_no ?? 'Draft'}</option>)}</Select></Lab>}
        <Lab label={of ? 'Amount given back (₹)' : 'Amount received (₹)'}><Input inputMode="decimal" value={f.amount} onChange={(e) => up({ amount: amountText(e.target.value) })} /></Lab>
        <Lab label={of ? 'Date paid' : 'Date received'}><Input type="date" max={todayIso()} value={f.on} onChange={(e) => up({ on: e.target.value })} /></Lab>
        <Lab label="Mode"><Select value={f.mode} onChange={(e) => up({ mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</Select></Lab>
        <Lab label={cash ? 'Cash receipt no.' : 'UTR / reference no.'}><Input className="font-mono" maxLength={60} value={f.ref} onChange={(e) => up({ ref: e.target.value.toUpperCase() })} /></Lab>
        <Lab label="Note (optional)" wide><Input value={f.note} onChange={(e) => up({ note: e.target.value })} /></Lab>
      </div>
      {lines.length > 0 && <div className="mt-5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[12.5px] text-mut">Money {of ? 'out' : 'in'} from the bank, not matched yet. Best match first.</p><Input className="w-52" placeholder="Search name, ref, amount" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {shown.map((l) => <div key={l.id} className={`flex items-center justify-between gap-2 rounded-[10px] border px-3 py-2 text-[12.5px] ${line === l.id ? 'border-acc bg-accs' : 'border-line'}`}><span className="min-w-0 truncate">{fmtDate(l.txn_date)} · <b className="font-mono">{inr(Number(l.amount))}</b>{Number(l.free) < Number(l.amount) - 0.01 ? ` (${inr(Number(l.free))} free)` : ''} · {l.narration || l.ref}</span>
          {line === l.id ? <button type="button" className="shrink-0 font-semibold text-acc" onClick={() => setLine('')}>Picked, undo</button> : <Button size="sm" variant="secondary" onClick={() => pick(l)}>Pick</Button>}</div>)}
        {!shown.length && <p className="text-[12.5px] text-mut">No line matches the search.</p>}</div>}
      <div className="mt-4 rounded-[10px] border border-dashed border-line p-4 text-[13px]"><input type="file" aria-label="Payment advice" accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-xs" /><span className="mt-1 block text-mut">Payment advice{of || line || cash ? ' (optional)' : ': needed when no bank line is picked'}</span></div>
    </Modal>
  )
}
