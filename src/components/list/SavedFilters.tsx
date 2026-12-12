import { useCallback, useEffect, useRef, useState } from 'react'
import { Bookmark, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { PopoverPanel } from '../ui/PopoverPanel'
import { COLUMNS_NAME } from './useSavedColumns'

interface SavedRow {
  id: string
  name: string
  config: unknown
}

/**
 * A person's named filters for one screen (REQ-047), stored in saved_filters
 * (migration 0133): per user, per company, per screen. `current` is whatever
 * the screen's filter state is; `onApply` loads a saved one back.
 */
export function SavedFilters<T>({ screen, current, onApply }: { screen: string; current: T; onApply: (f: T) => void }) {
  const [rows, setRows] = useState<SavedRow[]>([])
  const [name, setName] = useState('')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data } = await supabase.from('saved_filters').select('id, name, config').eq('screen', screen).order('name')
    setRows(((data as SavedRow[]) ?? []).filter((r) => r.name !== COLUMNS_NAME && !r.name.startsWith('__')))
  }, [screen])

  useEffect(() => {
    void load()
  }, [load])

  // Siddharth 158: "Open" on My page arrives as ?savedView=<name>; load that view once, then drop it from the address.
  const applied = useRef(false)
  useEffect(() => {
    if (applied.current || rows.length === 0) return
    const url = new URL(window.location.href)
    const want = url.searchParams.get('savedView')
    if (!want) return
    const hit = rows.find((r) => r.name === want)
    applied.current = true
    if (hit) onApply(hit.config as T)
    url.searchParams.delete('savedView')
    window.history.replaceState(window.history.state, '', url.pathname + (url.search ? url.search : '') + url.hash)
  }, [rows, onApply])

  const save = async () => {
    const n = name.trim()
    if (!n) return
    setError('')
    const { error: err } = await supabase
      .from('saved_filters')
      .upsert({ screen, name: n, config: current }, { onConflict: 'user_id,tenant_id,screen,name' })
    if (err) return setError(err.message)
    setName('')
    await load()
  }

  const remove = async (id: string) => {
    await supabase.from('saved_filters').delete().eq('id', id)
    await load()
  }

  return (
    <div className="relative">
      <Button size="sm" variant="secondary" onClick={() => setOpen((o) => !o)}>
        <Bookmark size={13} /> Saved filters{rows.length ? ` (${rows.length})` : ''}
      </Button>
      {open && (
        <PopoverPanel onClose={() => setOpen(false)} title="Saved filters" className="md:w-72">
          <div className="p-3">
            {rows.length === 0 && <p className="text-xs text-muted">No saved filters yet.</p>}
            {rows.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 py-1">
                <button
                  className="truncate text-left text-xs font-medium text-link hover:underline"
                  onClick={() => {
                    onApply(r.config as T)
                    setOpen(false)
                  }}
                >
                  {r.name}
                </button>
                <button onClick={() => void remove(r.id)} className="text-muted hover:text-accent-coral" title="Delete">
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
            <div className="mt-2 flex gap-2 border-t border-line pt-2">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Name this filter"
                maxLength={60}
                className="min-w-0 flex-1 rounded-input border border-line bg-surface px-2 py-1.5 text-xs text-heading focus:border-primary focus:outline-none"
              />
              <Button size="sm" disabled={!name.trim()} className="disabled:opacity-50" onClick={() => void save()}>
                Save
              </Button>
            </div>
            {error && <p className="mt-1 text-[11px] text-accent-coral">{error}</p>}
          </div>
        </PopoverPanel>
      )}
    </div>
  )
}
