import { useMemo, useState, type ReactNode } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { useCfsTenant } from '../../lib/cfs/core'
import type { YardRow } from '../../lib/cfs/yard'
import { Note } from './ui'

/** Writes one container change and one history line, so who/when/what is always kept (kind null: the database writes the line itself, as for a corrected day). Returns the reason when the database refuses. */
export function useStep() {
  const tenant = useCfsTenant()
  const me = useAuthStore((s) => s.profile?.name ?? null)
  return async (r: YardRow, patch: Record<string, unknown>, kind: string | null, detail: string, reason?: string) => {
    const { error } = await supabase.from('cfs_containers').update(patch).eq('id', r.c.id)
    if (error) return error.message
    if (kind) await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: r.jo.id, container_id: r.c.id, kind, detail: `${r.c.container_no}: ${detail}`, reason: reason ?? null, by_name: me })
    return null
  }
}

/** Ticked boxes of a list. A box that leaves the list (saved, filtered out) loses its tick by itself. */
export function useTicks(ids: string[]) {
  const [on, setOn] = useState<Set<string>>(new Set())
  const live = useMemo(() => new Set(ids.filter((i) => on.has(i))), [ids, on])
  const all = ids.length > 0 && live.size === ids.length
  return {
    n: live.size, has: (id: string) => live.has(id), clear: () => setOn(new Set()), set: (x: string[]) => setOn(new Set(x)),
    head: <input key="all" type="checkbox" aria-label="Tick all" className="accent-[var(--acc)]" checked={all} disabled={!ids.length} onChange={() => setOn(all ? new Set() : new Set(ids))} />,
    box: (id: string, label: string) => <input type="checkbox" aria-label={`Tick ${label}`} className="accent-[var(--acc)]" checked={live.has(id)} onClick={(e) => e.stopPropagation()} onChange={() => { const n = new Set(live); if (n.has(id)) n.delete(id); else n.add(id); setOn(n) }} />,
  }
}

export interface BulkResult { done: number; what: string; bad: { no: string; why: string }[] }
/** One after the other: each box is its own save, so one refusal never holds back the others. */
export async function runMany(rows: YardRow[], what: string, one: (r: YardRow) => Promise<string | null>): Promise<BulkResult> {
  const bad: BulkResult['bad'] = []; let done = 0
  for (const r of rows) { const e = await one(r); if (e) bad.push({ no: r.c.container_no, why: e }); else done++ }
  return { done, what, bad }
}
export function BulkNote({ r, onClose }: { r: BulkResult | null; onClose: () => void }) {
  if (!r || (!r.bad.length && r.done < 2)) return null
  return (
    <Note tone={r.bad.length ? 'amber' : 'green'}>
      <div className="flex items-start justify-between gap-3"><span><b>{r.done} {r.what}{r.bad.length ? `, ${r.bad.length} not saved` : ''}.</b>{r.bad.map((b) => <span key={b.no} className="block"><span className="font-mono">{b.no}</span>: {b.why}</span>)}</span>
        <button type="button" className="text-[12px] font-semibold hover:underline" onClick={onClose}>Close</button></div>
    </Note>
  )
}
/** The bar that appears above a list once something is ticked. */
export function BulkBar({ n, children, onClear }: { n: number; children: ReactNode; onClear: () => void }) {
  if (!n) return null
  return <div className="mb-3 flex flex-wrap items-center gap-3 rounded-[12px] border border-acc bg-card px-4 py-2.5 text-[13.5px]" role="group" aria-label="Ticked boxes"><b>{n} box{n === 1 ? '' : 'es'} ticked</b>{children}<button type="button" className="ml-auto text-[12.5px] text-mut hover:underline" onClick={onClear}>Clear</button></div>
}
