import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Anchor } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { findPorts, type FoundPort } from '../../lib/ports'
import type { SeaPortRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { useFfKind } from '../../lib/company'
import { MasterExcelButton } from '../../components/masters/MasterExcelButton'
import { BackLink } from '../../components/ui/BackLink'
import { rowKeys } from '../../lib/tabArrows'

const rowToSeaPort = (r: Pick<FoundPort, 'id' | 'name' | 'code' | 'country' | 'other_names' | 'created_at'>): SeaPortRecord => ({ id: r.id, name: r.name, code: r.code, country: r.country, otherNames: r.other_names, createdAt: r.created_at })
/** How many ports the page shows at a time: the master holds every port of the UN list. */
const STEP = 200

/** Master Data → Ports/ICDs/Terminals → Sea Ports with Terminals. The only
    place a sea port or its terminals can be added/edited — booking flows
    (Vessel section's Terminal field) read from here, never free text. */
export function SeaPortsMasterPage() {
  const navigate = useNavigate()
  const [ports, setPorts] = useState<SeaPortRecord[]>([])
  const [ours, setOurs] = useState<SeaPortRecord[]>([])
  const [total, setTotal] = useState(0)
  const [limit, setLimit] = useState(STEP)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useBackState('sea-ports-master-page.query', '')
  // G5: how many of our bookings use each port, and how many terminals it has
  const [used, setUsed] = useState<Map<string, number>>(new Map())
  const [terms, setTerms] = useState<Map<string, number>>(new Map())
  // Part E (final decisions): at the RKS company "Used by us" (ports in our bookings) is on by default, with an "All ports" switch
  const rksFinal = useFfKind() === 'rks' // KR4
  const [usedOnly, setUsedOnly] = useState(true)
  const [usedRead, setUsedRead] = useState(false)
  useEffect(() => {
    void supabase.from('ff_shipments').select('origin_port_id, port_of_loading_id, destination_port_id').eq('is_test', false).is('deleted_at', null).limit(20000).then(({ data, error }) => {
      if (error) return
      const m = new Map<string, number>()
      for (const r of (data as Record<string, string | null>[]) ?? []) for (const id of new Set([r.origin_port_id, r.port_of_loading_id, r.destination_port_id])) if (id) m.set(id, (m.get(id) ?? 0) + 1)
      setUsed(m)
      setUsedRead(true)
    })
    void supabase.from('sea_port_terminals').select('port_id').limit(20000).then(({ data }) => {
      const m = new Map<string, number>()
      for (const r of (data as { port_id: string }[]) ?? []) m.set(r.port_id, (m.get(r.port_id) ?? 0) + 1)
      setTerms(m)
    })
  }, [])

  const q = query.trim().toLowerCase()
  const usedFilter = rksFinal && usedOnly && usedRead
  // the ports in our bookings, read once by id; every port otherwise, found by the database as it is typed
  useEffect(() => {
    if (!usedFilter) return
    let live = true
    void supabase.from('sea_ports').select('id, name, code, country, other_names, created_at').in('id', [...used.keys()]).then(({ data }) => { if (live && data) setOurs((data as FoundPort[]).map(rowToSeaPort)) })
    return () => { live = false }
  }, [usedFilter, used])
  useEffect(() => { setLimit(STEP) }, [q])
  useEffect(() => {
    let live = true
    const t = setTimeout(() => { void findPorts(q, limit).then((r) => { if (!live) return; setLoading(false); if (!r.error) { setPorts(r.rows.map(rowToSeaPort)); setTotal(r.total) } }) }, q ? 200 : 0)
    return () => { live = false; clearTimeout(t) }
  }, [q, limit])

  const filtered = usedFilter
    ? ours.filter((p) => !q || [p.name, p.code, p.otherNames].some((v) => (v ?? '').toLowerCase().includes(q))).sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0))
    : ports
  const count = usedFilter ? filtered.length : total
  const everyPort = async () => {
    if (usedFilter) return filtered
    const all: SeaPortRecord[] = []
    for (;;) {
      const r = await findPorts(q, 1000, all.length)
      if (r.error) throw new Error(r.error)
      all.push(...r.rows.map(rowToSeaPort))
      if (r.rows.length < 1000) return all
    }
  }

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/ports" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Ports / ICDs / Terminals
        </BackLink>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Sea Ports with Terminals</h1>
            <p className="mt-1 text-sm text-muted">
              Add a port, then its terminals — bookings pick a terminal from here, scoped to the port.
            </p>
          </div>
          <Link to="/master/ports/sea-ports/new">
            <Button size="sm"><Plus size={13} /> Add Sea Port</Button>
          </Link>
        </div>
      </div></HeroTitle>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="w-full max-w-xs">
            <TextInput placeholder="Search port name or code…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="flex items-center gap-2">
            {rksFinal && ([[true, 'Used by us'], [false, 'All ports']] as const).map(([k, l]) => (
              <button key={l} type="button" aria-pressed={usedOnly === k} onClick={() => setUsedOnly(k)}
                className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${usedOnly === k ? 'border-accent bg-accent-tint text-accent' : 'border-border text-text-2 hover:bg-surface-head'}`}>{l}</button>
            ))}
            <p className="text-xs text-muted">{count.toLocaleString('en-IN')} port{count === 1 ? '' : 's'}</p>
            {rksFinal && <MasterExcelButton title="Sea ports" headers={['Name', 'Code', 'Country', 'Also called', 'Used in bookings', 'Terminals']}
              rows={async () => (await everyPort()).map((p) => [p.name, p.code ?? '', p.country ?? '', p.otherNames ?? '', used.get(p.id) ?? 0, terms.get(p.id) ?? 0])} disabled={filtered.length === 0} />}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-3 py-3 font-medium">Code</th>
                <th className="px-5 py-3 font-medium">Country</th>
                <th className="px-3 py-3 text-right font-medium">Used in bookings</th>
                <th className="px-3 py-3 text-right font-medium">Terminals</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => navigate(`/master/ports/sea-ports/${p.id}`)} {...rowKeys(() => navigate(`/master/ports/sea-ports/${p.id}`))}
                  className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60"
                >
                  <td className="px-5 py-3 text-xs font-medium text-link">
                    <span className="inline-flex items-center gap-1.5">
                      <Anchor size={12} className="shrink-0 text-muted" /> {p.name}
                    </span>
                    {p.otherNames && <span className="block max-w-md truncate pl-[18px] font-normal text-muted" title={p.otherNames}>{p.otherNames.split(' | ').join(', ')}</span>}
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-body">{p.code || <span className="text-muted">—</span>}</td>
                  <td className="px-5 py-3 text-xs text-body">{p.country || <span className="rounded-full bg-wa/15 px-2 py-0.5 text-[11px] font-medium text-wa">No country: the DSR sector cannot be worked out</span>}</td>
                  <td className="px-3 py-3 text-right font-mono text-xs text-body">{used.get(p.id) ?? 0}</td>
                  <td className="px-3 py-3 text-right font-mono text-xs text-body">{terms.get(p.id) ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!usedFilter && filtered.length < total && (
            <div className="border-t border-line px-5 py-3 text-center"><Button size="sm" variant="secondary" onClick={() => setLimit((n) => Math.min(n + STEP, 1000))} disabled={limit >= 1000}>{limit >= 1000 ? 'Type a name or code to find the others' : `Show ${Math.min(STEP, total - filtered.length)} more`}</Button></div>
          )}
          {filtered.length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-muted">
              {loading ? <Loading rows={2} /> : usedFilter ? 'No port matches among the ports in our bookings. Switch to All ports to search every port.' : q ? `No port matches “${query.trim()}”.` : 'No sea ports yet — add one to get started.'}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
