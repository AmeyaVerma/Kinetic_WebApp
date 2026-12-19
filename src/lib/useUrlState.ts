import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

/**
 * Ameya (19 Dec): a reload, or a copied link, opens the same page, tab and filters the person was on. Screen choices that
 * should survive a reload (the open tab, a report view, a picked record) live in the address as ?key=value, not only in
 * React state. The default value is left out of the address, so plain links stay as they were.
 *
 * Changing a value replaces the address (no new Back step) and keeps the page's history state, so "back to the list"
 * links that carry state keep working.
 */
export function useUrlParam<T extends string = string>(key: string, fallback: NoInfer<T>, ok?: (v: string) => boolean): [T, (v: T) => void] {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const raw = params.get(key)
  const value = (raw !== null && raw !== '' && (!ok || ok(raw)) ? raw : fallback) as T
  // read the newest address at call time, so two setters called in the same click do not undo each other
  const live = useRef(location)
  live.current = location
  const set = useCallback((v: T) => {
    const cur = new URLSearchParams(window.location.search)
    if (v === fallback || v === '' || v == null) cur.delete(key)
    else cur.set(key, v)
    const search = cur.toString()
    if (`?${search}` === window.location.search || (search === '' && window.location.search === '')) return
    navigate({ pathname: live.current.pathname, search: search ? `?${search}` : '', hash: live.current.hash }, { replace: true, state: live.current.state, preventScrollReset: true })
  }, [key, fallback, navigate])
  return [value, set]
}

/**
 * Keeps several screen values in the address at once (for screens that hold them in their own state, like a list's tab,
 * chip, drop-downs and search). `values` maps each address key to its current value; `defaults` are left out of the
 * address. Read them back with initialFromUrl on the first render.
 */
export function useUrlSync(values: Record<string, string | null | undefined>, defaults: Record<string, string> = {}) {
  const navigate = useNavigate()
  const location = useLocation()
  const live = useRef(location)
  live.current = location
  const sig = JSON.stringify(values)
  useEffect(() => {
    const cur = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(values)) {
      if (v == null || v === '' || v === defaults[k]) cur.delete(k)
      else cur.set(k, v)
    }
    const search = cur.toString()
    const now = window.location.search.replace(/^\?/, '')
    if (search === now) return
    navigate({ pathname: live.current.pathname, search: search ? `?${search}` : '', hash: live.current.hash }, { replace: true, state: live.current.state, preventScrollReset: true })
  }, [sig]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** The value of an address key on the first render (for useState initial values that useUrlSync then keeps written). */
export function urlValue(key: string): string | null {
  if (typeof window === 'undefined') return null
  const v = new URLSearchParams(window.location.search).get(key)
  return v === '' ? null : v
}
