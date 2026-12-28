import { Link } from 'react-router-dom'
import { useCompanyKind } from '../../lib/company'
import { useFeature } from '../../lib/features'
import { fmtDay } from './format'

export interface Due { id: string; ref: string; customer?: string | null; vessel?: string | null; voyage?: string | null; pod?: string | null; eta: string | null; late: number }
/**
 * One booking on a "due before arrival" card (RKS audit F173, F179, F185). The number is never shortened and has its own line; the customer, then the vessel with the port, stand under
 * it. Kinetic has the same row with the switch one_home, and its old row without. On a wide card (`wide`) the same facts stand in columns, so the number and its days are not a screen apart.
 */
export function DueRow({ r, to, title, words, arrival, wide = false, day = 'ETA' }: { r: Due; to: string; title: string; /** "37 days overdue" */ words: string; /** "ETA passed 22 days ago" */ arrival: string; wide?: boolean; /** what the date in `eta` is, when it is not the ETA */ day?: string }) {
  const vessel = [[r.vessel, r.voyage].filter(Boolean).join(' ') || 'Vessel not set', r.pod || 'Port not set'].join(' · ')
  const kind = useCompanyKind(), one = useFeature('one_home'), rks = kind === 'rks' || one
  if (!rks) return (
    <Link to={to} className="rkc-week-row" title={title} style={{ gridTemplateColumns: '76px minmax(0, 1fr) auto' }}>
      <span className="rkc-week-when">{day}<br />{fmtDay(r.eta, true)}</span>
      <span className="min-w-0">
        <span className="rkc-week-title sm:truncate">{r.ref}{r.customer ? ` · ${r.customer}` : ''}</span>
        <span className="rkc-action-sub sm:truncate">{vessel.replace('Port not set', 'POD not set')}</span>
      </span>
      <span className="flex flex-col items-end gap-1"><span className={`rkc-pill rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{words}</span><span className="whitespace-nowrap text-[12px] text-text-muted">{arrival}</span></span>
    </Link>
  )
  const pill = <span className={`rkc-pill shrink-0 whitespace-nowrap rkc-pill-${r.late > 0 ? 'danger' : 'warn'}`}>{words}</span>
  return (
    <Link to={to} className={`rkc-week-row !block ${wide ? 'lg:!grid' : ''}`} title={title} style={wide ? { gridTemplateColumns: '9.5rem minmax(0, 1.2fr) minmax(0, 1.4fr) 13rem 9rem', alignItems: 'center', gap: 16 } : undefined} data-testid="due-row">
      <span className="flex items-center justify-between gap-2"><span className="rkc-week-title whitespace-nowrap">{r.ref}</span><span className={wide ? 'lg:hidden' : ''}>{pill}</span></span>
      <span className={`block truncate text-[13px] ${wide ? 'lg:font-medium' : ''}`} title={r.customer ?? undefined}>{r.customer || 'No customer'}</span>
      <span className="rkc-action-sub block truncate" title={vessel}>{vessel}</span>
      <span className="block text-[12px] text-text-muted">{day} {fmtDay(r.eta, true)} · {arrival.replace(/^ETA /, '')}</span>
      {wide && <span className="hidden justify-self-end lg:block">{pill}</span>}
    </Link>
  )
}
