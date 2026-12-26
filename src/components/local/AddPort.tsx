import { useEffect, useState } from 'react'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../ui/DialogFocus'
import { supabase } from '../../lib/supabaseClient'
import { Act, Say } from './bits'
import { portName, setPort, type LcPort } from '../../lib/localCharges'

/** Ports we serve: only from the sea port master, never typed. A port taken off keeps its rates and comes back with them. */
export function AddPort({ ports, onClose, onAdded }: { ports: LcPort[]; onClose: () => void; onAdded: (id: string) => void }) {
  const [q, setQ] = useState(''); const [found, setFound] = useState<{ id: string; name: string; code: string | null; country: string | null }[]>([]); const [bad, setBad] = useState('')
  useEffect(() => {
    let live = true
    const t = setTimeout(() => {
      const w = q.trim().replace(/[%_,()\\]/g, ' ').trim()
      let r = supabase.from('sea_ports').select('id, name, code, country').is('pending_by', null).order('name').limit(30)
      if (w) r = r.or(`name.ilike.%${w}%,code.ilike.%${w}%`)
      void r.then(({ data }) => { if (live) setFound(((data as typeof found) ?? []).filter((p) => !ports.some((x) => x.id === p.id))) })
    }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [q, ports])
  return (
    <Modal open onClose={onClose} title="Add a port we serve" subtitle="From the sea port master" footer={<Act onClick={onClose}>Close</Act>}>
      <div className="lc-dialog space-y-3"><DialogFocus />
        <label className="block text-[14px] text-text">Search by name or code<input className="lc-input mt-1 block w-full" value={q} onChange={(e) => setQ(e.target.value)} data-testid="lc-port-search" /></label>
        {bad && <Say bad>{bad}</Say>}
        <ul className="max-h-[45vh] divide-y divide-border overflow-y-auto" aria-label="Ports found">{found.map((p) => <li key={p.id}><button type="button" className="lc-port" onClick={async () => { try { await setPort(p.id, true); onAdded(p.id) } catch (e) { setBad((e as Error).message) } }}><span>{portName(p.name)}</span><span className="text-[13px] font-normal text-text-muted">{[p.code, p.country].filter(Boolean).join(', ')}</span></button></li>)}</ul>
        {!found.length && <p className="text-[14px] text-text" role="status">No other port with that name in the master. An Admin adds it under Master data, Ports.</p>}
      </div>
    </Modal>
  )
}
