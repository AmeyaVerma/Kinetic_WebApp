import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Ship } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate } from '../../lib/dates'
import { Loading } from '../ui/Loading'
import { MasterExcelButton } from './MasterExcelButton'

interface Voy { id: string; vessel_id: string; voyage: string | null; pol: string | null; pod: string | null; pol_eta: string | null; pol_etd: string | null; pod_eta: string | null }
interface Row { vesselId: string; vessel: string; voyage: string; port: string; eta: string; voyageBookings: number; vesselBookings: number }

/** Booking counts per voyage and per vessel, from live bookings (not deleted, not test). Shared with the full vessel list. */
export async function loadVesselBookingCounts(): Promise<{ byVoyage: Map<string, number>; byVessel: Map<string, number> }> {
  const byVoyage = new Map<string, number>(), byVessel = new Map<string, number>()
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase.from('ff_shipments').select('vessel_id, voyage_id').is('deleted_at', null).eq('is_test', false).range(from, from + 999)
    if (error || !data) break
    for (const r of data as { vessel_id: string | null; voyage_id: string | null }[]) {
      if (r.voyage_id) byVoyage.set(r.voyage_id, (byVoyage.get(r.voyage_id) ?? 0) + 1)
      if (r.vessel_id) byVessel.set(r.vessel_id, (byVessel.get(r.vessel_id) ?? 0) + 1)
    }
    if (data.length < 1000) break
  }
  // NVOCC bookings sail on the same vessels; a company without NVOCC reads none
  for (let from = 0; from < 20000; from += 1000) {
    const { data, error } = await supabase.from('bookings').select('vessel_id, voyage_id, cancelled, voided, is_test').eq('module', 'nvocc').order('id').range(from, from + 999)
    if (error || !data) break
    for (const r of data as { vessel_id: string | null; voyage_id: string | null; cancelled: boolean | null; voided: boolean | null; is_test: boolean | null }[]) {
      if (r.cancelled || r.voided || r.is_test) continue
      if (r.voyage_id) byVoyage.set(r.voyage_id, (byVoyage.get(r.voyage_id) ?? 0) + 1)
      if (r.vessel_id) byVessel.set(r.vessel_id, (byVessel.get(r.vessel_id) ?? 0) + 1)
    }
    if (data.length < 1000) break
  }
  return { byVoyage, byVessel }
}

/**
 * Part E (final decisions): vessels sorted by their next ETA, each vessel and voyage with how many bookings it has.
 * The next ETA is the earliest arrival from today on, at the POL or the POD of any of the vessel's voyages.
 */
export function VesselsByEta() {
  const [rows, setRows] = useState<Row[] | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)
      const [v, counts] = await Promise.all([
        supabase.from('vessel_voyages').select('id, vessel_id, voyage, pol, pod, pol_eta, pol_etd, pod_eta').or(`pol_eta.gte.${today},pod_eta.gte.${today}`).limit(2000),
        loadVesselBookingCounts(),
      ])
      const voys = (v.data as Voy[] | null) ?? []
      const best = new Map<string, { voy: Voy; eta: string; port: string }>()
      for (const x of voys) {
        const cands = [[x.pol_eta, x.pol], [x.pod_eta, x.pod]].filter(([d]) => d && String(d).slice(0, 10) >= today) as [string, string | null][]
        for (const [d, port] of cands) {
          const day = String(d).slice(0, 10), cur = best.get(x.vessel_id)
          if (!cur || day < cur.eta) best.set(x.vessel_id, { voy: x, eta: day, port: port ?? '' })
        }
      }
      const ids = [...best.keys()]
      const names = new Map<string, string>()
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from('vessels').select('id, name').in('id', ids.slice(i, i + 200))
        for (const r of (data as { id: string; name: string }[] | null) ?? []) names.set(r.id, r.name)
      }
      const out: Row[] = [...best].map(([vid, b]) => ({ vesselId: vid, vessel: names.get(vid) ?? '—', voyage: b.voy.voyage ?? '', port: b.port, eta: b.eta,
        voyageBookings: counts.byVoyage.get(b.voy.id) ?? 0, vesselBookings: counts.byVessel.get(vid) ?? 0 }))
        .sort((a, b) => a.eta.localeCompare(b.eta) || a.vessel.localeCompare(b.vessel))
      if (live) setRows(out)
    })()
    return () => { live = false }
  }, [])
  if (!rows) return <div className="p-5"><Loading rows={3} /></div>
  return (
    <div>
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-2.5">
        <p className="text-xs text-muted">{rows.length} vessel{rows.length === 1 ? '' : 's'} with an ETA from today on, soonest first.</p>
        <MasterExcelButton title="Vessels by next ETA" headers={['Vessel', 'Voyage', 'Next ETA', 'At', 'Bookings on voyage', 'Bookings on vessel']}
          rows={() => rows.map((r) => [r.vessel, r.voyage, fmtDate(r.eta), r.port, r.voyageBookings, r.vesselBookings])} disabled={rows.length === 0} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
            <th className="px-5 py-3 font-medium">Vessel</th><th className="px-3 py-3 font-medium">Voyage</th><th className="px-3 py-3 font-medium">Next ETA</th>
            <th className="px-3 py-3 font-medium">At</th><th className="px-3 py-3 font-medium">Bookings on voyage</th><th className="px-5 py-3 font-medium">Bookings on vessel</th>
          </tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.vesselId} className="border-b border-line last:border-0 hover:bg-surface-2/60">
              <td className="px-5 py-2.5 text-xs font-medium"><Link to={`/master/vessels/${r.vesselId}`} className="inline-flex items-center gap-1.5 text-link hover:underline"><Ship size={12} className="text-muted" /> {r.vessel}</Link></td>
              <td className="px-3 py-2.5 font-mono text-xs">{r.voyage || '—'}</td>
              <td className="px-3 py-2.5 text-xs">{fmtDate(r.eta)}</td>
              <td className="px-3 py-2.5 text-xs">{r.port || '—'}</td>
              <td className="px-3 py-2.5 font-mono text-xs">{r.voyageBookings}</td>
              <td className="px-5 py-2.5 font-mono text-xs">{r.vesselBookings}</td>
            </tr>))}
            {rows.length === 0 && <tr><td colSpan={6} className="px-5 py-8 text-center text-sm text-muted">No vessel has an ETA from today on. Add voyages on a vessel's page.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  )
}
