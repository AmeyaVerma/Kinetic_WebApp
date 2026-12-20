import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PageHeader } from '../../components/ui/PageHeader'
import { Button } from '../../components/ui/Button'
import { useYard } from '../../lib/cfs/yard'
import { stageOf, stageTone, daysBetween, todayIso, fmtDate } from '../../lib/cfs/core'
import { Chip, ExportBar, Pills, Table, Tag, Td, Tr, useCan, ErrorLine } from '../../components/cfs/ui'

type F = 'all' | 'Enbloc' | 'DPD' | 'Non-DPD' | 'MSWC' | 'DRT' | 'notmailed' | 'pending' | 'month' | 'hold'
const TYPE_TONE = { Enbloc: 'gray', DPD: 'blue', 'Non-DPD': 'gray' } as const

/** Job orders list (spec 12.4): segregated by source and type, filtered by CFS and stage. The CFS selector in the top bar filters it too. */
export function CfsJobOrdersPage() {
  const y = useYard()
  const nav = useNavigate()
  const can = useCan()
  const [f, setF] = useState<F>('all')
  const month = todayIso().slice(0, 7)
  const byJo = useMemo(() => { const m = new Map<string, typeof y.rows>(); y.rows.forEach((r) => m.set(r.jo.id, [...(m.get(r.jo.id) ?? []), r])); return m }, [y.rows])
  const stage = (id: string) => { const jo = y.list.find((j) => j.id === id)!; return stageOf(jo, (byJo.get(id) ?? []).map((r) => r.c)) }
  const match = (j: (typeof y.list)[number]) => f === 'all' || f === j.jo_type || f === j.partner_code || (f === 'notmailed' && !j.mailed_at && !j.hold) || (f === 'pending' && ['Draft', 'Received', 'Mailed'].includes(stage(j.id))) || (f === 'month' && j.created_at.slice(0, 7) === month) || (f === 'hold' && j.hold)
  const rows = y.list.filter(match)
  const n = (k: F) => y.list.filter((j) => (k === 'all' ? true : k === 'Enbloc' || k === 'DPD' || k === 'Non-DPD' ? j.jo_type === k : k === 'MSWC' || k === 'DRT' ? j.partner_code === k : k === 'notmailed' ? !j.mailed_at && !j.hold : k === 'pending' ? ['Draft', 'Received', 'Mailed'].includes(stage(j.id)) : k === 'hold' ? j.hold : j.created_at.slice(0, 7) === month)).length
  const pill = (k: F, label: string) => ({ key: k, label, n: n(k) })
  const exportRows = rows.map((j) => [j.jo_no, j.bl_no || j.edi_ref, j.customer_name, j.source, j.jo_type, j.partner_code, byJo.get(j.id)?.length ?? 0, stage(j.id)])
  return (
    <>
      <PageHeader title="Job orders" subtitle="Segregated by source: EDI is Enbloc, BL is DPD or Non-DPD. Press a row to open it."
        actions={<>{can('cfs.reports.use') && <ExportBar name="job-orders" headers={['Job order', 'BL / EDI ref', 'Customer', 'Source', 'Type', 'CFS', 'Boxes', 'Stage']} rows={exportRows} />}{can('cfs.jo.use') && <Button onClick={() => nav('/cfs/job-orders/new')}>+ New job order</Button>}</>} />
      <ErrorLine msg={y.error} />
      <Pills value={f} onChange={setF} items={[pill('all', 'All'), pill('Enbloc', 'Enbloc'), pill('DPD', 'DPD'), pill('Non-DPD', 'Non-DPD'), pill('MSWC', 'MSWC'), pill('DRT', 'DRT'), pill('notmailed', 'Not mailed'), pill('pending', 'Pending'), pill('month', 'This month'), pill('hold', 'On hold')]} />
      <Table head={['Job order', 'BL / EDI ref', 'Customer', 'Source', 'Type', 'CFS', 'Boxes', 'ETA', 'Stage']} loading={y.loading} empty="No job orders match.">
        {rows.map((j) => {
          const s = stage(j.id)
          const late = j.eta && !byJo.get(j.id)?.some((r) => r.c.port_in_date || r.c.cfs_in_date) && (daysBetween(j.eta, y.today) ?? 0) > 0
          return (
            <Tr key={j.id} onClick={() => nav(`/cfs/job-orders/${j.id}`)}>
              <Td bold>{j.jo_no}</Td><Td>{j.bl_no || j.edi_ref}</Td><Td>{j.customer_name}</Td><Td><Tag>{j.source}</Tag></Td>
              <Td><Chip tone={TYPE_TONE[j.jo_type]}>{j.jo_type}</Chip></Td><Td>{j.partner_code}</Td><Td right>{byJo.get(j.id)?.length ?? 0}</Td>
              <Td><span className={late ? 'font-semibold text-er' : ''}>{fmtDate(j.eta)}</span></Td>
              <Td><span className="inline-flex items-center gap-1.5"><Chip tone={j.hold ? 'amber' : stageTone(s)}>{j.hold ? 'On hold' : s}</Chip></span></Td>
            </Tr>
          )
        })}
      </Table>
    </>
  )
}
