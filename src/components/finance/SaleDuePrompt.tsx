import { useNavigate } from 'react-router-dom'
import { create } from 'zustand'
import { useAccess } from '../../lib/access'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

/**
 * Siddharth, 23 Dec: "locals invoices when uploaded should show a pop up when sales invoice not made linked to it". Every place a line invoice is uploaded calls askForSale; the
 * window is drawn once, in the app's frame. The booking also stands on the Home card "Sales invoices yet to be made" until a sales invoice covers it.
 */
interface Due { ffId?: string; bookingId?: string; bookingRef?: string; kind: 'local' | 'freight'; files: number; /** NVOCC (SQL 3660): a terminal, haulage, depot or repair bill, not the line's */ vendor?: boolean }
const useDue = create<{ due: Due | null; set: (due: Due | null) => void }>((set) => ({ due: null, set: (due) => set({ due }) }))
export const askForSale = (due: Due) => { if (due.kind === 'local') useDue.getState().set(due) } // he asked for local invoices; the card counts the freight ones too

export function SaleDuePrompt() {
  const { due, set } = useDue()
  const nav = useNavigate()
  const access = useAccess()
  const mayMake = access.can('acc.invoice.create.use')
  const close = () => set(null)
  const go = (extra: string) => { const d = due; close(); if (d) nav(`${d.ffId ? `/freight/${d.ffId}` : `/nvocc/${encodeURIComponent(d.bookingRef ?? '')}`}?tab=invoicing${extra}`) }
  const many = (due?.files ?? 1) > 1
  const what = `${due?.vendor ? 'vendor' : `line ${due?.kind ?? 'local'}`} invoice${many ? 's' : ''}`
  return (
    <Modal open={!!due} onClose={close} title="No sales invoice yet"
      footer={mayMake
        ? <div className="flex flex-wrap justify-end gap-2"><Button variant="ghost" onClick={close}>Later</Button><Button variant="secondary" onClick={() => go('')}>Link to one already made</Button><Button onClick={() => go('&new=sales')} data-testid="sale-due-make">Make sales invoice</Button></div>
        : <div className="flex justify-end"><Button onClick={close}>OK</Button></div>}>
      <div className="space-y-2 text-fs-body text-text" data-testid="sale-due">
        <p>{many ? `The ${due?.files} ${what} are` : `The ${what} is`} uploaded, but no sales invoice is linked to {many ? 'them' : 'it'}.</p>
        <p className="text-text-muted">{mayMake ? 'Until one is, the booking stays on Home under "Sales invoices yet to be made".' : 'Accounts sees it on Home under "Sales invoices yet to be made".'}</p>
      </div>
    </Modal>
  )
}
