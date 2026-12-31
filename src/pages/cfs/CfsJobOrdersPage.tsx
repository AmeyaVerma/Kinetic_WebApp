import { byEta } from '../../lib/etaOrder'
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { useYard } from '../../lib/cfs/yard'
import { stageOf, stageTone, daysBetween, todayIso, istDay, fmtDate, type Container, type JobOrder } from '../../lib/cfs/core'
import { Chip, ExportBar, Pills, Table, Tag, Td, Tr, useCan, ErrorLine } from '../../components/cfs/ui'
import { FxYardRoad, type RoadStop } from '../../components/cfs/FxCards'
import { useBackState } from '../../lib/backState'

type Stop = 'received' | 'mailed' | 'port' | 'incfs' | 'customs' | 'out'
type F = 'all' | 'Enbloc' | 'DPD' | 'Non-DPD' | 'MSWC' | 'DRT' | 'notmailed' | 'pending' | 'month' | 'hold' | 'live' | `st-${Stop}`
const TYPE_TONE = { Enbloc: 'gray', DPD: 'blue', 'Non-DPD': 'gray' } as const
const STOP_ORDER: Stop[] = ['received', 'mailed', 'port', 'incfs', 'customs', 'out']

/** Where a job order's boxes are on the road (Ameya, 21 Dec: the container truck on Job orders): the furthest place any box has reached.
 *  In CFS means no customs action yet; Customs means an action is under way or done but the box is not out; CFS OUT means every box is out. */
function stopOf(jo: Pick<JobOrder, 'mailed_at'>, cs: Pick<Container, 'port_in_date' | 'cfs_in_date' | 'cfs_out_date' | 'customs_status'>[]): Stop {
  if (cs.length && cs.every((c) => c.cfs_out_date)) return 'out'
  const inside = cs.filter((c) => c.cfs_in_date && !c.cfs_out_date)
  if (inside.some((c) => c.customs_status)) return 'customs'
  if (cs.some((c) => c.cfs_in_date)) return 'incfs'
  if (cs.some((c) => c.port_in_date)) return 'port'
  return jo.mailed_at ? 'mailed' : 'received'
}

/** Job orders list (spec 12.4): segregated by source and type, filtered by CFS and stage. The CFS selector in the top bar filters it too.
 *  Ameya (21 Dec): the hero shows the road a box travels, with a container truck driving from stop to stop; each stop filters the list. */
