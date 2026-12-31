import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Modal } from '../ui/Modal'
import { Button } from '../ui/Button'
import { askText } from '../ui/askText'
import { toastError, toastOk } from '../ui/Toast'
import { fmtDate, inr } from '../../lib/cfs/core'
import { markEntered, partSums, PART_HELP, PARTS, pickRows, useZohoNotClosed, type NotClosed, type ZohoPart } from '../../lib/zohoNotClosed'
import { Card, ErrorLine, ExportBar, Input, Table, Td, Tr } from './ui'

/** kr/109: "Not closed in Zoho" on Fedrex's Finance home. The same list as RKS and Kinetic, on Fedrex's own invoices, notes, bills and bank lines. */
export function CfsZohoNotClosed({ connected, state }: { connected: boolean; state: ReturnType<typeof useZohoNotClosed> }) {
  const { rows, error, again } = state
  const [open, setOpen] = useState<'' | 'all' | ZohoPart>(''), [q, setQ] = useState('')
  if (rows === null) return error ? <ErrorLine msg={error} /> : null
  const sums = rows ? partSums(rows) : [], n = rows?.length ?? 0, list = rows && open ? pickRows(rows, open, q) : []
  const link = (r: NotClosed) => (r.part === 'bank' ? '/cfs/bank' : r.part.startsWith('bill') ? '/cfs/bills' : r.ref ? `/cfs/invoices/${r.ref}` : '/cfs/invoices')
  const mark = async (r: NotClosed) => {
    const no = await askText(`${r.number}: entered in Zoho`, { label: 'Its number in Zoho', okLabel: 'Save' })
    if (!no?.trim()) return
    const why = await markEntered(r, no.trim()); if (why) { toastError(why); return }
    toastOk(`${r.number} is off the list.`); again()
  }
  const pill = (on: boolean) => `rounded-full border px-3 py-1 text-[12.5px] font-medium ${on ? 'border-acc bg-acc text-white' : 'border-line text-mut hover:text-ink'}`
  return (
    <>
      <Card title="Not closed in Zoho" right={n ? <button type="button" className="font-semibold text-acc hover:underline" onClick={() => setOpen('all')}>Open the list ({n})</button> : undefined}>
        <p className="mb-3 text-[13px] text-mut">{!rows ? 'Reading…' : !n ? 'Nothing is open.' : connected ? 'Everything still open, missing or not matched.' : 'Zoho is not connected, so this shows what is issued here and not yet entered there.'}</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {sums.map((p) => (
            <button key={p.key} type="button" onClick={() => setOpen(p.key)} className="rounded-[12px] border border-line px-4 py-3 text-left hover:bg-hov">
              <span className="block text-[12.5px] text-mut">{p.label}</span><span className="text-[20px] font-bold text-ink">{p.count}</span>{Math.abs(p.inr) >= 1 && <span className="ml-2 text-[12.5px] text-mut">₹ {inr(p.inr)}</span>}
            </button>
          ))}
        </div>
      </Card>
      <Modal wide open={!!open && n > 0} onClose={() => { setOpen(''); setQ('') }} title="Not closed in Zoho" subtitle={open ? (!connected && open === 'all' ? 'Oldest first.' : PART_HELP[open]) : undefined}>
        <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="Which ones">
          <button type="button" aria-pressed={open === 'all'} onClick={() => setOpen('all')} className={pill(open === 'all')}>All {n}</button>
          {sums.map((p) => <button key={p.key} type="button" aria-pressed={open === p.key} onClick={() => setOpen(p.key)} className={pill(open === p.key)}>{p.label} {p.count}</button>)}
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search this list" placeholder="Search number, name or amount" />
          <span className="ml-auto flex gap-2"><ExportBar name="fedrex-not-closed-in-zoho" headers={['Number', 'Where', 'Type', 'Party', 'Date', 'Days', 'Amount', 'What to do']} money={[6]}
            rows={list.map((r) => [r.number, PARTS.find((p) => p.key === r.part)!.label, r.doc_kind, r.party, fmtDate(r.doc_date), r.days_open, r.open_amount, r.note])} /></span>
        </div>
        <Table head={['Number', 'Type', 'Party', 'Date', 'Days', 'Amount', 'What to do']} empty={q ? 'Nothing matches the search.' : 'Nothing is open here.'}>
          {list.slice(0, 500).map((r) => (
            <Tr key={r.part + r.doc_id}><Td bold><Link to={link(r)} className="text-acc hover:underline">{r.number}</Link></Td><Td>{r.doc_kind}</Td><Td>{r.party}</Td><Td>{fmtDate(r.doc_date)}</Td><Td right>{r.days_open}</Td><Td right>{inr(r.open_amount)}</Td>
              <Td><span className="block">{r.note}</span>{r.can_mark && <Button size="sm" variant="secondary" className="mt-1" onClick={() => void mark(r)}>Entered in Zoho</Button>}</Td></Tr>
          ))}
        </Table>
        {list.length > 500 && <p className="mt-2 text-[12.5px] text-mut">The first 500 of {list.length}. Search, or take the Excel for all.</p>}
      </Modal>
    </>
  )
}
