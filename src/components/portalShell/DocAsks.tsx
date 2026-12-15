import { Link } from 'react-router-dom'
import { PORTAL_SITES } from '../../lib/portalHost'
import type { CompanyKind } from '../../lib/company'
import { Banner, Empty, PCard, P_TD, P_TH, MONO } from './PortalShell'
import { openAsks, type DocAsk } from './portalApi'

/**
 * "Asked from you" (pack KC08, R06, KA08; SQL 1213): documents the company asked this portal for. Each ask is a request
 * thread, so the customer or agent answers by replying there with the file; `threadPath` is that page (/requests or
 * /agent/messages). Status: Open (nothing sent), Sent (a file went back, waiting for a check), Done (received).
 */
const day = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
const today = () => new Date().toLocaleDateString('en-CA')
const STATUS: Record<DocAsk['status'], { label: string; fg: string; bg: string }> = {
  Open: { label: 'Waiting for you', fg: '#B45309', bg: '#FEF3C7' },
  Sent: { label: 'Sent, being checked', fg: '#1D4ED8', bg: '#DBEAFE' },
  Done: { label: 'Received', fg: '#15803D', bg: '#DCFCE7' },
}

/** The banner the pack puts on Documents while the company is waiting on papers. */
export function DocAsksBanner({ company, asks, onShow }: { company: CompanyKind; asks: DocAsk[]; onShow?: () => void }) {
  const open = openAsks(asks)
  if (open.length === 0) return null
  const short = company === 'rks' ? 'RKS' : company === 'kinetic' ? 'Kinetic' : PORTAL_SITES[company].name
  const late = open.filter((a) => a.dueOn && a.dueOn < today()).length
  return (
    <Banner colour="#92400E" light="#FEF3C7" action={onShow ? <button type="button" onClick={onShow} className="rounded-[6px] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#92400E]">Show what is asked</button> : undefined}>
      {short} is waiting on {open.length === 1 ? '1 document' : `${open.length} documents`} from you{late ? `, ${late} past the date asked` : ''}.
    </Banner>
  )
}

export function DocAsksList({ asks, threadPath }: { asks: DocAsk[]; threadPath: string }) {
  if (asks.length === 0) return <PCard pad={false}><Empty>Nothing is asked from you right now.</Empty></PCard>
  const t = today()
  return (
    <PCard pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px]">
          <thead><tr className="border-b border-[#EEF2F6]"><th className={P_TH}>Document</th><th className={P_TH}>Booking or shipment</th><th className={P_TH}>Asked on</th><th className={P_TH}>Send by</th><th className={P_TH}>Status</th><th className={P_TH} /></tr></thead>
          <tbody>
            {asks.map((a) => {
              const st = STATUS[a.status]
              const late = a.status === 'Open' && a.dueOn != null && a.dueOn < t
              return (
                <tr key={a.id} className="border-b border-[#EEF2F6] last:border-0">
                  <td className={`${P_TD} font-medium`}>{a.docType}</td>
                  <td className={P_TD}>{a.ref ? <span className={MONO}>{a.ref}</span> : 'General'}</td>
                  <td className={P_TD}>{day(a.createdAt)}</td>
                  <td className={P_TD} style={late ? { color: '#B91C1C', fontWeight: 600 } : undefined}>{day(a.dueOn)}</td>
                  <td className={P_TD}><span className="inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: st.fg, background: st.bg }}>{st.label}</span></td>
                  <td className={`${P_TD} text-right`}>
                    <Link to={`${threadPath}?thread=${encodeURIComponent(a.threadId)}`} className="whitespace-nowrap text-[12px] font-semibold underline-offset-2 hover:underline">
                      {a.status === 'Open' ? 'Send the file' : 'Open'}
                    </Link>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-[#EEF2F6] px-4 py-2.5 text-[12px] text-[#64748B]">Reply on the request with the file attached. It shows here as sent until we check it.</p>
    </PCard>
  )
}
