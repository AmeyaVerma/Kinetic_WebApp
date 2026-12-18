import './bk.css'
import type { ReactNode } from 'react'
import type { LcRole } from './lifecycleSpec'

import { Card, CardHeader } from '../ui/Card'
import { Chip as UiChip, type ChipVariant } from '../ui/Chip'
import { AdminOnlyTag as UiAdminOnlyTag, useIsAdminView } from '../ui/AdminOnlyTag'
import { LockPage } from '../ui/LockPage'
import { fmtDay, fmtDayShort, fmtDayTime, fmtINR, fmtMoney, fmtUSD } from '../ui/format'

/**
 * T3 shared bits for the booking pages. Since T1-CP1 these are thin wrappers on T1's shared components (src/components/ui/*) and
 * formatters, so every T3 screen follows the shell's look. Colours come only from the token names.
 */

/** "08 Dec 2026"; with short, "08 Dec" (inside tables). Empty for nothing. */
export const bkDate = (v: string | number | Date | null | undefined, short = false): string => (short ? fmtDayShort(v) : fmtDay(v))
/** "08 Dec 2026, 14:30" (24-hour, IST). */
export const bkDateTime = (v: string | number | Date | null | undefined, short = false): string => {
  const s = fmtDayTime(v)
  return short && s ? `${fmtDayShort(v)}, ${s.split(', ')[1] ?? ''}` : s
}
/** ₹2,84,500 (Indian grouping). */
export const inr = (n: number | null | undefined, paise = false) => fmtINR(Number.isFinite(Number(n)) ? Number(n) : 0, paise ? 2 : 0)
/** $5,625 */
export const usd = (n: number | null | undefined) => fmtUSD(Number.isFinite(Number(n)) ? Number(n) : 0, 0)
export const amount = (n: number | null | undefined, currency: string | null | undefined) => fmtMoney(Number.isFinite(Number(n)) ? Number(n) : 0, (currency ?? 'INR').toUpperCase())
/** Today in IST as yyyy-mm-dd. */
export const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/** Admin view, as T1 reads it (money blocks render only in the Admin view until T4's money_visible() lands). */
export const useIsAdmin = useIsAdminView

export function Bk({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`bk ${className}`}>{children}</div>
}

export function BkCard({ title, tag, action, children, className = '', bodyClass }: { title?: ReactNode; tag?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  const head = !!(title || action)
  return (
    <Card className={className}>
      {head && <CardHeader title={title ?? ''} tag={tag} action={action ? <div className="flex items-center gap-2">{action}</div> : undefined} />}
      <div className={bodyClass ?? (head ? 'px-5 pb-4' : 'p-5')}>{children}</div>
    </Card>
  )
}

export type ChipKind = ChipVariant | 'outline'
export function Chip({ kind, children, title }: { kind: ChipKind; children: ReactNode; title?: string }) {
  if (kind === 'outline') return <span className="bk-chip bk-chip-outline" title={title}>{children}</span>
  return <UiChip variant={kind} title={title}>{children}</UiChip>
}

export const AdminOnlyTag = () => <UiAdminOnlyTag />

export function RoleTag({ role }: { role: LcRole | string }) {
  return <span className={`bk-role ${role === 'Admin' ? 'bk-role-admin' : ''}`}>{role}</span>
}

/** A grey placeholder of fixed size (T1's shimmer), shown until the numbers arrive (no layout jump). */
export function Skel({ w = '100%', h = 14, className = '' }: { w?: number | string; h?: number; className?: string }) {
  return <span aria-hidden="true" className={`shimmer inline-block rounded-chip ${className}`} style={{ width: w, height: h }} />
}

/** Siddharth 65: an empty value reads "—" in muted grey, the same as the read-only field pills. */
/** `wrap`: show the full text over up to two lines (party names), with the whole value on hover, instead of cutting it to one line. */
export function Fact({ label, value, mono, wrap }: { label: string; value: ReactNode; mono?: boolean; wrap?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="bk-label">{label}</p>
      <p className={`mt-0.5 text-[13px] ${wrap ? 'line-clamp-2 whitespace-normal break-words' : 'truncate'} ${mono ? 'bk-mono' : ''}`} title={wrap && typeof value === 'string' ? value : undefined}>{value === null || value === undefined || value === '' ? <span className="bk-muted">—</span> : value}</p>
    </div>
  )
}

/** The plain lock page an Admin-only area shows staff (T1's LockPage, not a broken screen). */
export function LockedPanel({ what }: { what: string }) {
  return <LockPage what={what} />
}

export const initials = (name: string | null | undefined) =>
  (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