export function CfsJobOrdersPage() {
  const y = useYard()
  const nav = useNavigate()
  const can = useCan()
  const [f, setF] = useBackState<F>('cfs-jobs.f', 'all')
  const month = todayIso().slice(0, 7)
  const byJo = useMemo(() => { const m = new Map<string, typeof y.rows>(); y.rows.forEach((r) => m.set(r.jo.id, [...(m.get(r.jo.id) ?? []), r])); return m }, [y.rows])
  const stage = (id: string) => { const jo = y.list.find((j) => j.id === id)!; return stageOf(jo, (byJo.get(id) ?? []).map((r) => r.c)) }
  const cancelled = (j: JobOrder) => !!j.cancelled_at
  const isLive = (j: JobOrder) => !j.closed && !cancelled(j)
  const stopById = useMemo(() => new Map(y.list.map((j) => [j.id, stopOf(j, (byJo.get(j.id) ?? []).map((r) => r.c))])), [y.list, byJo])
  const match = (j: (typeof y.list)[number]) => f === 'all' || f === j.jo_type || f === j.partner_code || (f === 'notmailed' && isLive(j) && !j.mailed_at && !j.hold) || (f === 'pending' && isLive(j) && ['Draft', 'Received', 'Mailed'].includes(stage(j.id))) || (f === 'month' && istDay(j.created_at).slice(0, 7) === month) || (f === 'hold' && isLive(j) && j.hold)
    || (f === 'live' && isLive(j)) || (f.startsWith('st-') && isLive(j) && stopById.get(j.id) === f.slice(3))
  const rows = byEta(y.list.filter(match), (j) => j.eta, y.today)
  const n = (k: F) => y.list.filter((j) => (k === 'all' ? true : k === 'Enbloc' || k === 'DPD' || k === 'Non-DPD' ? j.jo_type === k : k === 'MSWC' || k === 'DRT' ? j.partner_code === k : k === 'notmailed' ? isLive(j) && !j.mailed_at && !j.hold : k === 'pending' ? isLive(j) && ['Draft', 'Received', 'Mailed'].includes(stage(j.id)) : k === 'hold' ? isLive(j) && j.hold : istDay(j.created_at).slice(0, 7) === month)).length
  const pill = (k: F, label: string) => ({ key: k, label, n: n(k) })
  const exportRows = rows.map((j) => [j.jo_no, j.bl_no || j.edi_ref, j.customer_name, j.source, j.jo_type, j.partner_code, byJo.get(j.id)?.length ?? 0, cancelled(j) ? 'Cancelled' : stage(j.id)])

  // the road: live job orders by where their boxes are, with a short line under each stop from the same rows the yard screens use
  const ld = y.loading
  const live = y.list.filter(isLive)
  const at = (s: Stop) => (ld ? undefined : live.filter((j) => stopById.get(j.id) === s).length)
  const jobsOf = (rs: typeof y.rows) => new Set(rs.map((r) => r.jo.id)).size
  const portRed = y.port.filter((r) => (daysBetween(r.c.port_in_date, y.today) ?? 0) > y.redDays)
  const outNoInv = jobsOf(y.outNotInvoiced)
  const stops: RoadStop[] = [
    { key: 'st-received', stage: 'Job order in', label: 'Received', n: at('received'), sub: ld ? undefined : `${y.notMailed.length} ready, not mailed`, warn: y.notMailed.length > 0 },
    { key: 'st-mailed', stage: 'At sea', label: 'Mailed', n: at('mailed'), sub: ld ? undefined : `${jobsOf(y.arriving)} due in ${y.ahead} days` },
    { key: 'st-port', stage: 'Port', label: 'At the port', n: at('port'), sub: ld ? undefined : portRed.length ? `${portRed.length} boxes over ${y.redDays} days` : 'None waiting long', warn: portRed.length > 0 },
    { key: 'st-incfs', stage: 'CFS IN', label: 'In the yard', n: at('incfs'), sub: ld ? undefined : y.freeEnding.length ? `${y.freeEnding.length} boxes, free days ending` : `${y.teu} TEU inside`, warn: y.freeEnding.length > 0 },
    { key: 'st-customs', stage: 'Customs', label: 'Exam, RMS, scan', n: at('customs'), sub: ld ? undefined : `${y.cleared.length} boxes cleared, not out` },
    { key: 'st-out', stage: 'CFS OUT', label: 'Gated out', n: at('out'), sub: ld ? undefined : outNoInv ? `${outNoInv} not invoiced` : 'All invoiced', warn: outNoInv > 0 },
  ]
  const road = [
    { key: 'live', label: 'Live job orders', n: ld ? undefined : live.length },
    { key: 'notmailed', label: 'Not mailed to the CFS', n: ld ? undefined : n('notmailed') },
    { key: 'hold', label: 'On hold', n: ld ? undefined : n('hold') },
  ]
  const toggle = (k: string) => setF((cur) => (cur === k ? 'all' : (k as F)))

  return (
    <>
      <PageHeader title="Job orders" subtitle="EDI is Enbloc; BL is DPD or Non-DPD."
        actions={<>{can('cfs.reports.use') && <ExportBar name="job-orders" headers={['Job order', 'BL', 'Customer', 'Source', 'Type', 'CFS', 'Boxes', 'Stage']} rows={exportRows} />}{can('cfs.jo.use') && <Button onClick={() => nav('/cfs/job-orders/new')}>+ New job order</Button>}</>} />
      <FxYardRoad title="Where the boxes are, in order" rows={road} stops={stops} active={f} onOpen={toggle} />
      <ErrorLine msg={y.error} />
      <Pills value={f} onChange={setF} items={[pill('all', 'All'), pill('Enbloc', 'Enbloc'), pill('DPD', 'DPD'), pill('Non-DPD', 'Non-DPD'), pill('MSWC', 'MSWC'), pill('DRT', 'DRT'), pill('notmailed', 'Not mailed'), pill('pending', 'Pending'), pill('month', 'This month'), pill('hold', 'On hold')]} />
      <Table head={['Job order', 'BL', 'Customer', 'Source', 'Type', 'CFS', 'Boxes', 'ETA', 'Stage']} loading={y.loading} art="gate" empty="No job orders match.">
        {rows.map((j) => {
          const s = stage(j.id)
          const late = isLive(j) && j.eta && !byJo.get(j.id)?.some((r) => r.c.port_in_date || r.c.cfs_in_date) && (daysBetween(j.eta, y.today) ?? 0) > 0
          const k = STOP_ORDER.indexOf(stopById.get(j.id) ?? 'received') + 1
          return (
            <Tr key={j.id} onClick={() => nav(`/cfs/job-orders/${j.id}`)}>
              <Td bold>{j.jo_no}</Td><Td>{j.bl_no || j.edi_ref}</Td><Td>{j.customer_name}</Td><Td><Tag>{j.source}</Tag></Td>
              <Td><Chip tone={TYPE_TONE[j.jo_type]}>{j.jo_type}</Chip></Td><Td>{j.partner_code}</Td><Td right>{byJo.get(j.id)?.length ?? 0}</Td>
              <Td><span className={late ? 'font-semibold text-er' : ''}>{fmtDate(j.eta)}</span></Td>
              <Td>
                <span className="inline-flex items-center gap-1.5"><Chip tone={cancelled(j) ? 'gray' : j.hold ? 'amber' : stageTone(s)}>{cancelled(j) ? 'Cancelled' : j.hold ? 'On hold' : s}</Chip></span>
                {isLive(j) && <span className="mt-1.5 flex items-center gap-2" title={`Stop ${k} of 6 on the road`}><span className="block h-[5px] w-[64px] overflow-hidden rounded-full bg-line"><span className="fx-move-grad block h-full rounded-full" style={{ width: `${(k / 6) * 100}%`, background: 'linear-gradient(90deg, var(--fx-coral), var(--fx-amber), var(--fx-coral))', backgroundSize: '200% 100%' }} /></span><span className="text-[12px] text-mut">{k} of 6</span></span>}
              </Td>
            </Tr>
          )
        })}
      </Table>
    </>
  )
}
