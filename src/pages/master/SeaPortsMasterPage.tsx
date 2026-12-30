import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Anchor } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import type { SeaPortRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { useFfKind } from '../../lib/company'
import { MasterExcelButton } from '../../components/masters/MasterExcelButton'
import { BackLink } from '../../components/ui/BackLink'
import { rowKeys } from '../../lib/tabArrows'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToSeaPort(row: any): SeaPortRecord {
  return { id: row.id, name: row.name, code: row.code, country: row.country, createdAt: row.created_at }
}

/** Master Data → Ports/ICDs/Terminals → Sea Ports with Terminals. The only
    place a sea port or its terminals can be added/edited — booking flows
    (Vessel section's Terminal field) read from here, never free text. */
export function SeaPortsMasterPage() {
  const navigate = useNavigate()
  const [ports, setPorts] = useState<SeaPortRecord[]>([])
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

  useEffect(() => {
    supabase
      .from('sea_ports')
      .select('*')
      .order('name', { ascending: true })
      .then(({ data }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (data) setPorts((data as any[]).map(rowToSeaPort))
        setLoading(false)
      })
  }, [])

  const q = query.trim().toLowerCase()
  const searched = q
    ? ports.filter((p) => p.name.toLowerCase().includes(q) || (p.code ?? '').toLowerCase().includes(q))
    : ports
  const usedFilter = rksFinal && usedOnly && usedRead
  const filtered = usedFilter ? searched.filter((p) => (used.get(p.id) ?? 0) > 0).sort((a, b) => (used.get(b.id) ?? 0) - (used.get(a.id) ?? 0)) : searched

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
            <p className="text-xs text-muted">{filtered.length} port{filtered.length === 1 ? '' : 's'}</p>
            {rksFinal && <MasterExcelButton title="Sea ports" headers={['Name', 'Code', 'Country', 'Used in bookings', 'Terminals']}
              rows={() => filtered.map((p) => [p.name, p.code ?? '', p.country ?? '', used.get(p.id) ?? 0, terms.get(p.id) ?? 0])} disabled={filtered.length === 0} />}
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
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-body">{p.code || <span className="text-muted">—</span>}</td>
                  <td className="px-5 py-3 text-xs text-body">{p.country || <span className="rounded-full bg-wa/15 px-2 py-0.5 text-[11px] font-medium text-wa">No country: the DSR sector cannot be worked out</span>}</td>
                  <td className="px-3 py-3 text-right font-mono text-xs text-body">{used.get(p.id) ?? 0}</td>
                  <td className="px-3 py-3 text-right font-mono text-xs text-body">{terms.get(p.id) ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-muted">
              {loading ? <Loading rows={2} /> : usedFilter ? 'No port matches among the ports in our bookings. Switch to All ports to search every port.' : 'No sea ports yet — add one to get started.'}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
