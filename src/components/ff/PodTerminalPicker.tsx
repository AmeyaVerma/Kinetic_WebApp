import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

/** 12 Dec (Siddharth): the terminal follows the Port of Destination (it followed the Port of Loading until then). It lists the terminals
 *  the Sea ports master holds for that port (RKS adds them on the port's page); when the port has none, the terminal is typed. Empty is
 *  allowed. Stored in ff_shipments.terminal as before. */
export function PodTerminalPicker({ portId, value, onChange, className }: { portId: string | null | undefined; value: string; onChange: (v: string) => void; className?: string }) {
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    let live = true
    if (!portId) { setNames([]); return }
    void supabase.from('sea_port_terminals').select('name').eq('port_id', portId).order('name', { ascending: true }).then(({ data, error }) => {
      if (live && !error) setNames(((data as { name: string }[]) ?? []).map((r) => r.name).filter(Boolean))
    })
    return () => { live = false }
  }, [portId])
  const cls = className ?? 'w-full rounded-input border border-line bg-surface px-3 py-2 text-sm'
  if (!portId) return <input className={cls} disabled placeholder="Pick the Port of Destination first" value="" readOnly />
  if (names.length === 0) return <input className={cls} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Terminal (none listed for this port)" />
  return (
    <select className={cls} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">No terminal chosen</option>
      {value && !names.includes(value) && <option value={value}>{value}</option>}
      {names.map((n) => <option key={n} value={n}>{n}</option>)}
    </select>
  )
}
