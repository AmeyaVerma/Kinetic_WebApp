import { useMemo, useState } from 'react'
import { Check, FileText, Mail, MessageCircle, Phone, Upload } from 'lucide-react'
import { useAuthStore } from '../../store/useAuthStore'
import { askWords, fyLabel, waNumber } from '../../lib/yearLedger'
import { askedNow, type LedgerState, type YearList, type YearRow } from '../../lib/yearLedgerApi'
import { fmtDay } from '../ui/format'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { toastError, toastOk } from '../ui/Toast'
import { LedgerCheckView } from './LedgerCheckView'

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`
const STATE: Record<LedgerState, { label: string; tone: string }> = { todo: { label: 'To ask', tone: 'var(--danger)' }, asked: { label: 'Waiting for ledger', tone: 'var(--accent-orange, #c2700a)' }, received: { label: 'To check', tone: 'var(--accent)' }, closed: { label: 'Closed', tone: 'var(--success)' } }
const ORDER: LedgerState[] = ['todo', 'asked', 'received', 'closed']

/** kr/110: the whole job of the year end in one window: ask each customer, upload what they send, check it, close it. */
export function YearLedgerWindow({ list, open, locked, onClose, again }: { list: YearList; open: boolean; locked: boolean; onClose: () => void; again: () => void }) {
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [only, setOnly] = useState<LedgerState | ''>(''), [q, setQ] = useState(''), [at, setAt] = useState<string | null>(null)
  /** a mail or chat was opened for these customers: did it go? */
  const [sent, setSent] = useState<{ ids: string[]; how: string; who: string } | null>(null)
  const count = (s: LedgerState) => list.rows.filter((r) => r.state === s).length
  const rows = useMemo(() => list.rows.filter((r) => (!only || r.state === only) && r.name.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name)), [list, only, q])
  const one = list.rows.find((r) => r.party_id === at) ?? null
  const mark = async (ids: string[], how: string) => { const why = await askedNow(ids, how); if (why) { toastError(why); return } setSent(null); toastOk(ids.length === 1 ? 'Marked as asked' : `${ids.length} customers marked as asked`); again() }
  const write = (to: YearRow[]) => {
    const w = askWords(company, list.fy, to.length === 1 ? to[0].name : undefined), many = to.length > 1, mails = to.map((r) => r.email).join(',')
    window.location.href = `mailto:${many ? '' : to[0].email ?? ''}?${many ? `bcc=${encodeURIComponent(mails)}&` : ''}subject=${encodeURIComponent(w.subject)}&body=${encodeURIComponent(w.body)}`
    setSent({ ids: to.map((r) => r.party_id), how: 'Mail', who: many ? `${to.length} customers` : to[0].name })
  }
  const chat = (r: YearRow) => { window.open(`https://wa.me/${waNumber(r.phone)}?text=${encodeURIComponent(askWords(company, list.fy, r.name).body)}`, '_blank', 'noopener'); setSent({ ids: [r.party_id], how: 'WhatsApp', who: r.name }) }
  const all = list.rows.filter((r) => r.state === 'todo' && r.email).slice(0, 40), todo = count('todo'), use = list.may_use
  const small = 'inline-flex min-h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-[12.5px] font-medium text-body hover:bg-surface-2 max-md:min-h-11'
  return (
    <Modal wide open={open} locked={locked} onClose={() => { setAt(null); setSent(null); onClose() }} title={`Year-end ledgers ${fyLabel(list.fy)}`}
      subtitle={locked ? `Ask every customer below for their ledger. The ERP opens once all ${list.rows.length} are asked.` : `Every customer who was invoiced or who paid this year. Ask for their ledger, upload it, check it, close it.`}>
      {one ? <LedgerCheckView key={one.party_id} row={one} list={list} back={() => setAt(null)} again={again} /> : (
        <div className="space-y-4" data-testid="year-ledgers">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Which ones">
            {ORDER.map((s) => <button key={s} type="button" aria-pressed={only === s} onClick={() => setOnly(only === s ? '' : s)} className={`rounded-[12px] border px-4 py-2.5 text-left hover:bg-surface-2 ${only === s ? 'border-primary bg-surface-2' : 'border-line'}`}>
              <span className="flex items-center gap-1.5 text-[12.5px] text-muted"><i aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: STATE[s].tone }} />{STATE[s].label}</span><b className="text-[20px] tabular-nums text-heading">{count(s)}</b></button>)}
          </div>
          {sent ? (
            <div role="status" className="flex flex-wrap items-center gap-3 rounded-[12px] border border-primary px-4 py-3 text-sm">
              <span className="min-w-0 flex-1">Did the {sent.how === 'Mail' ? 'mail' : 'message'} to <b>{sent.who}</b> go?</span>
              <Button size="sm" onClick={() => mark(sent.ids, sent.how)}>Yes, mark as asked</Button><Button size="sm" variant="secondary" onClick={() => setSent(null)}>Not sent</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customer" placeholder="Search customer" className="min-h-10 min-w-[180px] flex-1 rounded-btn border border-line bg-surface px-3 text-sm" />
              {use && all.length > 1 && <Button onClick={() => write(all)}><span className="inline-flex items-center gap-2"><Mail size={15} />Mail all not asked yet ({all.length})</span></Button>}
            </div>
          )}
          {!rows.length && <p className="py-6 text-center text-sm text-muted">{list.rows.length ? 'Nothing here.' : 'No customer has been invoiced this year yet.'}</p>}
          <ul className="divide-y divide-line rounded-[12px] border border-line">
            {rows.map((r) => (
              <li key={r.party_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 lg:grid lg:grid-cols-[minmax(0,1fr)_172px_496px]" data-testid={`yl-${r.state}`}>
                <span className="min-w-[200px] flex-1 lg:min-w-0">
                  <b className="block text-[14px] text-heading">{r.name}</b>
                  <span className="block text-[12.5px] text-muted">Invoiced {inr(r.invoiced)} · Received {inr(r.received)}</span>
                </span>
                <span className="min-w-[170px] break-words text-[12.5px] lg:min-w-0">
                  <span className="flex items-center gap-1.5 font-medium" style={{ color: STATE[r.state].tone }}><i aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: STATE[r.state].tone }} />{r.skipped ? 'Closed without ledger' : STATE[r.state].label}</span>
                  <span className="block text-muted">{r.state === 'asked' ? `${r.asked_how}, ${fmtDay(r.asked_at)}${r.asked_times > 1 ? `, ${r.asked_times} times` : ''}` : r.state === 'received' ? (r.differences ? `${r.differences} difference${r.differences === 1 ? '' : 's'}` : 'All lines match') : r.state === 'closed' ? `${r.closed_by}, ${fmtDay(r.closed_at)}` : r.email ?? r.phone ?? 'No mail or phone saved'}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 lg:justify-end">
                  {use && (r.state === 'todo' || r.state === 'asked') && <>
                    <button type="button" className={small} onClick={() => write([r])}><Mail size={14} />{r.state === 'asked' ? 'Ask again' : 'Mail'}</button>
                    {waNumber(r.phone) && <button type="button" className={small} onClick={() => chat(r)}><MessageCircle size={14} />WhatsApp</button>}
                    {r.state === 'todo' && <button type="button" className={small} onClick={() => void mark([r.party_id], 'Phone or in person')}><Phone size={14} />Asked by phone</button>}
                    <button type="button" className={small} onClick={() => setAt(r.party_id)}><Upload size={14} />Upload ledger</button>
                  </>}
                  {(r.state === 'received' || r.state === 'closed' || !use) && <button type="button" className={small} onClick={() => setAt(r.party_id)}>{r.state === 'received' && use ? <Check size={14} /> : <FileText size={14} />}{r.state === 'received' && use ? 'Check and close' : 'Open'}</button>}
                </span>
              </li>
            ))}
          </ul>
          {todo === 0 && list.rows.length > 0 && <p className="text-[12.5px] text-muted">Everyone is asked. This list comes back once a day until the last customer is closed.</p>}
        </div>
      )}
    </Modal>
  )
}
