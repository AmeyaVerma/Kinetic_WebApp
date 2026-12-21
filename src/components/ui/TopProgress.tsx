import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { isUnreachableNow, serverReachable, setUnreachable } from '../../lib/maintenance'
import { MTick, useExit } from './motionKit'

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
 */
export function ConnectionBanner() {
  const [offline, setOffline] = useState(offlineNow)
  const [back, setBack] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    let was = offlineNow()
    const off = () => { if (t) clearTimeout(t); was = true; setBack(false); setOffline(true) }
    const on = () => {
      if (was) { setBack(true); if (t) clearTimeout(t); t = setTimeout(() => setBack(false), 2000) }
      was = false
      setOffline(false)
    }
    window.addEventListener('offline', off)
    window.addEventListener('online', on)
    return () => { window.removeEventListener('offline', off); window.removeEventListener('online', on); if (t) clearTimeout(t) }
  }, [])
  const want = offline || back
  const bar = useExit(want, 200)
  const rks = typeof document !== 'undefined' && ['rks', 'fedrex', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '')
  if (!rks || !bar.show) return null
  const green = !offline
  return (
    <div role="status" aria-live="polite" data-testid="connection-banner"
      className={`${bar.closing ? 'm-x-topbanner' : 'm-topbanner-in'} pointer-events-auto flex items-center gap-2 rounded-card px-4 py-2 text-fs-body font-semibold text-white shadow-[var(--sh)] ${green ? 'bg-ok' : 'bg-danger'}`}>
      {green ? <><MTick size={15} /> Back online</> : "No connection. Changes will wait until you're back."}
    </div>
  )
}
