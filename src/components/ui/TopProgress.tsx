import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { isUnreachableNow, serverReachable, setUnreachable } from '../../lib/maintenance'
import { MTick, useExit } from './motionKit'
import { clearLost, connectionWords, useLostAction } from '../../lib/connectionNote'

/**
 * The 3 px emerald-to-blue line at the top (Launch kit A). It shows on every route change and on any request to the server that takes more than 300 ms,
 * and fades out when done. Requests are counted by wrapping fetch once.
 */
let inflight = 0
const listeners = new Set<() => void>()
let wrapped = false

/**
 * "We can't reach the ERP" is shown only when the failure is CONFIRMED: 3 failed requests within 10 seconds AND a failed health check.
 * It is hidden again only by a successful health check. One stray failed request never flashes the page.
 */
const failures: number[] = []
let checking = false
let lastRecover = 0
const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false
async function confirmDown() {
  // Motion 73: with the browser offline the "No connection" banner says it; the full "We can't reach the ERP" page is for a server that is down
  if (checking || offlineNow()) return
  checking = true
  try { if (!(await serverReachable())) setUnreachable(true) } finally { checking = false }
}
function noteFailure() {
  if (offlineNow()) return
  const now = Date.now()
  failures.push(now)
  while (failures.length && now - failures[0] > 10_000) failures.shift()
  if (failures.length >= 3) void confirmDown()
}
async function noteSuccess() {
  failures.length = 0
  const now = Date.now()
  if (now - lastRecover < 3000) return
  lastRecover = now
  if (await serverReachable()) setUnreachable(false)
}
function wrapFetch() {
  if (wrapped || typeof window === 'undefined') return
  wrapped = true
  const orig = window.fetch.bind(window)
  window.fetch = (...args: Parameters<typeof fetch>) => {
    const url = String(args[0] instanceof Request ? args[0].url : args[0])
    const track = /supabase\.co|\/functions\/v1\//.test(url) && !/\/realtime\/|\/auth\/v1\/health/.test(url)
    if (!track) return orig(...args)
    inflight++; listeners.forEach((f) => f())
    return orig(...args).then((r) => { if (r.status < 500) { if (isUnreachableNow()) void noteSuccess(); else failures.length = 0 } else noteFailure(); return r }, (e) => { if (!(e instanceof DOMException && e.name === 'AbortError')) noteFailure(); throw e }).finally(() => { inflight = Math.max(0, inflight - 1); listeners.forEach((f) => f()) })
  }
}

export function TopProgress() {
  const loc = useLocation()
  const [on, setOn] = useState(false)
  const [pct, setPct] = useState(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const routeUntil = useRef(0)

  useEffect(() => {
    wrapFetch()
    let showT: ReturnType<typeof setTimeout> | null = null
    const check = () => {
      if (inflight > 0) {
        if (!showT && !on) showT = setTimeout(() => { if (inflight > 0) { setOn(true); setPct(20) } showT = null }, 300)
      } else if (Date.now() >= routeUntil.current) { finish() }
    }
    listeners.add(check)
    return () => { listeners.delete(check); if (showT) clearTimeout(showT) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on])

  const finish = () => { setPct(100); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { setOn(false); setPct(0) }, 350) }

  // a route change always shows the line briefly
  useEffect(() => {
    routeUntil.current = Date.now() + 450
    setOn(true); setPct(35)
    const t = setTimeout(() => { if (inflight === 0) finish() }, 480)
    return () => clearTimeout(t)
  }, [loc.pathname])

  // creep forward while waiting
  useEffect(() => {
    if (!on || pct >= 90 || pct === 100) return
    const t = setTimeout(() => setPct((p) => Math.min(90, p + (90 - p) * 0.15)), 250)
    return () => clearTimeout(t)
  }, [on, pct])

  return (
    <div className="pointer-events-none fixed left-0 right-0 top-0 z-[100] h-[3px]" aria-hidden="true" style={{ opacity: on ? 1 : 0, transition: 'opacity 300ms ease' }}>
      <div className="h-full" style={{ width: `${pct}%`, background: 'linear-gradient(90deg, #10B981, #3B82F6)', transition: 'width 250ms ease-out' }} />
    </div>
  )
}

/**
 * Motion 73 (RKS): the browser lost its connection. A red banner slides down from the top ("No connection"); when the
 * connection comes back it turns green with a tick for 2 s and slides away. It sits beside the line above and the
 * "We can't reach the ERP" page, which is kept for a server that is down while the browser is online (see confirmDown).
 * F201: when something the person did was lost, the same bar says so and stays until they have read it. "Try again" only tries the connection:
 * nothing is sent a second time, or a payment could be saved twice.
 */
export function ConnectionBanner() {
  const [offline, setOffline] = useState(offlineNow)
  const [back, setBack] = useState(false)
  const [trying, setTrying] = useState(false)
  const lost = useLostAction()
  const lostNow = useRef(lost)
  lostNow.current = lost
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isBack = () => {
    setOffline(false)
    if (lostNow.current?.slow) return
    setBack(true)
    if (hide.current) clearTimeout(hide.current)
    if (!lostNow.current) hide.current = setTimeout(() => setBack(false), 2000)
  }
  useEffect(() => {
    let was = offlineNow()
    const off = () => { if (hide.current) clearTimeout(hide.current); was = true; setBack(false); setOffline(true) }
    const on = () => { if (was || lostNow.current) isBack(); was = false }
    window.addEventListener('offline', off)
    window.addEventListener('online', on)
    return () => { window.removeEventListener('offline', off); window.removeEventListener('online', on); if (hide.current) clearTimeout(hide.current) }
  }, [])
  // a new loss after "Back online" turns the bar red again
  useEffect(() => { if (lost) { if (hide.current) clearTimeout(hide.current); setBack(false) } }, [lost])
  const tryAgain = async () => { setTrying(true); const ok = !offlineNow() && (await serverReachable()); setTrying(false); if (ok) isBack() }
  const close = () => { clearLost(); setBack(false) }
  const slow = !!lost?.slow && !offline
  const path = useLocation().pathname
  useEffect(() => { if (lostNow.current?.slow) clearLost() }, [path]) // another page loads by itself
  const want = offline || back || !!lost
  const bar = useExit(want, 200)
  const words = connectionWords(offline, lost, back)
  const last = useRef({ words, back })
  if (want) last.current = { words, back } // the bar keeps its words while it slides away
  const rks = typeof document !== 'undefined' && ['rks', 'fedrex', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '')
  if (!rks || !bar.show) return null
  const green = last.current.back
  const btn = 'press min-h-8 shrink-0 rounded-btn bg-white/95 px-3 text-fs-table font-semibold text-slate-900 disabled:opacity-60 max-md:min-h-10'
  return (
    <div role={lost ? 'alert' : 'status'} aria-live="polite" data-testid="connection-banner"
      className={`${bar.closing ? 'm-x-topbanner' : 'm-topbanner-in'} pointer-events-auto flex max-w-full items-center gap-3 rounded-card px-4 py-2 text-fs-body font-semibold text-white shadow-[var(--sh)] ${green ? 'bg-ok' : 'bg-danger'}`}>
      {green && <MTick size={15} />}
      <span className="min-w-0">{last.current.words}</span>
      {!green && <button type="button" className={btn} disabled={trying} onClick={() => (slow ? window.location.reload() : void tryAgain())}>{slow ? 'Retry' : trying ? 'Trying…' : 'Try again'}</button>}
      {slow && <button type="button" className={btn} onClick={close}>Close</button>}
      {green && lost && <button type="button" className={btn} onClick={close}>OK</button>}
    </div>
  )
}
