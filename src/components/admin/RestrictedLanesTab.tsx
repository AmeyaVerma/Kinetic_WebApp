import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'

interface Lane { id: string; country: string; note: string | null }

/** K9 (Kinetic): countries whose ports need extra care. A booking loading or discharging there needs an Admin's sanctions approval before it is confirmed. */
export function RestrictedLanesTab() {
  const [rows, setRows] = useState<Lane[]>([])
  const [country, setCountry] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(async () => {
    const { data } = await supabase.from('restricted_lanes').select('id, country, note').order('country')
    setRows((data ?? []) as Lane[])
  }, [])
  useEffect(() => { void load() }, [load])
  const add = async () => {
    setMsg('')
    const { error } = await supabase.from('restricted_lanes').insert({ tenant_id: (await supabase.rpc('auth_tenant_id')).data, country: country.trim(), note: note.trim() || null })
    if (error) { setMsg(error.message); return }
    setCountry(''); setNote(''); await load()
  }
  const remove = async (id: string) => { const { error } = await supabase.from('restricted_lanes').delete().eq('id', id); setMsg(error ? error.message : ''); await load() }
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm text-body">Countries listed here need an Admin's sanctions approval before a booking to or from them can be confirmed. Use the country name exactly as the Sea Ports master spells it.</p>
      <div className="flex flex-wrap items-center gap-2">
        <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="Country" className="h-9 w-48 rounded-btn border border-line bg-surface px-3 text-sm" />
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (why)" className="h-9 w-72 rounded-btn border border-line bg-surface px-3 text-sm" />
        <Button size="sm" disabled={!country.trim()} onClick={() => void add()}>Add lane</Button>
      </div>
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      {rows.length === 0 ? <p className="text-xs text-muted">No restricted lanes.</p> : rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 text-sm"><span className="w-48 font-medium">{r.country}</span><span className="text-muted">{r.note}</span><Button size="sm" variant="ghost" onClick={() => void remove(r.id)}>Remove</Button></div>
      ))}
    </Card>
  )
}
