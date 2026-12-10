import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'

type Warn = { rule: string; ff_id: string | null; ref: string | null; message: string; fix_tab: string }
const TAB: Record<string, string> = { containers: 'container', overview: 'overview', documents: 'documents', invoicing: 'invoicing' }
const TITLE: Record<string, string> = {
  container_type: 'Container type not set', container_count: 'Container count differs', dates_missing: 'ETD / ETA missing', route: 'Route incomplete',
  container_check: 'Container number check', container_duplicate: 'Same container on two bookings', no_agent: 'No agent on import', etd_passed: 'ETD passed, not sailed',
  delivered_no_invoice: 'Delivered, no invoice', document_deleted: 'Document deleted', fx_rate: 'No exchange rate today',
}

/** A2: the Warning tab beside the bell. Worked out live by rks_warnings() (0503); a warning cannot be dismissed, only fixed. */
export function RksWarnings() {
  const nav = useNavigate()
  const [rows, setRows] = useState<Warn[]>([])
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('rks_warnings')).then(({ data }) => setRows(Array.isArray(data) ? (data as Warn[]) : []), () => undefined) }, [])
  useEffect(() => { const t = setTimeout(load, 3000); const i = setInterval(load, 5 * 60 * 1000); return () => { clearTimeout(t); clearInterval(i) } }, [load])
  useEffect(() => {
    if (!open) return
    load()
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open, load])
  if (rows.length === 0 && !open) return null
  const fix = (w: Warn) => {
    setOpen(false)
    nav(w.ff_id ? `/freight/${w.ff_id}?tab=${TAB[w.fix_tab] ?? 'overview'}` : w.fix_tab === 'inbox' ? '/inbox' : '/')
  }
  return (
    <div ref={box} className="relative">
      <button type="button" aria-label={`Warnings, ${rows.length}`} onClick={() => setOpen((v) => !v)} className="relative rounded-btn p-2 text-body transition-colors hover:bg-surface-2">
        <AlertTriangle size={18} />
        {rows.length > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-er px-1 text-[10px] font-bold text-white">{rows.length > 99 ? '99+' : rows.length}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[520px] max-w-[calc(100vw-1rem)] overflow-hidden max-sm:fixed max-sm:inset-x-2 max-sm:top-[4.25rem] max-sm:mt-0 max-sm:w-auto rounded-card border border-line bg-surface shadow-[0_12px_40px_rgba(15,23,42,0.14)]">
          <div className="border-b border-line px-4 py-2.5"><p className="text-sm font-semibold text-heading">Warnings ({rows.length})</p><p className="text-[11px] text-muted">A warning goes away only when the problem is fixed.</p></div>
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
            {rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">Nothing to fix.</li>}
            {rows.map((w, i) => (
              <li key={`${w.rule}-${w.ff_id}-${i}`} className="flex items-start gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">{TITLE[w.rule] ?? w.rule}{w.ref ? ` · ${w.ref}` : ''}</p>
                  <p className="text-[13px] text-body">{w.message}</p>
                </div>
                <button type="button" onClick={() => fix(w)} className="shrink-0 rounded-btn border border-line px-2.5 py-1 text-[12px] font-medium text-link hover:bg-surface-2">Fix</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
