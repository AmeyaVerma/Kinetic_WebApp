import { useCallback, useEffect, useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { DeleteButton } from '../ui/DeleteButton'
import { removeRow } from '../../lib/removeRow'

interface Lane { id: string; country: string; note: string | null }

/** K9 (Kinetic): countries whose ports need extra care. A booking loading or discharging there needs an Admin's sanctions approval before it is confirmed. */
export function RestrictedLanesTab() {
  const [rows, setRows] = useState<Lane[]>([])
  const [country, setCountry] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState('')
  // The sanctions check matches the Sea Ports master's own spelling of the country, so the list offers those spellings.
  const [portCountries, setPortCountries] = useState<string[]>([])
  useEffect(() => {
    void supabase.from('sea_ports').select('country').not('country', 'is', null).limit(5000).then(({ data }) => {
      const seen = new Set<string>()
      for (const r of (data ?? []) as { country: string | null }[]) { const c = (r.country ?? '').trim(); if (c) seen.add(c) }
      setPortCountries([...seen].sort((a, b) => a.localeCompare(b)))
    })
  }, [])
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
  const remove = async (id: string) => { const bad = await removeRow('restricted_lanes', id); if (!bad) await load(); return bad }
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm text-body">Countries listed here need an Admin's sanctions approval before a booking to or from them can be confirmed. The list shows each country as the Sea Ports master spells it, because the check matches that spelling.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Country" value={country} onChange={(e) => setCountry(e.target.value)} className="h-9 w-56 rounded-btn border border-line bg-surface px-2 text-sm">
          <option value="">Choose a country</option>
          {portCountries.filter((c) => !rows.some((r) => r.country === c)).map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (why)" className="h-9 w-72 rounded-btn border border-line bg-surface px-3 text-sm" />
        <Button size="sm" disabled={!country.trim()} onClick={() => void add()}>Add lane</Button>
      </div>
      {msg && <p className="text-xs text-red-600">{msg}</p>}
      {rows.length === 0 ? <p className="text-xs text-muted">No restricted lanes.</p> : rows.map((r) => (
        <div key={r.id} className="flex items-center gap-3 text-sm"><span className="w-48 font-medium">{r.country}</span><span className="text-muted">{r.note}</span><DeleteButton verb="Remove" what={r.country} onConfirm={() => remove(r.id)}>Remove</DeleteButton></div>
      ))}
    </Card>
  )
}
