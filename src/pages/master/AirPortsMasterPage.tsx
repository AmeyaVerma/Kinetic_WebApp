import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, Plus, Plane } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import type { AirPortRecord } from '../../lib/types'
import { Loading } from '../../components/ui/Loading'
import { MasterTableExcel } from '../../components/masters/MasterTableExcel'
import { BackLink } from '../../components/ui/BackLink'
import { rowKeys } from '../../lib/tabArrows'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowToAirPort(row: any): AirPortRecord {
  return { id: row.id, name: row.name, code: row.code, locode: row.locode, city: row.city, country: row.country, createdAt: row.created_at }
}

/** Master Data → Ports/ICDs/Terminals → Air Ports. The only place an air
    port can be added or edited. */
export function AirPortsMasterPage() {
  const navigate = useNavigate()
  const [airPorts, setAirPorts] = useState<AirPortRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useBackState('air-ports-master-page.query', '')

  useEffect(() => {
    supabase
      .from('air_ports')
      .select('*')
      .order('name', { ascending: true })
      .then(({ data }) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (data) setAirPorts((data as any[]).map(rowToAirPort))
        setLoading(false)
      })
  }, [])

  const q = query.trim().toLowerCase()
  const filtered = q
    ? airPorts.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          (a.code ?? '').toLowerCase().includes(q) ||
          (a.locode ?? '').toLowerCase().includes(q),
      )
    : airPorts

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master/ports" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Ports / ICDs / Terminals
        </BackLink>
        <div className="mt-2 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Air Ports</h1>
          <MasterTableExcel title={"Air ports"} table={'air_ports'} className="mt-2" />
            <p className="mt-1 text-sm text-muted">Air ports used by Freight Forwarding air bookings.</p>
          </div>
          <Link to="/master/ports/air-ports/new">
            <Button size="sm"><Plus size={13} /> Add Air Port</Button>
          </Link>
        </div>
      </div></HeroTitle>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <div className="w-full max-w-xs">
            <TextInput placeholder="Search air port name, code, or LOCODE…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <p className="text-xs text-muted">{filtered.length} air port{filtered.length === 1 ? '' : 's'}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
                <th className="px-5 py-3 font-medium">Name</th>
                <th className="px-3 py-3 font-medium">Code</th>
                <th className="px-3 py-3 font-medium">LOCODE</th>
                <th className="px-3 py-3 font-medium">City</th>
                <th className="px-5 py-3 font-medium">Country</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr
                  key={a.id}
                  onClick={() => navigate(`/master/ports/air-ports/${a.id}`)} {...rowKeys(() => navigate(`/master/ports/air-ports/${a.id}`))}
                  className="cursor-pointer border-b border-line last:border-0 hover:bg-surface-2/60"
                >
                  <td className="px-5 py-3 text-xs font-medium text-link">
                    <span className="inline-flex items-center gap-1.5">
                      <Plane size={12} className="shrink-0 text-muted" /> {a.name}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono text-xs text-body">{a.code || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-3 font-mono text-xs text-body">{a.locode || <span className="text-muted">—</span>}</td>
                  <td className="px-3 py-3 text-xs text-body">{a.city || <span className="text-muted">—</span>}</td>
                  <td className="px-5 py-3 text-xs text-body">{a.country || <span className="text-muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && (
            <div className="px-5 py-8 text-center text-sm text-muted">
              {loading ? <Loading rows={2} /> : 'No air ports yet — add one to get started.'}
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
