import { useCallback, useEffect, useState } from 'react'
import { Act, Say } from './bits'
import { LocalSheet } from './LocalSheet'
import { SendLocal } from './SendLocal'
import { sometimes, amt, curOf, loadAgent, loadCustomer, loadPorts, portName, withCur, type Dir, type LcCustomer, type LcPort, type LcSheet, type LcWho } from '../../lib/localCharges'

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
        right={<select className="lc-input max-md:w-full" aria-label="Port" value={port} onChange={(e) => setPort(e.target.value)}>{ports.map((p) => <option key={p.id} value={p.id}>{portName(p.name)}{c.own.some((o) => o.port_id === p.id) ? ' (own rates)' : ''}</option>)}</select>}
        after={(s) => <div className="grid gap-3.5 border-t border-border pt-4 md:grid-cols-2">
          <section className="rounded-card border border-border p-4"><h3 className="text-[16px] font-semibold text-text">Send to the customer</h3><p className="mb-3 text-[14px] text-text-muted">A one-page PDF with your logo: ports, container types, charges, validity.</p><Act id="lc-send" onClick={() => setSend(true)}>Send local charges</Act></section>
          <Example s={s} /></div>} />
      {send && <SendLocal ports={ports} first={{ id: port, dir }} party={party} onClose={() => setSend(false)} />}
    </div>
  )
}

/** An agent's own local charges over the standard ones, export and import, per container type (Kinetic, SQL 4011). */
export function AgentLocal({ agentId, port: p0, dir: d0 }: { agentId: string; port?: string | null; dir?: Dir | null }) {
  const [ports, setPorts] = useState<LcPort[] | null>(null); const [a, setA] = useState<Awaited<ReturnType<typeof loadAgent>> | null>(null); const [bad, setBad] = useState('')
  const [port, setPort] = useState(''); const [dir, setDir] = useState<Dir>(d0 ?? 'Import')
  const load = useCallback(async () => {
    try {
      const [ps, ag] = await Promise.all([loadPorts(), loadAgent(agentId)]); setPorts(ps); setA(ag)
      setPort((now) => { if (now && ps.some((p) => p.id === now)) return now
        const want = ps.some((p) => p.id === p0) ? { port_id: p0!, dir: d0 ?? 'Import' as Dir } : ag.own.find((o) => ps.some((p) => p.id === o.port_id))
        if (want) setDir(want.dir); return want?.port_id ?? ps[0]?.id ?? '' })
    } catch (e) { setBad((e as Error).message) }
  }, [agentId, p0, d0])
  useEffect(() => { void load() }, [load])
  if (bad) return <Say bad>{bad}</Say>
  if (!ports || !a) return <p className="py-6 text-[14px] text-text-muted" role="status">Loading…</p>
  if (!ports.length) return <Say>No ports yet. Add the ports we serve on the Local charges page first.</Say>
  const who: LcWho = { id: a.id, name: a.name, agent: true }
  return (
    <div className="lc space-y-5" data-testid="lc-agent">
      <LocalSheet port={port} dir={dir} setDir={setDir} party={who} ports={ports} onSaved={() => void load()}
        right={<select className="lc-input max-md:w-full" aria-label="Port" value={port} onChange={(e) => setPort(e.target.value)}>{ports.map((p) => <option key={p.id} value={p.id}>{portName(p.name)}{a.own.some((o) => o.port_id === p.id) ? ' (own rates)' : ''}</option>)}</select>}
        after={(s) => <div className="border-t border-border pt-4"><p className="mb-3 text-[14px] text-text-muted">Used when this agent is on the booking: the POL agent of an import, the POD agent of an export, the overseas agent of a freight job.</p><Example s={s} /></div>} />
    </div>
  )
}

/** What a local invoice of two containers and one BL would be filled with (the example of the mockup). */
function Example({ s }: { s: LcSheet }) {
  const t = s.types[0]; if (!t) return null
  const lines = s.rows.map((r) => ({ r, n: r.per === 'container' ? 2 : 1, v: r.per === 'container' ? r.amounts[t.id] : r.amount, cur: r.per === 'container' ? curOf(r, t.id) : r.currency })).filter((x) => x.v != null && Number(x.v) > 0 && !sometimes(x.r.name))
  const total: Record<string, number> = {}; for (const l of lines) total[l.cur] = (total[l.cur] ?? 0) + l.n * Number(l.v)
  return (
    <section className="rounded-card border border-border p-4" data-testid="lc-example"><h3 className="text-[16px] font-semibold text-text">On a local invoice</h3><p className="text-[14px] text-text-muted">Example: a booking with 2 x {t.name}, 1 BL</p>
      <ul className="mt-1 text-[14px] text-text">{lines.map(({ r, n, v, cur }) => <li key={r.charge_id} className="flex justify-between gap-3 py-1"><span className="min-w-0">{r.name}, {n} x {amt(v)}</span><b className="whitespace-nowrap font-semibold tabular-nums">{withCur(cur, n * Number(v))}</b></li>)}
        <li className="flex justify-between gap-3 border-t border-border pt-1.5 font-semibold"><span>Filled in by itself</span><span className="tabular-nums">{Object.entries(total).map(([c, v]) => withCur(c, v)).join(' + ')} + GST</span></li></ul></section>
  )
}
