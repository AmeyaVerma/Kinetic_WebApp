import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { todayIso } from '../ops/format'
import { linkNames, figuresIn, firstDay, readFrom, SPANS, spanOf, type CompanyFigures, type Figures, type Range, type Span, type SpanKey } from '../../lib/companyFigures'

/** The chosen period stands in the address (period, pfrom, pto), so Back, a reload and a shared link show the same figures. */
export function useSpan(): { span: Span; set: (key: SpanKey, from?: string, to?: string) => void; query: (more?: Record<string, string | null>) => string } {
  const [sp, setSp] = useSearchParams(), today = todayIso()
  const key = SPANS.find((s) => s.key === sp.get('period'))?.key ?? 'fy', from = sp.get('pfrom'), to = sp.get('pto')
  const span = useMemo(() => spanOf(key, today, from, to), [key, today, from, to])
  const set = useCallback((k: SpanKey, a?: string, b?: string) => setSp((p) => {
    const q = new URLSearchParams(p); q.delete('pfrom'); q.delete('pto'); q.delete('period')
    if (k !== 'fy') q.set('period', k)
    if (k === 'range' && a && b) { q.set('pfrom', a); q.set('pto', b) }
    return q
  }, { replace: true, preventScrollReset: true }), [setSp])
  const query = useCallback((more: Record<string, string | null> = {}) => {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries({ period: key === 'fy' ? null : key, pfrom: key === 'range' ? from : null, pto: key === 'range' ? to : null, ...more })) if (v) q.set(k, v)
    return q.size ? `?${q}` : ''
  }, [key, from, to])
  return { span, set, query }
}

const kept = new Map<string, CompanyFigures>()
/** Every figure of the company, once; shown from what was read last while it is read again. undefined = loading, null = could not be read. */
export function useCompanyFigures(span: Span): { d: CompanyFigures | null | undefined; at: (r: Range) => Figures; first: string; again: () => void } {
  const company = useAuthStore((s) => s.activeCompanyId), from = readFrom(span, todayIso()), key = `${company}|${from}`
  const [got, setGot] = useState<{ key: string; d: CompanyFigures | null } | null>(null), [n, setN] = useState(0)
  useEffect(() => {
    let live = true
    void Promise.resolve(supabase.rpc('company_figures', { p_from: from })).then(({ data, error }) => { const r = error ? null : (data as CompanyFigures), d = r && { ...r, bookings: linkNames(r.bookings) }; if (d) { kept.clear(); kept.set(key, d) } if (live) setGot((was) => ({ key, d: d ?? (was?.key === key ? was.d : null) })) }, () => { if (live) setGot((was) => (was?.key === key ? was : { key, d: null })) })
    return () => { live = false }
  }, [key, n]) // eslint-disable-line react-hooks/exhaustive-deps
  const d = got?.key === key ? got.d : kept.get(key)
  const at = useMemo(() => { const had = new Map<string, Figures>(); return (r: Range) => { const k = `${r.from}|${r.to}`; let f = had.get(k); if (!f) { f = figuresIn(d!, r); had.set(k, f) } return f } }, [d])
  return { d, at, first: useMemo(() => (d ? firstDay(d) : ''), [d]), again: () => setN((x) => x + 1) }
}
/** After a rate, a closing or a tax rate is saved elsewhere nothing old is shown first. */
export const forgetFigures = () => kept.clear()
