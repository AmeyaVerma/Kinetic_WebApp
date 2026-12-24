import { useCallback, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Siddharth, 24 Dec: "when we back from invoice or inside and inside, it goes to home". Something opened inside a page (an invoice, a tab) was not a step
 * in the browser's history, so Back skipped the whole page. These two hooks make it one. What is open is kept in the step itself, so Back from a page
 * opened further inside comes back to the invoice, and Forward and a reload work too.
 */
type Usr = Record<string, unknown> | null
/** read when called, not when rendered: an earlier change in the same moment has already moved the address */
const here = () => ({ pathname: window.location.pathname, search: window.location.search, hash: window.location.hash })
const usrNow = (): Usr => (window.history.state as { usr?: Usr } | null)?.usr ?? null

/**
 * useState for a thing opened over a page: setting it adds a step, setting null goes one step back. `keep` says whether it may open again when the
 * person returns from another page (a new invoice that was not saved, or a payment panel, may not: it would start a second one).
 */
export function useStepState<T>(name: string, keep: (v: T) => boolean = () => true): [T | null, (v: T | null) => void] {
  const { key, state } = useLocation()
  const nav = useNavigate()
  const held = (state as Usr)?.[name] as { v: T } | undefined
  const skip = useRef<string | null>(null), first = useRef(true)
  if (first.current) { first.current = false; if (held && !keep(held.v)) skip.current = key }
  const value = held && skip.current !== key ? held.v : null
  const has = value !== null
  const set = useCallback((v: T | null) => {
    if (v === null) { if (has) nav(-1); return }
    nav(here(), { state: { ...usrNow(), [name]: { v } } })
    window.scrollTo({ top: 0 })
  }, [has, name, nav])
  return [value, set]
}

/** Which way a tab change goes: the first adds a step, the next ones reuse it (Back never walks through every tab), the tab it started from steps back. */
export function tabMove(now: string, next: string, from: string | undefined): 'stay' | 'back' | 'replace' | 'push' {
  const norm = (s: string) => new URLSearchParams(s).toString()
  if (norm(now) === norm(next)) return 'stay'
  if (from === undefined) return 'push'
  return norm(from) === norm(next) ? 'back' : 'replace'
}

/** Changes a page's tab in the address (?tab=) as one step, so Back leaves the tab first and the page after that. */
export function useTabStep(): (next: URLSearchParams) => void {
  const nav = useNavigate()
  return useCallback((next: URLSearchParams) => {
    const at = here(), from = usrNow()?.tabFrom as string | undefined, q = next.toString()
    const move = tabMove(at.search, q, from)
    if (move === 'stay') return
    if (move === 'back') { nav(-1); return }
    nav({ pathname: at.pathname, search: q ? `?${q}` : '' }, { replace: move === 'replace', state: { tabFrom: move === 'replace' ? from : at.search } })
  }, [nav])
}
