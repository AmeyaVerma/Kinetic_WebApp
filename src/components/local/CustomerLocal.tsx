import { useCallback, useEffect, useState } from 'react'
import { Act, Say } from './bits'
import { LocalSheet } from './LocalSheet'
import { SendLocal } from './SendLocal'
import { loadCustomer, loadPorts, portName, type Dir, type LcCustomer, type LcPort } from '../../lib/localCharges'

/** A customer's own local charges over the standard ones (his tab, and the page opened from Local charges). Opens on a port where he has own rates, else the one he uses most. */
export function CustomerLocal({ partyId, port: p0, dir: d0 }: { partyId: string; port?: string | null; dir?: Dir | null }) {
  const [ports, setPorts] = useState<LcPort[] | null>(null); const [c, setC] = useState<LcCustomer | null>(null); const [bad, setBad] = useState('')
  const [port, setPort] = useState(''); const [dir, setDir] = useState<Dir>(d0 ?? 'Import'); const [send, setSend] = useState(false)
  const load = useCallback(async () => {
    try {
      const [ps, cu] = await Promise.all([loadPorts(), loadCustomer(partyId)]); setPorts(ps); setC(cu)
      setPort((now) => { if (now && ps.some((p) => p.id === now)) return now
        const want = (p0 && ps.some((p) => p.id === p0) ? { port_id: p0, dir: d0 ?? 'Import' as Dir } : null) ?? cu.own.find((o) => ps.some((p) => p.id === o.port_id)) ?? cu.used.find((o) => ps.some((p) => p.id === o.port_id))
        if (want) setDir(want.dir); return want?.port_id ?? ps[0]?.id ?? '' })
    } catch (e) { setBad((e as Error).message) }
  }, [partyId, p0, d0])
  useEffect(() => { void load() }, [load])
  if (bad) return <Say bad>{bad}</Say>
  if (!ports || !c) return <p className="py-6 text-[14px] text-text-muted" role="status">Loading…</p>
  if (!ports.length) return <Say>No ports yet. Add the ports we serve on the Local charges page first.</Say>
  const party = { id: c.id, name: c.name }
  return (
    <div className="lc space-y-5" data-testid="lc-customer">
      <LocalSheet port={port} dir={dir} setDir={setDir} party={party} ports={ports} onSaved={() => void load()}
        right={<select className="lc-input max-md:w-full" aria-label="Port" value={port} onChange={(e) => setPort(e.target.value)}>{ports.map((p) => <option key={p.id} value={p.id}>{portName(p.name)}{c.own.some((o) => o.port_id === p.id) ? ' (own rates)' : ''}</option>)}</select>} />
      <section className="border-t border-border pt-4"><h3 className="text-[16px] font-semibold text-text">Send to the customer</h3><p className="mb-2 text-[14px] text-text-muted">A one-page PDF with your logo: ports, container types, charges, validity.</p><Act id="lc-send" onClick={() => setSend(true)}>Send local charges</Act></section>
      {send && <SendLocal ports={ports} first={{ id: port, dir }} party={party} onClose={() => setSend(false)} />}
    </div>
  )
}
