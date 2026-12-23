import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { plural } from './format'
import type { Urgent } from '../../lib/companyReport'

const muted = 'text-[12.5px] text-text-muted'
const link = 'font-semibold text-link hover:underline'

export function Pill({ tone = 'muted', children }: { tone?: 'ok' | 'warn' | 'danger' | 'muted' | 'accent'; children: ReactNode }) {
  const c = { ok: 'bg-oks text-ok', warn: 'bg-chip-customs-bg text-chip-customs-fg', danger: 'bg-ers text-er', muted: 'bg-surface-2 text-text-muted', accent: 'bg-accent-tint text-accent' }[tone]
  return <span className={`inline-block whitespace-nowrap rounded-badge px-2 py-0.5 text-[12px] font-semibold ${c}`}>{children}</span>
}

/** Freight bookings open by id, Kinetic NVOCC bookings by number. */
export const bookingPath = (id: string, ref: string) => (/^KLNVO/i.test(ref) ? `/nvocc/${encodeURIComponent(ref)}` : `/freight/${id}`)
export const Ref = ({ id, r }: { id: string | null; r: string }) => (id && r ? <Link className={link} to={bookingPath(id, r)}>{r}</Link> : <span className="text-text-muted">{r || 'Not linked'}</span>)
const whenWords = (n: number) => (n < 0 ? `${plural(-n, 'day')} late` : n === 0 ? 'Today' : `In ${plural(n, 'day')}`)
/** What is due within 5 days or already late, by kind; each opens to its bookings. */
export function UrgentList({ urgent, open }: { urgent: Urgent[]; open?: boolean }) {
  const [at, setAt] = useState<string | null>(null)
  if (!urgent.length) return <p className="px-5 py-5 text-[13px] text-text-muted">Nothing is due in the next 5 days.</p>
  return <ul className="divide-y divide-border" data-testid="urgent-list">{urgent.map((u) => {
    const on = open && at === u.key
    const body = <><span className="min-w-0"><span className="block text-[13.5px] font-medium text-text">{u.title}</span><span className={`block ${muted}`}>{u.sub}</span></span><span className="flex shrink-0 items-center gap-1"><Pill tone="danger">{u.rows.length}</Pill><ChevronRight size={15} className={`text-text-muted ${on ? 'rotate-90' : ''}`} aria-hidden="true" /></span></>
    const cls = 'flex min-h-11 w-full items-center justify-between gap-3 px-5 py-2.5 text-left hover:bg-accent-tint'
    return <li key={u.key}>
      {open ? <button type="button" aria-expanded={on} className={cls} onClick={() => setAt(on ? null : u.key)}>{body}</button> : <Link to="/company" className={cls}>{body}</Link>}
      {on && <ul className="divide-y divide-border border-t border-border bg-surface-2/40">{u.rows.map((r) => <li key={r.id} className="flex items-start justify-between gap-3 px-5 py-2 text-[13px]"><span className="min-w-0">{u.key === 'bills' ? <b className="break-all font-semibold text-text">{r.ref}</b> : <Ref id={r.id} r={r.ref} />}<span className={`block ${muted}`}>{r.party}</span></span><span className="shrink-0 text-right"><b className="font-semibold text-text">{r.note}</b><span className={`block text-[12px] ${r.days < 0 ? 'text-danger' : 'text-text-muted'}`}>{u.key === 'bills' ? whenWords(r.days) : r.days < 0 ? `${plural(-r.days, 'day')} ago` : whenWords(r.days)}</span></span></li>)}</ul>}
    </li>
  })}</ul>
}
