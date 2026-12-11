import type { ReactNode } from 'react'
import './ops.css'
import type { ChipKind } from './data'

/**
 * T2's small building blocks. They follow T1's shared component names (StatCard, Chip, Skeleton) so the swap after T1-CP1 is a rename;
 * until then they live here so T2 does not edit T1's files.
 */

export function OpsPage({ title, sub, actions, children }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="ops space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="ops-title">{title}</h1>
          {sub && <p className="ops-sub">{sub}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  )
}

export function Skel({ w = '100%', h = 12, className = '' }: { w?: number | string; h?: number; className?: string }) {
  return <span className={`ops-skel block ${className}`} style={{ width: w, height: h }} aria-hidden="true" />
}

/** A count card. While `value` is undefined it shows a grey placeholder of the same size, so nothing jumps when the number arrives. */
export function Stat({ label, value, note, tone, onClick, adminOnly }: { label: string; value: ReactNode | undefined; note?: ReactNode; tone?: 'warn' | 'danger' | 'accent'; onClick?: () => void; adminOnly?: boolean }) {
  const toneCls = tone === 'warn' ? 'ops-warn' : tone === 'danger' ? 'ops-danger' : tone === 'accent' ? 'ops-accent' : ''
  const body = (
    <>
      <div className="flex items-center justify-between gap-2"><span className="ops-stat-label">{label}</span>{adminOnly && <AdminOnly />}</div>
      <div className={`ops-stat-num ${toneCls}`}>{value === undefined ? <Skel w={56} h={24} /> : value}</div>
      {note !== undefined && <div className="ops-cap mt-1 truncate">{value === undefined ? <Skel w={110} h={10} /> : note}</div>}
    </>
  )
  return onClick ? <button type="button" onClick={onClick} className="ops-card ops-stat">{body}</button> : <div className="ops-card ops-stat">{body}</div>
}

export function AdminOnly() {
  return <span className="ops-tag ops-tag-admin" title="Only Admins see this">Admin only</span>
}

export function Chip({ kind, children, title }: { kind: ChipKind; children: ReactNode; title?: string }) {
  return <span className={`ops-chip ops-chip-${kind}`} title={title}>{children}</span>
}

export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`ops-card ${className}`}>
      {title !== undefined && <div className="ops-card-head"><h2 className="ops-h2">{title}</h2>{right}</div>}
      {children}
    </section>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; n?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="ops-tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className="ops-tab" onClick={() => onChange(t.id)}>
          {t.label}{t.n !== undefined && <span className="n">{t.n}</span>}
        </button>
      ))}
    </div>
  )
}

/** Grey rows of the table's own height while the list loads. */
export function SkelRows({ cols, rows = 8 }: { cols: number; rows?: number }) {
  return (
    <tbody>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i}>{Array.from({ length: cols }, (_, j) => <td key={j}><Skel w={j === 0 ? 110 : 70} /></td>)}</tr>
      ))}
    </tbody>
  )
}

export function Pager({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (pages <= 1) return <p className="ops-cap px-4 py-3">{total} {total === 1 ? 'row' : 'rows'}</p>
  return (
    <div className="flex items-center justify-between gap-2 px-4 py-3">
      <span className="ops-cap">Page {page + 1} of {pages} · {total} rows</span>
      <span className="flex gap-1">
        <button type="button" className="ops-btn ops-btn-sm" disabled={page === 0} onClick={() => onPage(page - 1)}>Previous</button>
        <button type="button" className="ops-btn ops-btn-sm" disabled={page >= pages - 1} onClick={() => onPage(page + 1)}>Next</button>
      </span>
    </div>
  )
}
