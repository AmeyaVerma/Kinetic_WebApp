import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card } from '../ui/Card'
import { supabase } from '../../lib/supabaseClient'

type Item = { item_key: string; band: 'overdue' | 'today' | 'week'; title: string; detail: string; n: number; link: string; not_today_n: number }
const BANDS: { id: Item['band']; label: string; tone: string }[] = [
  { id: 'overdue', label: 'Overdue', tone: 'text-er' },
  { id: 'today', label: 'Today', tone: 'text-ink' },
  { id: 'week', label: 'This week', tone: 'text-mut' },
]
const BUTTON: Record<string, string> = { etd_passed: 'Open booking', soa_draft: 'Open SOA', warnings: 'See warnings', etd_today: 'Open booking', fx_today: 'Enter rate', docs_soon: 'Open documents', arriving: 'Open booking', agent_soa_missing: 'Open SOAs' }

/** A8 + A26: the Today list at the top of Home. One action per row; Not today hides it until tomorrow (3 times and it stays in Overdue); Done removes it for good. No money figures. */
export function TodayList({ onCount }: { onCount?: (n: number) => void }) {
  const nav = useNavigate()
  const [items, setItems] = useState<Item[] | null>(null)
  const load = useCallback(() => { void Promise.resolve(supabase.rpc('rks_today_items')).then(({ data }) => setItems(Array.isArray(data) ? (data as Item[]) : []), () => setItems([])) }, [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (items) onCount?.(items.length) }, [items, onCount])
  const mark = async (it: Item, action: 'not_today' | 'done') => {
    setItems((cur) => (cur ?? []).filter((x) => x.item_key !== it.item_key || (action === 'not_today' && it.not_today_n + 1 >= 3)))
    await supabase.rpc('rks_today_mark', { p_key: it.item_key, p_title: it.title + (it.detail ? ` ${it.detail}` : ''), p_link: it.link, p_action: action })
    load()
  }
  if (items == null) return null
  return (
    <Card className="mb-4 p-0">
      <div className="border-b border-line px-5 py-3.5 text-sm font-semibold text-ink">Today</div>
      {items.length === 0 ? <p className="px-5 py-8 text-center text-sm text-mut">Nothing on your list. Nice.</p> : (
        BANDS.map((b) => {
          const rows = items.filter((i) => i.band === b.id)
          if (rows.length === 0) return null
          return (
            <div key={b.id}>
              <p className={`bg-surface-2 px-5 py-1.5 text-[11px] font-semibold uppercase tracking-wide ${b.tone}`}>{b.label} ({rows.length})</p>
              <ul>
                {rows.map((it) => {
                  const kind = it.item_key.split(':')[0]
                  return (
                    <li key={it.item_key} className="flex items-center gap-3 border-b border-line px-5 py-2.5 last:border-b-0">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-semibold text-ink">{it.title}{it.n > 1 ? ` (${it.n})` : ''}</span>
                        {it.detail && <span className="block truncate text-xs text-mut">{it.detail}{it.not_today_n > 0 ? ` · put off ${it.not_today_n}×` : ''}</span>}
                      </span>
                      <button type="button" onClick={() => nav(it.link)} className="shrink-0 rounded-btn bg-acc px-3 py-1 text-[12px] font-semibold text-white">{BUTTON[kind] ?? 'Open'}</button>
                      <button type="button" onClick={() => void mark(it, 'not_today')} className="shrink-0 text-[12px] text-mut hover:text-ink">Not today</button>
                      <button type="button" onClick={() => void mark(it, 'done')} className="shrink-0 text-[12px] text-mut hover:text-ink">Done</button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })
      )}
    </Card>
  )
}
