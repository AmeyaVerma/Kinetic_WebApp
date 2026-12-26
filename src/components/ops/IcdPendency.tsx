import { placeWord } from '../../lib/finalPlace'
import { useEffect, useState } from 'react'
import { readMnrBoxes } from '../../lib/mnrBoxes'
import type { MnrBox } from '../../lib/rksMnr'
import { icdPendencyOf, type IcdPendency } from '../../lib/icdPendency'
import { ActionList } from '../ui/rksCards'
import { Card } from './ui'
import { plural, todayIso } from './format'

/**
 * "ICD pendency" on RKS Home (Ameya, 21 Dec: "the icd pendency report which is to be shown to admins and chitra ma'am and dhannajay sir").
 * The short form of Reports > MNR > Pendency: import containers going on to an ICD (FPOD is not the POD) that reached the port but not the ICD
 * yet, per route, with the longest wait. Same data and rules as the report (rks_mnr_boxes, lib/rksPendency.ts). No amounts.
 */

export function useIcdPendency(enabled = true): IcdPendency | null | undefined {
  const [data, setData] = useState<IcdPendency | null | undefined>(undefined)
  useEffect(() => {
    if (!enabled) { setData(null); return }
    let live = true
    void readMnrBoxes().then(({ data: boxes, error }) => {
      if (!live) return
      if (error) { setData(null); return }
      setData(icdPendencyOf((boxes as MnrBox[] | null) ?? [], todayIso()))
    }, () => { if (live) setData(null) })
    return () => { live = false }
  }, [enabled])
  return enabled ? data : null
}


export function IcdPendencyCard({ data, className = '' }: { data: IcdPendency | null | undefined; className?: string }) {
  if (data === null) return null
  const mixed = placeWord(data?.routes.map((r) => r.fpod) ?? []) !== 'ICD' // Hazira is a port, not an ICD (25 Dec)
  return (
    <Card title={mixed ? 'ICD and port pendency' : 'ICD pendency'} right={<a className="ops-link" href="/reports?view=mnr">Report</a>} className={className}>
      <div className="rkc-pad" data-testid="home-icd-pendency">
        <p className="text-[12.5px] text-text-muted">At the port, not yet at the {mixed ? 'final place' : 'ICD'}</p>
        <p className="text-[28px] font-bold leading-tight text-text">{data === undefined ? '–' : data.atPort}</p>
        <p className="text-[12.5px] text-text-muted">{data && data.longest !== null ? `Longest wait ${plural(data.longest, 'day')} since port in` : ''}</p>
      </div>
      <ActionList empty="No container is waiting for an ICD." rows={data === undefined ? undefined : data.routes.slice(0, 4).map((c) => ({
        key: c.route, title: c.route,
        sub: [c.by.atfinal ? `${c.by.atfinal} at ${c.fpod}, not out` : '', c.by.arrive ? `${c.by.arrive} yet to arrive` : ''].filter(Boolean).join(' · ') || undefined,
        count: c.by.podonly, tone: (c.by.podonly ? ((c.longest ?? 0) > 7 ? 'danger' : 'warn') : 'ok') as 'danger' | 'warn' | 'ok', to: '/reports?view=mnr', button: 'Open',
      }))} />
    </Card>
  )
}
