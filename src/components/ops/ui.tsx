import type { ReactNode } from 'react'
import './ops.css'
import type { ChipKind } from './data'
import { PageHeader } from '../ui/PageHeader'
import { Card as UiCard, CardHeader } from '../ui/Card'
import { StatCard } from '../ui/StatCard'
import { Chip as UiChip } from '../ui/Chip'
import { Tabs as UiTabs } from '../ui/Tabs'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'

/**
 * T2's thin layer over T1's shared components (T1-CP1): PageHeader, Card, StatCard, Chip, Tabs, AdminOnlyTag. The T2 screens import from
 * here so their call sites stay short; every piece draws with T1's component and colour variables.
 */

export function OpsPage({ title, sub, actions, children }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="ops space-y-4">
      <PageHeader title={title} subtitle={sub} actions={actions} />
      {children}
    </div>
  )
}

/** A grey placeholder of a set size (T1's shimmer). */
export function Skel({ w = '100%', h = 12, className = '' }: { w?: number | string; h?: number; className?: string }) {
  return <span className={`shimmer block rounded-chip ${className}`} style={{ width: w, height: h }} aria-hidden="true" />
}

/** T1's StatCard. `value` undefined = still loading (grey placeholder, same size). */
export function Stat({ label, value, note, tone, to, onClick, adminOnly, tag }: { label: string; value: ReactNode | undefined; note?: ReactNode; tone?: 'warn' | 'danger' | 'accent'; to?: string; onClick?: () => void; adminOnly?: boolean; tag?: string }) {
  return <StatCard label={label} value={value ?? ''} loading={value === undefined} hint={note} to={to} onClick={onClick}
    tone={tone === 'warn' ? 'warning' : tone} tag={adminOnly ? <AdminOnlyTag /> : tag ? <span className="text-fs-caption font-semibold uppercase tracking-wide text-text-muted">{tag}</span> : undefined} />
}

export function AdminOnly() {
  return <AdminOnlyTag />
}

export function Chip({ kind, children, title }: { kind: ChipKind; children: ReactNode; title?: string }) {
  return <UiChip variant={kind} title={title}>{children}</UiChip>
}

export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <UiCard className={`overflow-hidden ${className}`}>
      {title !== undefined && <CardHeader title={title} action={right} />}
      {children}
    </UiCard>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string; n?: number }[]; value: T; onChange: (v: T) => void }) {
  return <UiTabs tabs={tabs.map((t) => ({ key: t.id, label: t.label, badge: t.n }))} active={value} onChange={(k) => onChange(k as T)} />
}
