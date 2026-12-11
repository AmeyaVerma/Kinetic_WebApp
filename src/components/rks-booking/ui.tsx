import './bk.css'
import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'
import type { LcRole } from './lifecycleSpec'

/** T3 shared bits for the booking pages. Colours come from bk.css (token names only). */

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function parts(v: string | number | Date): { d: string; m: string; y: string; hh: string; mm: string } | null {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [y, m, d] = v.split('-')
    return { d, m: MON[Number(m) - 1], y, hh: '00', mm: '00' }
  }
  const dt = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(dt.getTime())) return null
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(dt)
  const g = (t: string) => f.find((p) => p.type === t)?.value ?? ''
  return { d: g('day'), m: g('month').slice(0, 3), y: g('year'), hh: g('hour') === '24' ? '00' : g('hour'), mm: g('minute') }
}
/** "08 Dec 2026"; with short, "08 Dec" (inside tables). Empty for nothing. */
export function bkDate(v: string | number | Date | null | undefined, short = false): string {
  if (v === null || v === undefined || v === '') return ''
  const p = parts(v)
  if (!p) return ''
  return short ? `${p.d} ${p.m}` : `${p.d} ${p.m} ${p.y}`
}
/** "08 Dec 2026, 14:30" (24-hour, IST). */
export function bkDateTime(v: string | number | Date | null | undefined, short = false): string {
  if (v === null || v === undefined || v === '') return ''
  const p = parts(v)
  if (!p) return ''
  return `${short ? `${p.d} ${p.m}` : `${p.d} ${p.m} ${p.y}`}, ${p.hh}:${p.mm}`
}
/** ₹2,84,500 (Indian grouping, no paise unless asked). */
export const inr = (n: number | null | undefined, paise = false) =>
  `₹${(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('en-IN', { minimumFractionDigits: paise ? 2 : 0, maximumFractionDigits: paise ? 2 : 0 })}`
/** $5,625 */
export const usd = (n: number | null | undefined) => `$${(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
export const amount = (n: number | null | undefined, currency: string | null | undefined) =>
  (currency ?? 'INR').toUpperCase() === 'INR' ? inr(n) : (currency ?? '').toUpperCase() === 'USD' ? usd(n) : `${(currency ?? '').toUpperCase()} ${(Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`
/** Today in IST as yyyy-mm-dd. */
export const todayIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })

/**
 * Admin, as the money rule reads it: the signed-in person is an Admin and is not previewing someone else. Money blocks render only for
 * an Admin until T4's money_visible() lands, and their queries are never sent for anyone else.
 */
export function useIsAdmin(): boolean {
  const user = useCurrentUser()
  const viewAs = useAuthStore((s) => s.viewAsRole)
  const preview = useAuthStore((s) => s.previewAs)
  return !preview && String(viewAs ?? user?.role ?? '') === 'admin'
}

export function Bk({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`bk ${className}`}>{children}</div>
}

export function BkCard({ title, tag, action, children, className = '', bodyClass = '' }: { title?: ReactNode; tag?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`bk-card ${className}`}>
      {(title || action) && (
        <div className="bk-card-head">
          {title && <h3 className="bk-card-title">{title}</h3>}
          {tag}
          {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
        </div>
      )}
      <div className={`bk-card-body ${bodyClass}`}>{children}</div>
    </section>
  )
}

export type ChipKind = 'transit' | 'arrived' | 'customs' | 'hold' | 'booked' | 'delivered' | 'outline'
export function Chip({ kind, children, title }: { kind: ChipKind; children: ReactNode; title?: string }) {
  return <span className={`bk-chip bk-chip-${kind}`} title={title}>{children}</span>
}

export function AdminOnlyTag() {
  return <span className="bk-admin-tag"><Lock size={10} aria-hidden="true" /> Admin only</span>
}

export function RoleTag({ role }: { role: LcRole | string }) {
  return <span className={`bk-role ${role === 'Admin' ? 'bk-role-admin' : ''}`}>{role}</span>
}

/** A grey placeholder of fixed size, shown until the numbers arrive (no layout jump). */
export function Skel({ w = '100%', h = 14, className = '' }: { w?: number | string; h?: number; className?: string }) {
  return <span aria-hidden="true" className={`bk-skel inline-block ${className}`} style={{ width: w, height: h }} />
}

export function Fact({ label, value, mono }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="bk-label">{label}</p>
      <p className={`mt-0.5 truncate text-[13px] ${mono ? 'bk-mono' : ''}`}>{value === null || value === undefined || value === '' ? <span className="bk-muted">Not set</span> : value}</p>
    </div>
  )
}

/** The plain lock page an Admin-only area shows staff (not a broken screen). */
export function LockedPanel({ what }: { what: string }) {
  return (
    <div className="bk-card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Lock size={20} className="bk-muted" aria-hidden="true" />
      <p className="bk-section">{what} is Admin only</p>
      <p className="bk-caption">Ask an Admin if you need something from it.</p>
    </div>
  )
}

export const initials = (name: string | null | undefined) =>
  (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?'
