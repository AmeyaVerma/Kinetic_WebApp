import { useEffect, useState } from 'react'
import { ArrowRight, ChevronDown, GitCompare } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDayTime } from '../ui/format'
import { invoiceChanges, type Change, type InvoiceSnap } from '../../lib/invoiceChanges'

/** On the approval of a proforma that was sent before (F123): what is different this time, old and new. Nothing shows on a first round. */
export function WhatChanged({ approvalId, on }: { approvalId: string; on: boolean }) {
  const [data, setData] = useState<{ list: Change[]; at: string } | null>(null)
  const [open, setOpen] = useState(() => window.innerWidth >= 1024) // closed on a phone, where the invoice needs the room; the count shows
  useEffect(() => {
    setData(null)
    if (!on) return
    let live = true
    void Promise.resolve(supabase.rpc('rks_invoice_approval_changes', { p_approval: approvalId })).then(({ data: d }) => {
      const x = d as { was: InvoiceSnap; now: InvoiceSnap; was_at: string } | null
      if (live && x) setData({ list: invoiceChanges(x.was, x.now), at: x.was_at })
    }, () => undefined)
    return () => { live = false }
  }, [approvalId, on])
  if (!data) return null
  const n = data.list.length
  return (
    <section aria-label="What changed since it was last sent" data-testid="approval-changes" className="border-b border-border px-3 md:px-5">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-h-11 w-full items-center gap-2 text-left text-[14px]">
        <GitCompare size={17} className="shrink-0 text-accent" aria-hidden="true" />
        <span className="min-w-0 flex-1 font-semibold text-text">{n ? `${n} change${n === 1 ? '' : 's'} since it was sent on ${fmtDayTime(data.at)}` : `Sent again with no change since ${fmtDayTime(data.at)}`}</span>
        {n > 0 && <ChevronDown size={17} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />}
      </button>
      {open && n > 0 && (
        <ul className="max-h-[28vh] space-y-1.5 overflow-y-auto pb-3 text-[14px] leading-snug">
          {data.list.map((c, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="min-w-0 break-words font-medium text-text">{c.what}</span>
              <span className="min-w-0 break-words text-text-muted">{c.was == null ? 'Not there before' : <s>{c.was}</s>}</span>
              <ArrowRight size={13} className="shrink-0 self-center text-text-muted" aria-label="to" />
              <b className={`min-w-0 break-words font-semibold ${c.now == null ? 'text-danger' : 'text-text'}`}>{c.now ?? 'Removed'}</b>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
