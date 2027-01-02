import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, CheckCircle2, ListChecks } from 'lucide-react'
import { Modal } from '../../ui/Modal'
import { fmtDay } from '../../ui/format'
import { askText } from '../../ui/askText'
import { toastError, toastOk } from '../../ui/Toast'
import { useUrlParam } from '../../../lib/useUrlState'
import { useNoZoho } from '../../../lib/zohoState'
import { markEntered, partSums, PART_HELP, PARTS, pickRows, useZohoNotClosed, type NotClosed, type ZohoPart } from '../../../lib/zohoNotClosed'
import { amountIn } from '../shared'
import { FinTable, RuleNote, type FinCol } from './ui'
import { inrShort } from './staffFinanceCalc'
import { useBackState } from '../../../lib/backState'

type Pick = '' | 'all' | ZohoPart
const pathOf = (r: NotClosed) => (r.part === 'bank' ? '/finance/bank?only=unmatched' : r.ref ? `/${r.freight ? 'freight' : 'nvocc'}/${encodeURIComponent(r.ref)}${r.part === 'bill_open' || r.part === 'bill_missing' ? '' : '?tab=invoicing'}` : undefined)

/** kr/109 (Siddharth, 30 Dec): "there are a lot of things not closed in zoho yet, we need a list of all that in the finance section". The card counts per part; a press opens the list on that part. */
export function ZohoNotClosedCard() {
  const nav = useNavigate(), off = useNoZoho()
  const { rows, error, again } = useZohoNotClosed()
  const [open, setOpen] = useUrlParam<Pick>('znot', '', (v) => v === 'all' || PARTS.some((p) => p.key === v))
  const [q, setQ] = useBackState('zoho-not-closed.q', '')
  if (rows === null) return error ? <section className="rounded-[14px] border border-border bg-surface px-5 py-4 text-[12.5px] text-danger">{error} <button type="button" className="font-medium text-accent hover:underline" onClick={again}>Try again</button></section> : null
  const sums = rows ? partSums(rows) : [], n = rows?.length ?? 0
  const list = rows && open ? pickRows(rows, open, q) : []
  const mark = async (r: NotClosed) => {
    const no = await askText(`${r.number}: entered in Zoho`, { label: 'Its number in Zoho', okLabel: 'Save' })
    if (!no?.trim()) return
    const why = await markEntered(r, no.trim())
    if (why) { toastError(why); return }
    toastOk(`${r.number} is off the list.`); again()
  }
  const cols: FinCol<NotClosed>[] = [
    { key: 'no', label: open === 'bank' ? 'Bank line' : 'Number', value: (r) => r.number },
    ...(open === 'all' ? [{ key: 'part', label: 'Where', value: (r: NotClosed) => PARTS.find((p) => p.key === r.part)!.label }] : []),
    { key: 'kind', label: 'Type', value: (r) => r.doc_kind },
    { key: 'party', label: open === 'bank' ? 'Reference' : 'Customer or vendor', value: (r) => r.party },
    { key: 'date', label: 'Date', value: (r) => r.doc_date ?? '', render: (r) => fmtDay(r.doc_date) },
    { key: 'days', label: 'Days', num: true, value: (r) => r.days_open, render: (r) => <span className={r.days_open > 30 ? 'text-danger' : undefined}>{r.days_open}</span> },
    { key: 'open', label: 'Open amount', num: true, value: (r) => r.open_inr, render: (r) => (r.part === 'bill_missing' && !r.open_amount ? '' : <b>{amountIn(r.currency, r.open_amount)}</b>) },
    { key: 'ref', label: 'Booking', value: (r) => r.ref ?? '' },
    { key: 'note', label: 'What to do', value: (r) => r.note, own: true, render: (r) => (
      <span className="inline-block min-w-[190px] whitespace-normal py-1">{r.note}
        {r.can_mark && <button type="button" onClick={(e) => { e.stopPropagation(); void mark(r) }} className="mt-1 block whitespace-nowrap rounded-btn border border-border px-2 py-1 text-[12px] font-medium text-accent hover:bg-surface-head">Entered in Zoho</button>}
      </span>) },
  ]
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-[12px] font-medium ${on ? 'border-accent bg-accent text-accent-ink' : 'border-border text-text-2 hover:text-text'}`
  return (
    <>
      <section className="rounded-[14px] border bg-surface px-5 pb-3 pt-4" data-testid="zoho-not-closed" style={{ borderColor: `color-mix(in srgb, ${n ? 'var(--warning)' : 'var(--border)'} 55%, transparent)` }}>
        <button type="button" disabled={!n} onClick={() => setOpen('all')} className="group flex w-full items-center gap-3 rounded-[8px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
          <span style={{ color: n ? 'var(--warning)' : 'var(--success)' }}>{n || !rows ? <ListChecks size={16} /> : <CheckCircle2 size={16} />}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-text">Not closed in Zoho</span>
            <span className="block text-[12px] text-text-muted">{!rows ? 'Reading…' : off ? 'Zoho is not connected, so this shows what is issued here and not yet entered there.' : n ? 'Everything still open, missing or not matched.' : 'Nothing is open.'}</span>
          </span>
          {n > 0 && <span className="flex items-center gap-2 text-[24px] font-bold tabular-nums text-text">{n}<ArrowUpRight size={15} className="text-text-muted transition group-hover:text-accent" /></span>}
        </button>
        {sums.length > 0 && (
          <div className="mt-3 grid gap-x-4 border-t border-border pt-2 sm:grid-cols-2 xl:grid-cols-3">
            {sums.map((p) => (
              <button key={p.key} type="button" onClick={() => setOpen(p.key)} data-testid={`znot-${p.key}`} className="rounded-[8px] px-2 py-2 text-left hover:bg-surface-head focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                <span className="block text-[12px] text-text-2">{p.label}</span>
                <span className="text-[17px] font-semibold tabular-nums text-text">{p.count}</span>
                {Math.abs(p.inr) >= 1 && <span className="ml-2 text-[12px] tabular-nums text-text-muted">{inrShort(p.inr)}</span>}
              </button>
            ))}
          </div>
        )}
      </section>
      <Modal wide open={!!open && n > 0} onClose={() => { setOpen(''); setQ('') }} title="Not closed in Zoho" subtitle={open ? (off && open === 'all' ? 'Oldest first.' : PART_HELP[open]) : undefined}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which ones">
            <button type="button" aria-pressed={open === 'all'} onClick={() => setOpen('all')} className={pill(open === 'all')}>All {n}</button>
            {sums.map((p) => <button key={p.key} type="button" aria-pressed={open === p.key} onClick={() => setOpen(p.key)} className={pill(open === p.key)}>{p.label} {p.count}</button>)}
          </div>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" placeholder="Search number, name, booking or amount" className="w-full rounded-btn border border-border bg-surface px-3 py-2 text-[13px] text-text sm:max-w-sm" />
          <FinTable key={open} title={open === 'all' ? 'Not closed in Zoho' : PARTS.find((p) => p.key === open)?.label ?? ''} rows={list} cols={cols} initialSort={{ col: 'days', desc: true }} empty={q ? 'Nothing matches the search.' : 'Nothing is open here.'}
            href={pathOf} onRow={(r) => { const to = pathOf(r); if (to) nav(to) }} />
          <RuleNote>{off ? 'Zoho is not connected. Once a line is entered in Zoho by hand, press "Entered in Zoho" and type its number there.' : 'Read from the ERP\'s copy of Zoho Books, a few minutes old.'} A press on a line opens its booking.</RuleNote>
        </div>
      </Modal>
    </>
  )
}
