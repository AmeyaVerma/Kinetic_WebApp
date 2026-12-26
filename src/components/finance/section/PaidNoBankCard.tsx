import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronDown } from 'lucide-react'
import { supabase } from '../../../lib/supabaseClient'
import { useFeature } from '../../../lib/features'
import { useUrlParam } from '../../../lib/useUrlState'
import { Button } from '../../ui/Button'
import { Modal } from '../../ui/Modal'
import { fmtDay } from '../../ui/format'
import { amountIn } from '../shared'
import { FinTable, RuleNote, type FinCol } from './ui'
import { inrShort } from './staffFinanceCalc'

/**
 * SQL 3666 (D5): money marked received or paid here, but no bank line shows it after 3 days. Admins only (the database refuses anyone else). Older payments, from before
 * the bank was compared, stand folded. A company whose bank is not connected is told so and gets no list.
 */
type Kind = 'receipt' | 'purchase' | 'bill'
interface PaidRow { kind: Kind; id: string; number: string | null; party: string | null; amount: number; currency: string; paid_on: string; days: number; reference: string | null; mode: string | null; by_name: string | null; booking_ref: string | null; freight: boolean; reason?: string | null }
interface PaidState { connected: boolean; from?: string | null; rows?: PaidRow[]; older?: PaidRow[]; right?: PaidRow[]; cash?: { count: number; inr: number } }
interface FreeLine { txn_id: string; date: string; amount: number; left: number; payee: string | null; description: string | null; reference: string | null; currency: string; same: boolean }
const KIND: Record<Kind, string> = { receipt: 'Received', purchase: 'Paid to vendor', bill: 'Bill marked paid' }

