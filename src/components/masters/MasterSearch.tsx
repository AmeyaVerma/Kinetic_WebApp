import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Search } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { findPorts } from '../../lib/ports'
import { useBackState } from '../../lib/backState'

interface Hit { kind: string; label: string; sub: string; to: string }

/** Characters PostgREST's or() filter would read as syntax are dropped from the search text. */
const clean = (s: string) => s.replace(/[,()%*\\:"']/g, ' ').replace(/\s+/g, ' ').trim()

interface Source { kind: string; table: string; cols: string; fields: string[]; label: (r: Record<string, unknown>) => string; sub: (r: Record<string, unknown>) => string; to: (r: Record<string, unknown>) => string }

const s = (v: unknown) => (v == null ? '' : String(v))

const SOURCES: Source[] = [
  { kind: 'Party', table: 'parties', cols: 'id, code, legal_name, display_name, city, gstin', fields: ['legal_name', 'display_name', 'code', 'gstin', 'iec'],
    label: (r) => s(r.display_name) || s(r.legal_name), sub: (r) => [s(r.code), s(r.city), s(r.gstin)].filter(Boolean).join(' · '), to: (r) => `/customers/${s(r.id)}` },
  { kind: 'Agent', table: 'agents', cols: 'id, code, name, country', fields: ['name', 'code'],
    label: (r) => s(r.name), sub: (r) => [s(r.code), s(r.country)].filter(Boolean).join(' · '), to: (r) => `/agents/${s(r.id)}?from=master` },
  { kind: 'Sea port', table: 'sea_ports', cols: 'id, name, code, country', fields: ['name', 'code'],
    label: (r) => s(r.name), sub: (r) => [s(r.code), s(r.country)].filter(Boolean).join(' · '), to: (r) => `/master/ports/sea-ports/${s(r.id)}` },
  { kind: 'ICD', table: 'icds', cols: 'id, name, code, city', fields: ['name', 'code'],
    label: (r) => s(r.name), sub: (r) => [s(r.code), s(r.city)].filter(Boolean).join(' · '), to: (r) => `/master/ports/icds/${s(r.id)}` },
  { kind: 'HS code', table: 'hs_codes', cols: 'code, code_dotted, description', fields: ['code', 'code_dotted', 'description'],
    label: (r) => s(r.code_dotted) || s(r.code), sub: (r) => s(r.description).slice(0, 90), to: () => '/master/hs-codes' },
  { kind: 'Line', table: 'lines', cols: 'id, name, code', fields: ['name', 'code'],
    label: (r) => s(r.name), sub: (r) => s(r.code), to: () => '/master/lines' },
  { kind: 'Vessel', table: 'vessels', cols: 'id, name, code', fields: ['name', 'code'],
    label: (r) => s(r.name), sub: (r) => s(r.code), to: (r) => `/master/vessels/${s(r.id)}` },
  { kind: 'CHA', table: 'chas', cols: 'id, name', fields: ['name'],
    label: (r) => s(r.name), sub: () => '', to: () => '/master/chas' },
]

/**
 * Part E (final decisions): one search box across the masters. Type a port, HS code, party, agent, line, vessel or CHA and jump to it.
 * Each list is asked for its first 5 matches; a list the person cannot read simply returns nothing.
 */
export function MasterSearch() {
  const [q, setQ] = useBackState('masters.find', '')
  const [hits, setHits] = useState<Hit[] | null>(null)
  useEffect(() => {
    const term = clean(q)
    if (term.length < 2) { setHits(null); return }
    let live = true
    const t = setTimeout(() => {
      void Promise.all(SOURCES.map(async (src) => {
        if (src.table === 'sea_ports') { const { rows } = await findPorts(term, 5); return rows.map((p) => { const r = p as unknown as Record<string, unknown>; return { kind: src.kind, label: src.label(r), sub: src.sub(r), to: src.to(r) } }) }
        const or = src.fields.map((f) => `${f}.ilike.%${term}%`).join(',')
        const { data, error } = await supabase.from(src.table).select(src.cols).or(or).limit(5)
        if (error || !data) return [] as Hit[]
        return (data as unknown as Record<string, unknown>[]).map((r) => ({ kind: src.kind, label: src.label(r), sub: src.sub(r), to: src.to(r) }))
      })).then((all) => { if (live) setHits(all.flat()) })
    }, 300)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  return (
    <div className="relative">
      <label className="flex items-center gap-2 rounded-btn border border-border bg-surface px-3 py-2 focus-within:border-primary">
        <Search size={15} className="text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search all masters: a port, HS code, party, agent, line or vessel"
          className="w-full bg-transparent text-sm outline-none" aria-label="Search all masters" />
      </label>
      {hits && (
        <div className="absolute z-20 mt-1 max-h-96 w-full overflow-y-auto rounded-card border border-border bg-surface shadow-lg">
          {hits.length === 0 ? <p className="px-4 py-3 text-sm text-muted">Nothing matches "{q.trim()}".</p> : (
            <ul>{hits.map((h, i) => (
              <li key={`${h.kind}-${h.to}-${i}`} className="border-b border-border last:border-b-0">
                <Link to={h.to} className="flex items-center gap-3 px-4 py-2 hover:bg-surface-head">
                  <span className="w-16 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-muted">{h.kind}</span>
                  <span className="min-w-0"><span className="block truncate text-sm text-text">{h.label}</span>{h.sub && <span className="block truncate text-xs text-muted">{h.sub}</span>}</span>
                </Link>
              </li>))}</ul>
          )}
        </div>
      )}
    </div>
  )
}
