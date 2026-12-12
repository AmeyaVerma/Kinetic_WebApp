import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { Button } from '../ui/Button'
import { klRpc } from '../../pages/kinetic/klRelease'

/**
 * P11 (Kinetic NVOCC, SQL 1012): a hazardous booking waits for an Admin before its CRO or House BL can be issued. This line
 * says where it stands and, after a decline, lets the booking's people ask again. The database refuses the CRO and the BL
 * on its own; this only explains why. Shows nothing until 1012 is applied, or when the booking is clear.
 */
export function KlHazGate({ bookingId }: { bookingId: string }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    const r = await klRpc('kl_haz_problem', { p_booking: bookingId })
    setProblem(r.missing || r.error ? null : ((r.data as string | null) ?? null))
  }, [bookingId])
  useEffect(() => { void load() }, [load])
  if (!problem) return msg ? <p className="text-fs-caption text-accent">{msg}</p> : null
  const declined = /declined/i.test(problem)
  const askAgain = async () => {
    setBusy(true); setMsg('')
    const r = await klRpc('kl_request_haz_approval', { p_booking: bookingId })
    setBusy(false)
    if (r.error) { setMsg(r.error); return }
    setMsg('Sent to an Admin. The CRO and BL open once it is approved.')
    await load()
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-chip-hold-bg px-4 py-3 text-fs-body text-chip-hold-fg" data-testid="kl-haz-gate">
      <ShieldAlert size={16} className="shrink-0" />
      <span className="min-w-0 flex-1">{problem}{!declined && <> <Link to="/approvals" className="underline">Open Approvals</Link></>}</span>
      {declined && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void askAgain()}>Ask again</Button>}
      {msg && <span className="w-full text-fs-caption">{msg}</span>}
    </div>
  )
}
