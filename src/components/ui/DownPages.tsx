import { useCallback, useEffect, useState } from 'react'
import { serverReachable, setUnreachable, useUnreachable } from '../../lib/maintenance'
import { timeAt } from '../../lib/klClock'

/** The two down pages from the Launch kit: the planned upgrade (switched on by an Admin) and the automatic "can't reach the ERP" page. Plain words, no error codes. */
const card = 'w-full max-w-lg rounded-[20px] border border-line bg-surface p-8 text-center shadow-[0_8px_30px_rgba(15,23,42,0.08)]'

function useCountdown(endsAt: string | null) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  if (!endsAt) return null
  const left = Math.max(0, Math.floor((new Date(endsAt).getTime() - now) / 1000))
  return { min: Math.floor(left / 60), sec: left % 60, over: left === 0 }
}

export function PlannedDownPage({ message, endsAt }: { message: string | null; endsAt: string | null }) {
  const cd = useCountdown(endsAt)
  const back = endsAt ? timeAt(endsAt, () => new Date(endsAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })) + ' IST' : null
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-6" role="status">
      <div className={card}>
        <span className="mb-4 inline-flex rounded-full bg-was px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-wa">Scheduled upgrade</span>
        <h1 className="font-display text-2xl font-bold text-heading">We're upgrading the ERP</h1>
        <p className="mt-3 text-sm text-body">{message || 'New features are going in.'} Your bookings, invoices and documents are safe.{back ? <> Back by <b>{back}</b>.</> : null}</p>
        {cd && !cd.over && (
          <div className="mx-auto mt-5 flex w-fit gap-4" aria-label="Time remaining">
            <div className="rounded-btn bg-surface-2 px-4 py-2"><b className="font-mono text-2xl text-heading">{String(cd.min).padStart(2, '0')}</b><span className="ml-1 text-xs text-muted">min</span></div>
            <div className="rounded-btn bg-surface-2 px-4 py-2"><b className="font-mono text-2xl text-heading">{String(cd.sec).padStart(2, '0')}</b><span className="ml-1 text-xs text-muted">sec</span></div>
          </div>
        )}
        <ul className="mx-auto mt-5 grid max-w-xs gap-2 text-left text-sm text-body">
          <li className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-primary" />Backup taken</li>
          <li className="flex items-center gap-2"><span className="h-2 w-2 animate-pulse rounded-full bg-[#F59E0B]" />Applying the upgrade</li>
          <li className="flex items-center gap-2 text-muted"><span className="h-2 w-2 rounded-full bg-line" />Final checks</li>
        </ul>
        <p className="mt-5 text-xs text-muted">Urgent? Call +91 86559 44514. This page refreshes itself when we're back.</p>
      </div>
    </div>
  )
}

/** Shown over the app (the app stays mounted underneath, so typed form input is kept) while the server cannot be reached. Retries every 15 s. */
export function UnreachableOverlay() {
  const down = useUnreachable()
  const [left, setLeft] = useState(15)
  const [trying, setTrying] = useState(false)
  const retry = useCallback(async () => {
    setTrying(true)
    const ok = await serverReachable()
    setTrying(false)
    if (ok) setUnreachable(false); else setLeft(15)
  }, [])
  useEffect(() => {
    if (!down) return
    setLeft(15)
    const t = setInterval(() => setLeft((s) => { if (s <= 1) { void retry(); return 15 } return s - 1 }), 1000)
    return () => clearInterval(t)
  }, [down, retry])
  useEffect(() => {
    const on = () => { if (down) void retry() }
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [down, retry])
  if (!down) return null
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-bg/95 p-6 backdrop-blur-sm" role="alertdialog" aria-label="Connection problem">
      <div className={card}>
        <span className="mb-4 inline-flex rounded-full bg-ers px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-er">Connection problem</span>
        <h1 className="font-display text-2xl font-bold text-heading">We can't reach the ERP right now</h1>
        <p className="mt-3 text-sm text-body">This is usually your internet or a short server hiccup. Nothing you saved is lost. We'll try again by ourselves.</p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <button className="rounded-btn bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-60" disabled={trying} onClick={() => void retry()}>{trying ? 'Trying…' : 'Try again now'}</button>
          <span className="text-xs text-muted">Next try in {left} s</span>
        </div>
        <p className="mt-5 text-xs text-muted">The Admin team gets an alert automatically when the server is down.</p>
      </div>
    </div>
  )
}
