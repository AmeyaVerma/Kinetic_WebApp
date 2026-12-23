import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { readAllBoxes, readMnrBoxes } from '../../../lib/mnrBoxes'
import { useAuthStore } from '../../../store/useAuthStore'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import type { MnrBox } from '../../../lib/rksMnr'
import { Bk, todayIst } from '../../rks-booking/ui'
import { MnrLoading, MnrPanel, MnrSelect, MnrToolbar } from '../../rks-booking/mnrUi'
import { MnrPendencyReport } from '../../rks-booking/MnrPendencyReport'
import { EmptyOffloadReport } from '../../ops/EmptyOffload'
import { MnrRepairReports } from '../../rks-booking/MnrRepairReports'

/**
 * 20 Dec (page plan, Ameya "Build it"): the MNR Pendency and Repairs reports moved from the MNR page to Reports, as the MNR tab (RKS only).
 * Same reports and data (rks_mnr_boxes, SQL 1221/1612/1613); the MNR page keeps the tracking list. ?r=repairs opens the Repairs report, ?r=empty the Empty offloading status (23 Dec).
 */
export function MnrReportsTab() {
  const [params, setParams] = useSearchParams()
  const which = params.get('r') === 'repairs' ? 'repairs' : params.get('r') === 'empty' ? 'empty' : 'pendency'
  const [boxes, setBoxes] = useState<MnrBox[] | null>(null)
  const [err, setErr] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  const today = todayIst()
  useEffect(() => {
    if (which === 'repairs' || boxes) return
    void (which === 'empty' ? readAllBoxes() : readMnrBoxes()).then(({ data, error }) => {
      if (error) setErr(error.message)
      else setBoxes((data as MnrBox[]) ?? [])
    })
  }, [which, boxes])
  const pick = (v: string) => { const n = new URLSearchParams(params); if (v !== 'pendency') n.set('r', v); else n.delete('r'); setBoxes(null); setParams(n, { replace: true }) }
  const picker = (
    <MnrSelect label="Report" strong value={which} onChange={(e) => pick(e.target.value)}>
      <option value="pendency">Pendency report</option><option value="empty">Empty offloading status</option><option value="repairs">Repairs report</option>
    </MnrSelect>
  )
  const fpodReady = !!boxes?.some((x) => 'fpod_in_on' in x)
  return (
    <Bk className="space-y-4">
      {err && <p className="text-[13px] text-danger">{err}</p>}
      {which === 'repairs'
        ? <MnrRepairReports today={today} companyName={companyName} logo={logo} picker={picker} />
        : boxes === null
          ? <div className="space-y-4"><MnrToolbar left={picker} /><MnrPanel><MnrLoading /></MnrPanel></div>
          : which === 'empty' ? <EmptyOffloadReport boxes={boxes} today={today} companyName={companyName} logo={logo} picker={picker} />
          : <MnrPendencyReport boxes={boxes} today={today} companyName={companyName} logo={logo} fpodReady={fpodReady} picker={picker} />}
    </Bk>
  )
}