export function PaidNoBankCard({ isAdmin }: { isAdmin: boolean }) {
  const nav = useNavigate()
  const on = useFeature('no_bank_line') && isAdmin
  const [open, setOpen] = useUrlParam<'' | 'list'>('nobank', '', (v) => v === 'list')
  const [st, setSt] = useState<PaidState | null>(null)
  const [pick, setPick] = useState<{ row: PaidRow; how: 'match' | 'right' } | null>(null)
  const [older, setOlder] = useState(false), [said, setSaid] = useState('')
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('paid_no_bank_state'); setSt(error ? null : (data as PaidState)) }, [])
  useEffect(() => { if (on) void load() }, [on, load])
  if (!on || !st) return null
  if (!st.connected) return (
    <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-[14px] border border-border bg-surface px-5 py-4" data-testid="paid-no-bank-card">
      <span className="block text-[14px] font-semibold text-text">Paid here, no bank line</span>
      <span className="block text-[12px] text-text-muted">Bank is not connected, so payments cannot be compared with it yet.</span>
    </div>
  )
  const rows = st.rows ?? [], old = st.older ?? [], right = st.right ?? [], cash = st.cash ?? { count: 0, inr: 0 }, n = rows.length
  const color = n ? 'var(--warning)' : 'var(--success)'
  const act = (r: PaidRow, how: 'match' | 'right') => { setSaid(''); setPick({ row: r, how }) }
  const cols: FinCol<PaidRow>[] = [
    { key: 'on', label: 'Date', value: (r) => r.paid_on, render: (r) => fmtDay(r.paid_on) },
    { key: 'days', label: 'Days', num: true, value: (r) => r.days },
    { key: 'kind', label: 'What', value: (r) => KIND[r.kind] },
    { key: 'no', label: 'Invoice', value: (r) => r.number ?? '' },
    { key: 'party', label: 'Party', value: (r) => r.party ?? '' },
    { key: 'amt', label: 'Amount', num: true, value: (r) => Number(r.amount), render: (r) => <b>{amountIn(r.currency, Number(r.amount))}</b> },
    { key: 'ref', label: 'UTR', value: (r) => r.reference ?? '' },
    { key: 'by', label: 'Entered by', value: (r) => r.by_name ?? '' },
    { key: 'bk', label: 'Booking', value: (r) => r.booking_ref ?? '', render: (r) => r.booking_ref ? <button type="button" className="text-accent hover:underline" onClick={() => nav(`/${r.freight ? 'freight' : 'nvocc'}/${encodeURIComponent(r.booking_ref ?? '')}?tab=invoicing`)}>{r.booking_ref}</button> : '' },
    { key: 'do', label: 'Do', value: () => '', render: (r) => <span className="flex gap-1.5 whitespace-nowrap"><Button size="sm" variant="secondary" onClick={() => act(r, 'match')} aria-label={`Match ${r.number ?? 'this payment'} to a bank line`}>Match</Button><Button size="sm" variant="ghost" onClick={() => act(r, 'right')} aria-label={`${r.number ?? 'This payment'} is right`}>This is right</Button></span> },
  ]
  const rightCols: FinCol<PaidRow>[] = [...cols.slice(0, 6), { key: 'why', label: 'Why it is right', value: (r) => r.reason ?? '' },
    { key: 'back', label: 'Do', value: () => '', render: (r) => <Button size="sm" variant="ghost" onClick={() => void putBack(r)} aria-label={`Put ${r.number ?? 'this payment'} back on the list`}>Put back</Button> }]
  const putBack = async (r: PaidRow) => { const { error } = await supabase.rpc('paid_line_right', { p_kind: r.kind, p_id: r.id, p_reason: '', p_undo: true }); setSaid(error ? error.message : `${r.number ?? 'The payment'} is back on the list.`); void load() }
  const sum = rows.reduce((a, r) => a + (r.currency === 'INR' ? Number(r.amount) : 0), 0)
  return (
    <>
      <button type="button" onClick={() => setOpen('list')} disabled={!n && !old.length && !right.length} data-testid="paid-no-bank-card" style={{ borderColor: `color-mix(in srgb, ${color} 55%, transparent)` }}
        className="group flex w-full flex-wrap items-center gap-x-4 gap-y-2 rounded-[14px] border bg-surface px-5 py-4 text-left transition-colors enabled:hover:bg-surface-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
        <span style={{ color }}>{n ? <AlertTriangle size={15} /> : <CheckCircle2 size={15} />}</span>
        <span className="min-w-0 flex-1 basis-44">
          <span className="block text-[14px] font-semibold text-text">Paid here, no bank line</span>
          <span className="block text-[12px] text-text-muted">{n ? `${n} payment${n === 1 ? '' : 's'} older than 3 days with nothing in the bank.` : 'Every payment since the start is in the bank.'}{old.length ? ` ${old.length} older ${old.length === 1 ? 'one' : 'ones'}, from before the start.` : ''}</span>
        </span>
        {n > 0 && <span className="flex items-center gap-2 text-[22px] font-bold tabular-nums text-text">{inrShort(sum)}<ArrowUpRight size={15} className="text-text-muted transition group-hover:text-accent" /></span>}
      </button>
      <Modal wide open={open === 'list'} onClose={() => { setOpen(''); setPick(null) }} title="Paid here, no bank line" subtitle={`Marked paid more than 3 days ago${st.from ? `, since ${fmtDay(st.from)}` : ''}. Only Admins see this.`}>
        <div className="space-y-4">
          <RuleNote>Match ties the payment to its bank line. "This is right" takes it off the list and keeps your reason. A payment whose UTR is on a bank line never comes here.</RuleNote>
          {said && <p role="status" className="text-[12.5px] text-text">{said}</p>}
          {pick && <PickBox key={pick.row.id + pick.how} {...pick} onClose={() => setPick(null)} onDone={(t) => { setSaid(t); setPick(null); void load() }} />}
          <FinTable title="Paid here, no bank line" rows={rows} cols={cols} initialSort={{ col: 'on', desc: false }} empty="Nothing here. Every payment since the start is in the bank." />
          {cash.count > 0 && <p className="text-[12.5px] text-text-muted" data-testid="paid-no-bank-cash">Cash: {cash.count} payment{cash.count === 1 ? '' : 's'}, {amountIn('INR', Number(cash.inr))}. Cash never has a bank line, so it is not on the list.</p>}
          {old.length > 0 && <Fold open={older} set={setOlder} label={`Older (${old.length})`}><FinTable title="Older payments with no bank line" rows={old} cols={cols} initialSort={{ col: 'on', desc: false }} /></Fold>}
          {right.length > 0 && <Shut label={`Said to be right (${right.length})`}><FinTable title="Said to be right" rows={right} cols={rightCols} initialSort={{ col: 'on', desc: false }} /></Shut>}
        </div>
      </Modal>
    </>
  )
}

