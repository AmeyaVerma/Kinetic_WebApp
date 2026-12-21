import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useYard } from '../../lib/cfs/yard'
import { useCfsTenant, useRows, fmtDate } from '../../lib/cfs/core'
import { AddNameModal, AddVoyageModal, Pick, type Voyage } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, Input, Lab, Note, Pills, Table, Td, Tr, useCan } from '../../components/cfs/ui'
import { missingTable } from './jo/data'
import { useBackState } from '../../lib/backState'

interface Vessel { id: string; name: string; active: boolean }

/** Vessels and voyages (RKS vessel master for a CFS). A voyage's ETA and IGM are kept once and every open job order on it follows:
 *  change the voyage, see which job orders and boxes it moves, then apply. Boxes already at the port or in the CFS keep their dates. */
export function CfsVesselsPage() {
  const tenant = useCfsTenant(); const can = useCan(); const y = useYard()
  const me = useAuthStore((s) => s.profile?.name ?? null)
  const vessels = useRows<Vessel>('cfs_vessels', { order: 'name', asc: true, limit: 3000 })
  const voyages = useRows<Voyage>('cfs_voyages', { limit: 5000 })
  const [f, setF] = useBackState<'live' | 'all'>('cfs-vessels.f', 'live')
  const [q, setQ] = useBackState('cfs-vessels.q', '')
  const [edit, setEdit] = useState<Voyage | null>(null)
  const [addVessel, setAddVessel] = useState(false)
  const [newVessel, setNewVessel] = useState<string | null>(null)
  const [addVoy, setAddVoy] = useState<Vessel | null>(null)
  const canEdit = can('cfs.masters.use') || can('cfs.jo.use')

  const vName = useMemo(() => new Map(vessels.rows.map((v) => [v.id, v.name])), [vessels.rows])
  const byVoy = useMemo(() => {
    const m = new Map<string, { jos: Set<string>; boxes: number; atPort: number }>()
    for (const r of y.rows) {
      const vid = (r.jo as typeof r.jo & { voyage_id?: string | null }).voyage_id
      if (!vid || r.jo.closed) continue
      const e = m.get(vid) ?? { jos: new Set<string>(), boxes: 0, atPort: 0 }
      e.jos.add(r.jo.id); e.boxes++; if (r.c.port_in_date || r.c.cfs_in_date) e.atPort++
      m.set(vid, e)
    }
    return m
  }, [y.rows])
  const list = voyages.rows
    .filter((v) => f === 'all' || byVoy.has(v.id) || (v.eta ?? '') >= y.today)
    .filter((v) => !q || `${vName.get(v.vessel_id) ?? ''} ${v.voyage} ${v.igm_no ?? ''}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (b.eta ?? '').localeCompare(a.eta ?? ''))

  return (
    <>
      <PageHeader title="Vessels and voyages" subtitle="Set a voyage's ETA and IGM once; its job orders follow."
        actions={canEdit ? <Button size="sm" variant="secondary" onClick={() => setAddVessel(true)}>+ Add vessel</Button> : undefined} />
      <ErrorLine msg={vessels.error ?? voyages.error} />
      <div className="mb-3 flex flex-wrap gap-3"><Input className="max-w-[280px]" placeholder="Vessel, voyage or IGM" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <Pills value={f} onChange={setF} items={[{ key: 'live', label: 'Live and coming', n: voyages.rows.filter((v) => byVoy.has(v.id) || (v.eta ?? '') >= y.today).length }, { key: 'all', label: 'All', n: voyages.rows.length }]} />
      <Table head={['Vessel', 'Voyage', 'ETA', 'IGM', 'IGM date', 'Open job orders', 'Boxes', '']} loading={voyages.loading} empty="No voyage yet. Voyages are added here or from a job order.">
        {list.map((v) => {
          const u = byVoy.get(v.id)
          return (
            <Tr key={v.id}><Td bold>{vName.get(v.vessel_id)}</Td><Td>{v.voyage}</Td><Td bold>{fmtDate(v.eta)}</Td><Td>{v.igm_no}</Td><Td>{fmtDate(v.igm_date)}</Td>
              <Td right>{u?.jos.size ?? 0}</Td><Td>{u ? <span className="inline-flex gap-2">{u.boxes}{u.atPort > 0 && <Chip tone="gray">{u.atPort} arrived</Chip>}</span> : 0}</Td>
              <Td>{canEdit && <button type="button" className="text-[12.5px] font-medium text-acc hover:underline" onClick={() => setEdit(v)}>Change dates</button>}</Td></Tr>
          )
        })}
      </Table>
      {canEdit && (
        <Card title="Add a voyage" className="mt-5">
          <div className="flex flex-wrap items-end gap-3"><Lab label="Vessel"><Pick className="min-w-[260px]" noun="vessel" placeholder="Choose a vessel…" value="" onChange={(id) => { const v = vessels.rows.find((x) => x.id === id); if (v) setAddVoy(v) }} opts={vessels.rows.filter((v) => v.active).map((v) => ({ id: v.id, name: v.name }))} onAdd={(t) => setNewVessel(t)} /></Lab></div>
        </Card>
      )}
      {edit && tenant && <SyncModal v={edit} vessel={vName.get(edit.vessel_id) ?? ''} tenant={tenant} me={me} rows={y.rows.filter((r) => (r.jo as typeof r.jo & { voyage_id?: string | null }).voyage_id === edit.id && !r.jo.closed)} onClose={() => setEdit(null)} onDone={() => { setEdit(null); voyages.reload(); y.reload() }} />}
      {newVessel !== null && <AddNameModal table="cfs_vessels" label="vessel" initial={newVessel} onClose={() => setNewVessel(null)} onDone={(id, name) => { setNewVessel(null); vessels.reload(); setAddVoy({ id, name, active: true }) }} />}
      {addVessel && <AddNameModal table="cfs_vessels" label="vessel" onClose={() => setAddVessel(false)} onDone={() => { setAddVessel(false); vessels.reload() }} />}
      {addVoy && <AddVoyageModal vesselId={addVoy.id} vesselName={addVoy.name} onClose={() => setAddVoy(null)} onDone={() => { setAddVoy(null); voyages.reload() }} />}
    </>
  )
}

/** Review, then apply: the voyage changes; open job orders on it take the new ETA and IGM; boxes already at the port keep their dates; every job order gets a History line. */
function SyncModal({ v, vessel, tenant, me, rows, onClose, onDone }: { v: Voyage; vessel: string; tenant: string; me: string | null; rows: ReturnType<typeof useYard>['rows']; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ eta: v.eta ?? '', igm_no: v.igm_no ?? '', igm_date: v.igm_date ?? '' })
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const jos = [...new Map(rows.map((r) => [r.jo.id, r.jo])).values()]
  const moves = jos.filter((j) => !rows.some((r) => r.jo.id === j.id && (r.c.port_in_date || r.c.cfs_in_date)))
  const kept = jos.filter((j) => !moves.includes(j))
  const changed = f.eta !== (v.eta ?? '') || f.igm_no !== (v.igm_no ?? '') || f.igm_date !== (v.igm_date ?? '')
  const apply = async () => {
    setBusy(true); setErr(null)
    const patch = { eta: f.eta || null, igm_no: f.igm_no.trim() || null, igm_date: f.igm_date || null }
    const a = await supabase.from('cfs_voyages').update(patch).eq('id', v.id)
    if (a.error) { setErr(a.error.message); setBusy(false); return }
    for (const j of moves) {
      const b = await supabase.from('cfs_job_orders').update(patch).eq('id', j.id)
      if (b.error) { setErr(`${j.jo_no}: ${b.error.message}`); setBusy(false); return }
      await supabase.from('cfs_jo_events').insert({ tenant_id: tenant, job_order_id: j.id, kind: 'voyage_sync', from_value: `ETA ${fmtDate(j.eta)}`, to_value: `ETA ${fmtDate(patch.eta)}`, detail: `${vessel} ${v.voyage} changed on Vessels and voyages`, by_name: me })
    }
    // transhipment legs on this voyage follow too (skipped until the Fedrex database update is applied)
    const l = await supabase.from('cfs_jo_legs').update({ eta: patch.eta }).eq('voyage_id', v.id)
    if (l.error && !missingTable(l.error)) { setErr(l.error.message); setBusy(false); return }
    setBusy(false); toast(`Voyage saved; ${moves.length} job order(s) moved`); onDone()
  }
  return (
    <Modal open wide onClose={onClose} title={`${vessel} ${v.voyage}`} subtitle="Change the dates, check what moves, then apply."
      footer={<div className="flex gap-2"><button type="button" className="rounded-[8px] border border-line px-3 py-2 text-[13px]" onClick={onClose}>Cancel</button><Button onClick={() => void apply()} disabled={!changed || busy}>{busy ? 'Applying…' : `Apply to the voyage and ${moves.length} job order(s)`}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-3">
        <Lab label="ETA"><Input type="date" value={f.eta} onChange={(e) => setF({ ...f, eta: e.target.value })} /></Lab>
        <Lab label="IGM number"><Input value={f.igm_no} onChange={(e) => setF({ ...f, igm_no: e.target.value })} /></Lab>
        <Lab label="IGM date"><Input type="date" value={f.igm_date} onChange={(e) => setF({ ...f, igm_date: e.target.value })} /></Lab>
      </div>
      <div className="mt-5">
        <p className="mb-2 text-[13px] font-semibold text-ink">These job orders move ({moves.length})</p>
        {moves.length ? <ul className="space-y-1 text-[13px]">{moves.map((j) => <li key={j.id}><Link to={`/cfs/job-orders/${j.id}`} className="text-acc hover:underline">{j.jo_no}</Link> · {j.customer_name} · ETA {fmtDate(j.eta)}{changed && f.eta !== (j.eta ?? '') ? ` to ${fmtDate(f.eta)}` : ''}</li>)}</ul> : <p className="text-[13px] text-mut">None.</p>}
        {kept.length > 0 && <Note tone="gray">{kept.length} job order(s) keep their dates because their boxes already reached the port or the CFS: {kept.map((j) => j.jo_no).join(', ')}.</Note>}
      </div>
    </Modal>
  )
}
