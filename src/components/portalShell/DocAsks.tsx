import { Link } from 'react-router-dom'
import { PORTAL_SITES } from '../../lib/portalHost'
import type { CompanyKind } from '../../lib/company'
import { Banner, Empty, PCard, P_TD, P_TH, MONO, BTN, LINK } from './PortalShell'
import { Chip, type ChipVariant } from '../ui/Chip'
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
const STATUS: Record<DocAsk['status'], { label: string; chip: ChipVariant }> = {
  Open: { label: 'Waiting for you', chip: 'customs' },
  Sent: { label: 'Sent, being checked', chip: 'transit' },
  Done: { label: 'Received', chip: 'delivered' },
}

/** The banner the pack puts on Documents while the company is waiting on papers. */
export function DocAsksBanner({ company, asks, onShow }: { company: CompanyKind; asks: DocAsk[]; onShow?: () => void }) {
  const open = openAsks(asks)
  if (open.length === 0) return null
  const short = company === 'rks' ? 'RKS' : company === 'kinetic' ? 'Kinetic' : PORTAL_SITES[company].name
  const late = open.filter((a) => a.dueOn && a.dueOn < today()).length
  return (
    <Banner tone="warn" action={onShow ? <button type="button" onClick={onShow} className={BTN}>Show what is asked</button> : undefined}>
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
          <thead className="bg-surface-head"><tr className="border-b border-row-line"><th className={P_TH}>Document</th><th className={P_TH}>Booking or shipment</th><th className={P_TH}>Asked on</th><th className={P_TH}>Send by</th><th className={P_TH}>Status</th><th className={P_TH} /></tr></thead>
          <tbody>
            {asks.map((a) => {
              const st = STATUS[a.status]
              const late = a.status === 'Open' && a.dueOn != null && a.dueOn < t
              return (
                <tr key={a.id} className="border-b border-row-line last:border-0">
                  <td className={`${P_TD} font-medium`}>{a.docType}</td>
                  <td className={P_TD}>{a.ref ? <span className={MONO}>{a.ref}</span> : 'General'}</td>
                  <td className={P_TD}>{day(a.createdAt)}</td>
                  <td className={`${P_TD} ${late ? 'font-semibold !text-danger' : ''}`}>{day(a.dueOn)}</td>
                  <td className={P_TD}><Chip variant={st.chip}>{st.label}</Chip></td>
                  <td className={`${P_TD} text-right`}>
                    <Link to={`${threadPath}?thread=${encodeURIComponent(a.threadId)}`} className={`whitespace-nowrap ${LINK}`}>
                      {a.status === 'Open' ? 'Send the file' : 'Open'}
                    </Link>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-row-line px-5 py-3 text-[13px] text-text-muted">Reply on the request with the file attached. It shows here as sent until we check it.</p>
    </PCard>
  )
}
