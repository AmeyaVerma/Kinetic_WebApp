import { useCallback, useEffect, useState } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { fmtDateTime } from '../../lib/dates'
import { hideSent, loadSent, newestSent, sendToCustomer, type SentDoc, type SentSlot } from '../../lib/klPortalDocs'
import { Button } from '../ui/Button'

/** What the customer was sent on this booking, read again every 20 seconds while the page is open. null until read. */
export function useSent(bookingId: string | null | undefined, on: boolean, again: unknown = null) {
  const [rows, setRows] = useState<SentDoc[] | null>(null)
  const load = useCallback(async () => { if (!bookingId || !on) return; const r = await loadSent(bookingId); if (r) setRows(r) }, [bookingId, on])
  useEffect(() => {
    setRows(null)
    if (!bookingId || !on) return
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 20000)
    return () => window.clearInterval(t)
  }, [bookingId, on, load])
  useEffect(() => { void load() }, [load, again])
  return { rows, load }
}

/** One document of an NVOCC booking to the customer portal (rule 17): nothing goes without this press. Take back hides it again. */
export function SendToCustomer({ bookingId, slot, make, disabled, why, onSent }: {
  bookingId: string; slot: SentSlot; make: () => Promise<{ blob: Blob; name: string }>; disabled?: boolean; why?: string; onSent?: () => void
}) {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const { rows, load } = useSent(bookingId, true)
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const last = rows ? newestSent(rows, slot) : null
  const run = async (job: () => Promise<string | null>) => {
    setBusy(true); setErr('')
    const e = await job().catch((x: unknown) => (x instanceof Error && x.message ? x.message : 'The file could not be made just now. Try again.'))
    setErr(e ?? ''); await load(); setBusy(false)
    if (!e) onSent?.()
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={`send-${slot}`}>
      <Button size="sm" variant="secondary" disabled={busy || disabled || !tenant} why={busy ? 'One moment' : why} onClick={() => void run(async () => { const f = await make(); return sendToCustomer(tenant!, bookingId, slot, null, f.blob, f.name) })}>{busy ? 'One moment…' : last ? 'Send again' : 'Send to customer'}</Button>
      {last && <span className="text-[12px] text-text-muted">Sent {fmtDateTime(last.sent_at)}{last.sent_by_name ? ` by ${last.sent_by_name}` : ''} · <button type="button" className="font-medium text-link hover:underline" disabled={busy} onClick={() => void run(() => hideSent(last.id))}>Take back</button></span>}
      {err && <span role="alert" className="w-full text-[12.5px] font-medium text-danger">{err}</span>}
    </span>
  )
}