function Fold({ open, set, label, children }: { open: boolean; set: (v: boolean) => void; label: string; children: ReactNode }) {
  return <div><button type="button" aria-expanded={open} onClick={() => set(!open)} className="flex items-center gap-1.5 text-[13px] font-semibold text-text hover:text-accent"><ChevronDown size={14} className={open ? '' : '-rotate-90'} />{label}</button>{open && <div className="mt-2">{children}</div>}</div>
}
const Shut = ({ label, children }: { label: string; children: ReactNode }) => { const [o, set] = useState(false); return <Fold open={o} set={set} label={label}>{children}</Fold> }

/** For one payment: the free bank lines near its date, or the reason why it is right. */
function PickBox({ row, how, onClose, onDone }: { row: PaidRow; how: 'match' | 'right'; onClose: () => void; onDone: (text: string) => void }) {
  const [lines, setLines] = useState<FreeLine[] | null>(null), [why, setWhy] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => {
    if (how !== 'match') return
    let live = true
    void supabase.rpc('paid_line_candidates', { p_kind: row.kind, p_id: row.id }).then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); setLines((data as FreeLine[] | null) ?? []) })
    return () => { live = false }
  }, [how, row.kind, row.id])
  const go = async (fn: string, args: Record<string, unknown>, text: string) => { setBusy(true); setErr(''); const { error } = await supabase.rpc(fn, { p_kind: row.kind, p_id: row.id, ...args }); setBusy(false); if (error) setErr(error.message); else onDone(text) }
  const name = row.number ?? 'this payment'
  return (
    <section className="rounded-btn border border-accent px-4 py-3" aria-label={how === 'match' ? `Match ${name}` : `${name} is right`} data-testid="paid-no-bank-pick">
      <p className="text-[13px] font-semibold text-text">{name} · {row.party} · {amountIn(row.currency, Number(row.amount))} on {fmtDay(row.paid_on)}</p>
      {how === 'right' ? (
        <form className="mt-2 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (why.trim().length > 3) void go('paid_line_right', { p_reason: why.trim() }, `${name} is off the list.`) }}>
          <input autoFocus value={why} onChange={(e) => setWhy(e.target.value)} maxLength={200} aria-label="Why it is right" placeholder="Why is it right? For example: paid from another bank account" className="h-9 min-w-[14rem] flex-1 rounded-btn border border-border bg-surface px-3 text-[13px] text-text" />
          <Button size="sm" type="submit" disabled={busy || why.trim().length < 4}>This is right</Button><Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        </form>
      ) : (
        <div className="mt-2 space-y-1.5">
          {lines === null ? <p className="text-[12.5px] text-text-muted">Reading the bank lines</p> : !lines.length ? <p className="text-[12.5px] text-text-muted">No free bank line of this amount within 30 days of the payment.</p> : (
            <ul className="max-h-72 space-y-1.5 overflow-auto" tabIndex={0} aria-label="Free bank lines">{lines.map((l) => (
              <li key={l.txn_id} className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border px-3 py-2 text-[12.5px]">
                <span className="min-w-0 flex-1 basis-52 break-words">{fmtDay(l.date)} · <b>{amountIn(l.currency, Number(l.amount))}</b>{Number(l.left) < Number(l.amount) - 0.005 ? ` (${amountIn(l.currency, Number(l.left))} free)` : ''} · {l.payee || l.description || 'No name'}{l.reference ? ` · Ref ${l.reference}` : ''}</span>
                <Button size="sm" variant={l.same ? 'primary' : 'secondary'} disabled={busy} onClick={() => void go('paid_line_match', { p_txn: l.txn_id }, `${name} is matched to its bank line.`)} aria-label={`Match to the bank line of ${fmtDay(l.date)}, ${amountIn(l.currency, Number(l.amount))}`}>Match</Button>
              </li>))}</ul>)}
          <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      )}
      {err && <p role="alert" className="mt-2 text-[12.5px] text-danger">{err}</p>}
    </section>
  )
}
