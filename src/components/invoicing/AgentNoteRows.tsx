import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { loadBookingAgentNotes, openAgentNoteRow } from '../../lib/agentNotes'
import { fmtDate } from '../../lib/dates'
import { owedAmount } from '../../lib/outstandingByCustomer'
import { useAuthStore } from '../../store/useAuthStore'
import { AgentNoteButtons } from '../soa/AgentDebitNote'
import { ReadFailed } from '../ui/ReadFailed'
import { toastError, toastOk } from '../ui/Toast'

type Notes = Awaited<ReturnType<typeof loadBookingAgentNotes>>

/** The agent debit notes of this booking. Nothing is asked when the reader is not an Admin, and the database gives them to Admins only. */
export function useBookingAgentNotes(on: boolean, kinetic: boolean, booking: { id: string; ref: string } | undefined) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const [got, setGot] = useState<(Notes & { of: string }) | null>(null)
  const id = booking?.id, ref = booking?.ref
  const reload = useCallback(async () => {
    if (!on || !tenant || !id || !ref) return
    const n = await loadBookingAgentNotes(tenant, { id, ref }, kinetic)
    setGot({ ...n, of: id })
  }, [on, tenant, id, ref, kinetic])
  useEffect(() => { void reload() }, [reload])
  const mine = on && got?.of === id ? got : null
  return { rows: mine?.rows ?? [], failed: !!mine?.failed, reload }
}

/** Debit notes to an agent as rows of a booking's Invoicing list. The amount is the whole note, so a note for several shipments says how many. */
export function AgentNoteRows({ notes, docsCol, cols }: { notes: ReturnType<typeof useBookingAgentNotes>; docsCol: boolean; cols: number }) {
  const cell = 'px-3 py-2.5 text-[13px]', money = 'px-3 py-2.5 text-right font-mono text-[13px]'
  return (
    <>
      {notes.rows.map((n) => (
        <tr key={n.id} className="border-b border-line" data-testid="agent-note-row">
          <td className="px-3 py-2.5"><span className="whitespace-nowrap rounded-badge bg-was px-2 py-0.5 text-[10px] font-bold text-wa">AGENT DEBIT NOTE</span></td>
          <td className={`${cell} text-heading`}>
            <button type="button" className="font-medium text-link hover:underline" title="Open the PDF" onClick={async () => { const bad = await openAgentNoteRow(n); if (bad) toastError(bad) }}>{n.no}</button>
            {n.label && <span className="block text-xs text-muted">{n.label}</span>}
            {n.count > 1 && <span className="block text-xs text-muted">One note for {n.count} bookings</span>}
          </td>
          <td className={cell}>{fmtDate(n.date)}</td>
          <td className={cell}>{n.agent}</td>
          <td className={money}>{owedAmount(n.currency, n.amount)}</td>
          <td className={money}>{owedAmount(n.currency, 0)}</td>
          <td className={money}>{n.currency} {owedAmount(n.currency, n.amount)}</td>
          <td className={`${cell} font-semibold ${n.cancelled ? 'text-muted' : 'text-in'}`}>{n.cancelled ? 'Cancelled' : 'On SOA'}</td>
          {docsCol && <td className="px-3 py-2.5"><span className="text-muted">—</span></td>}
          <td className={cell}>
            <span className="inline-flex flex-wrap items-center gap-x-3">
              {n.from === 'agent_debit_notes' && !n.cancelled
                ? <AgentNoteButtons id={n.id} no={n.no} canCancel onChanged={(said) => { toastOk(said); void notes.reload() }} onError={toastError} />
                : <button type="button" className="text-[13px] font-semibold text-link hover:underline" onClick={async () => { const bad = await openAgentNoteRow(n); if (bad) toastError(bad) }}>Open PDF</button>}
              {!n.cancelled && <Link to={n.soa} className="text-[13px] font-semibold text-link hover:underline">SOA</Link>}
            </span>
          </td>
        </tr>
      ))}
      {notes.failed && <tr><td colSpan={cols} className="py-2"><ReadFailed old={false} what="The debit notes to agents" again={notes.reload} /></td></tr>}
    </>
  )
}
