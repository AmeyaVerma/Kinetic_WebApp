import { useCallback, useEffect, useState } from 'react'
import { ListChecks } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { OPTION_LIST_TITLES, clearOptionListCache } from '../../lib/optionLists'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'

interface Row {
  id: string
  value: string
  label: string
  sort: number
  active: boolean
}

/**
 * Admin editor for the dropdown lists (REQ-055): add a value, rename its label, switch
 * it off. A value that is switched off disappears from new forms; records that already
 * hold it keep it. The value itself is never rewritten.
 */
export function OptionListsSection() {
  const keys = Object.keys(OPTION_LIST_TITLES)
  const [key, setKey] = useState(keys[0])
  const [rows, setRows] = useState<Row[]>([])
  const [value, setValue] = useState('')
  const [label, setLabel] = useState('')
  const [msg, setMsg] = useState('')

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('option_lists').select('id, value, label, sort, active').eq('list_key', key).order('sort').order('label')
    if (error) setMsg(error.message)
    setRows((data as Row[]) ?? [])
  }, [key])
  useEffect(() => {
    void load()
  }, [load])

  const run = async (p: PromiseLike<{ error: { message: string } | null }>) => {
    const { error } = await p
    setMsg(error ? error.message : '')
    clearOptionListCache(key)
    await load()
  }
  const add = () => {
    if (!value.trim()) return
    void run(supabase.from('option_lists').insert({ list_key: key, value: value.trim(), label: (label || value).trim(), sort: rows.length + 1 })).then(() => {
      setValue('')
      setLabel('')
    })
  }

  const cls = 'rounded-input border border-line bg-surface px-2.5 py-1.5 text-xs text-heading focus:border-primary focus:outline-none'
  return (
    <Card>
      <CardHeader title={<span className="flex items-center gap-2"><ListChecks size={16} className="text-primary" /> Option lists</span>} />
      <div className="space-y-3 px-5 pb-5">
        <p className="text-xs text-muted">The values offered in dropdowns. Switching a value off hides it from new forms; existing records keep it.</p>
        <select value={key} onChange={(e) => setKey(e.target.value)} className={cls}>
          {keys.map((k) => <option key={k} value={k}>{OPTION_LIST_TITLES[k]}</option>)}
        </select>
        <div className="divide-y divide-line rounded-btn border border-line">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
              <span className="w-28 shrink-0 font-mono text-muted">{r.value}</span>
              <input
                defaultValue={r.label}
                onBlur={(e) => e.target.value.trim() && e.target.value !== r.label && void run(supabase.from('option_lists').update({ label: e.target.value.trim() }).eq('id', r.id))}
                className={`${cls} min-w-0 flex-1`}
              />
              <label className="flex items-center gap-1 text-muted">
                <input type="checkbox" checked={r.active} onChange={(e) => void run(supabase.from('option_lists').update({ active: e.target.checked }).eq('id', r.id))} /> In use
              </label>
            </div>
          ))}
          {rows.length === 0 && <p className="px-3 py-3 text-xs text-muted">No rows yet for this list.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input value={value} onChange={(e) => setValue(e.target.value)} placeholder="New value" className={`${cls} w-36`} />
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label (optional)" className={`${cls} w-44`} />
          <Button size="sm" disabled={!value.trim()} className="disabled:opacity-50" onClick={add}>Add</Button>
        </div>
        {msg && <p className="text-xs text-red-600">{msg}</p>}
      </div>
    </Card>
  )
}
