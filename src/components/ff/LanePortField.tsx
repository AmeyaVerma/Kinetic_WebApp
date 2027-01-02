import { useEffect, useRef, useState } from 'react'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { findPorts } from '../../lib/ports'

export type LaneKind = 'sea' | 'air' | 'road'
export interface LanePlace {
  id: string
  name: string
}

const TABLE: Record<LaneKind, string> = { sea: 'sea_ports', air: 'air_ports', road: 'icds' }
const WORD: Record<LaneKind, string> = { sea: 'sea port', air: 'airport', road: 'city or ICD' }

/** The lane picker follows the mode: sea ports for sea, airports for air, cities and ICDs for road (REQ-150). */
export const laneKindOf = (mode: string): LaneKind => (mode === 'Air' ? 'air' : mode === 'Road' ? 'road' : 'sea')

/**
 * Search-and-select against the master that fits the mode. Never free text: the chosen row's
 * name and id are both returned, so the shipment holds a real port id rather than a typed word.
 */
export function LanePortField({ kind, value, placeholder, onSelect }: { kind: LaneKind; value: string; placeholder?: string; onSelect: (p: LanePlace) => void }) {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<(LanePlace & { sub?: string })[]>([])
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const seq = useRef(0)

  useEffect(() => {
    if (!open) return
    const run = ++seq.current
    setLoading(true)
    const t = setTimeout(async () => {
      if (kind === 'sea') {
        const { rows: found } = await findPorts(query)
        if (run !== seq.current) return
        setRows(found.map((r) => ({ id: r.id, name: r.name, sub: [r.code, r.country].filter(Boolean).join(' · ') })))
        setLoading(false)
        return
      }
      const safe = query.trim().replace(/[,%]/g, ' ')
      let req = supabase.from(TABLE[kind]).select('id,name,code,city')
      if (safe) req = req.or(`name.ilike.%${safe}%,code.ilike.%${safe}%,city.ilike.%${safe}%`)
      const { data } = await req.order('name', { ascending: true }).limit(12)
      if (run !== seq.current) return
      setRows(((data as unknown as { id: string; name: string; code: string | null; city?: string | null }[]) ?? []).map((r) => ({ id: r.id, name: r.name, sub: [r.code, r.city].filter(Boolean).join(' · ') })))
      setLoading(false)
    }, 220)
    return () => clearTimeout(t)
  }, [query, open, kind])

  return (
    <div className="relative">
      <TextInput
        value={open ? query : value}
        placeholder={placeholder ?? `Search ${WORD[kind]}...`}
        onChange={(e) => { setQuery(e.target.value); setOpen(true) }}
        onFocus={() => { setQuery(''); setOpen(true) }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }} // 51: Esc closes the list
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-btn border border-line bg-surface shadow-lg">
          {loading && rows.length === 0 && <p className="px-3 py-2.5 text-[12px] text-muted">Searching…</p>}
          {!loading && rows.length === 0 && <p className="px-3 py-2.5 text-[12px] text-muted">{query.trim() ? `No ${WORD[kind]} matches “${query.trim()}”.` : `No ${WORD[kind]} in the master yet.`}</p>}
          {rows.map((r) => (
            <button key={r.id} type="button" onMouseDown={() => { onSelect({ id: r.id, name: r.name }); setQuery(''); setOpen(false) }} className="block w-full px-3 py-2 text-left text-[12px] text-body hover:bg-surface-2">
              {r.name}{r.sub ? <span className="text-muted"> ({r.sub})</span> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
