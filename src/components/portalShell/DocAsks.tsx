import { Link } from 'react-router-dom'
import { isSiPaper, shortName } from './names'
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
  const short = shortName(company)
  const late = open.filter((a) => a.dueOn && a.dueOn < today()).length
  return (
    <Banner tone="warn" action={onShow ? <button type="button" onClick={onShow} className={BTN}>Show what is asked</button> : undefined}>
      {short} is waiting on {open.length === 1 ? '1 document' : `${open.length} documents`} from you{late ? `, ${late} past the date asked` : ''}.
    </Banner>
  )
}

/** `siPath`: the SI is a form on that page, not a file on a request (Kinetic customers). `canWrite` false: this login reads and cannot send. */
export function DocAsksList({ asks, threadPath, canWrite = true, siPath }: { asks: DocAsk[]; threadPath: string; canWrite?: boolean; siPath?: (ref: string) => string }) {
  if (asks.length === 0) return <PCard pad={false}><Empty>Nothing is asked from you right now.</Empty></PCard>
  const t = today()
  const look = (a: DocAsk) => {
    const si = siPath && a.ref && isSiPaper(a.docType) && a.status === 'Open' ? siPath(a.ref) : null
    return {
      st: STATUS[a.status], late: a.status === 'Open' && a.dueOn != null && a.dueOn < t,
      to: si ?? `${threadPath}?thread=${encodeURIComponent(a.threadId)}`, label: si ? 'Open the form' : canWrite && a.status === 'Open' ? 'Send the file' : 'Open',
    }
  }
  return (
    <PCard pad={false}>
      <ul className="divide-y divide-row-line md:hidden">
        {asks.map((a) => {
          const { st, late, to, label } = look(a)
          return (
            <li key={a.id}><Link to={to} className="block px-5 py-3 text-[13px]">
              <span className="flex items-start justify-between gap-2"><b className="font-medium">{a.docType}</b><Chip variant={st.chip}>{st.label}</Chip></span>
              <span className="mt-1 block text-text-muted">{a.ref ? <span className={MONO}>{a.ref}</span> : 'General'}{a.dueOn && <> · <span className={late ? 'font-semibold text-danger' : ''}>send by {day(a.dueOn)}</span></>}</span>
              <span className={`mt-1 block ${LINK}`}>{label}</span>
            </Link></li>
          )
        })}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[620px]">
          <thead className="bg-surface-head"><tr className="border-b border-row-line"><th className={P_TH}>Document</th><th className={P_TH}>Booking or shipment</th><th className={P_TH}>Asked on</th><th className={P_TH}>Send by</th><th className={P_TH}>Status</th><th className={P_TH} /></tr></thead>
          <tbody>
            {asks.map((a) => {
              const { st, late, to, label } = look(a)
              return (
                <tr key={a.id} className="border-b border-row-line last:border-0">
                  <td className={`${P_TD} font-medium`}>{a.docType}</td>
                  <td className={P_TD}>{a.ref ? <span className={MONO}>{a.ref}</span> : 'General'}</td>
                  <td className={P_TD}>{day(a.createdAt)}</td>
                  <td className={`${P_TD} ${late ? 'font-semibold !text-danger' : ''}`}>{day(a.dueOn)}</td>
                  <td className={P_TD}><Chip variant={st.chip}>{st.label}</Chip></td>
                  <td className={`${P_TD} text-right`}>
                    <Link to={to} className={`whitespace-nowrap ${LINK}`}>
                      {label}
                    </Link>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {canWrite && <p className="border-t border-row-line px-5 py-3 text-[13px] text-text-muted">Reply on the request with the file attached. It shows here as sent until we check it.</p>}
    </PCard>
  )
}
