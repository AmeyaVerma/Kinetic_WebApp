import { useMemo } from 'react'
import { useRows, useCfsUi, useConfig, daysBetween, freeDays, todayIso, addDays, teu, type Container, type JobOrder } from './core'

/** One load of job orders and containers, filtered by the CFS selector, with everything the yard screens and Home derive from them (so a number and its list always agree). */
export interface YardRow { c: Container; jo: JobOrder }

export function useYard() {
  const { cfs } = useCfsUi()
  const jos = useRows<JobOrder>('cfs_job_orders', { order: 'created_at', limit: 5000 })
  const cs = useRows<Container>('cfs_containers', { limit: 20000 })
  const cfg = useConfig()
  const reload = () => { jos.reload(); cs.reload() }
  const d = useMemo(() => {
    const list = jos.rows.filter((j) => cfs === 'all' || j.partner_code === cfs)
    const byId = new Map(list.map((j) => [j.id, j]))
    // a cancelled job order keeps its place in the list, but its boxes are nowhere in the yard
    const rows: YardRow[] = cs.rows.filter((c) => byId.has(c.job_order_id) && !byId.get(c.job_order_id)!.cancelled_at).map((c) => ({ c, jo: byId.get(c.job_order_id)! }))
    const t = todayIso()
    const redDays = cfg.num('port_pendency_red_days', 3)
    const alertDays = cfg.num('free_days_alert_days', 3)
    const longDays = cfg.num('long_outstanding_days', 14)
    const ahead = cfg.num('pipeline_days_ahead', 7)
    // a box on hold is still at the port or in the CFS: it stays in every list (marked), only the gate is shut for it
    const open = rows.filter((r) => !r.c.cfs_out_date)
    const pipeline = open.filter((r) => !r.c.port_in_date && !r.c.cfs_in_date).sort((a, b) => (a.jo.eta ?? '9').localeCompare(b.jo.eta ?? '9'))
    const port = open.filter((r) => r.c.port_in_date && !r.c.cfs_in_date).sort((a, b) => (a.c.port_in_date ?? '').localeCompare(b.c.port_in_date ?? ''))
    const inCfs = open.filter((r) => r.c.cfs_in_date)
    const fd = (r: YardRow) => (r.c.free_days == null ? null : freeDays(r.c.cfs_in_date, r.c.free_days, t)) // blank is "not set", never "over"
    const freeEnding = inCfs.filter((r) => { const f = fd(r); return f && f.left >= 0 && f.left <= alertDays })
    const longOut = inCfs.filter((r) => (daysBetween(r.c.cfs_in_date, t) ?? 0) + 1 > longDays)
    const customsPending = inCfs.filter((r) => r.c.customs_status && r.c.customs_status !== 'Cleared')
    const cleared = inCfs.filter((r) => r.c.customs_status === 'Cleared' || (!r.c.customs_status && (r.c.rms || r.c.scan_done)))
    const out = rows.filter((r) => r.c.cfs_out_date)
    const outNotInvoiced = out.filter((r) => !r.jo.invoiced)
    const arriving = pipeline.filter((r) => r.jo.eta && (daysBetween(t, r.jo.eta) ?? 99) <= ahead && (daysBetween(t, r.jo.eta) ?? -1) >= 0)
    const notMailed = list.filter((j) => !j.mailed_at && j.status === 'ready' && !j.hold && !j.cancelled_at)
    return { list, /** every job order, whatever CFS is picked: for a paper or a link of one record */ all: jos.rows, rows, open, pipeline, port, inCfs, freeEnding, longOut, customsPending, cleared, out, outNotInvoiced, arriving, notMailed, redDays, alertDays, longDays, ahead, today: t, fd, teu: inCfs.reduce((s, r) => s + teu(r.c.size), 0), addDays }
  }, [jos.rows, cs.rows, cfs, cfg.map])
  return { ...d, loading: jos.loading || cs.loading || cfg.loading, error: jos.error ?? cs.error, reload }
}
