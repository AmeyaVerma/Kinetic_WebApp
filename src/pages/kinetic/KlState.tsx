import type { ReactNode } from 'react'
import { PlugZap, Hammer } from 'lucide-react'
import { Link } from 'react-router-dom'

/**
 * Kinetic NVOCC (P0–P11): the two quiet states a Kinetic screen shows before its part is ready.
 * - NotSwitchedOn: the screen is built but the SQL file it needs (10xx) has not been applied on the database yet.
 * - BeingBuilt: a menu item whose screen lands in a later phase of this build.
 * Both use the design tokens only, so they read in light and dark and on a phone.
 */
export function NotSwitchedOn({ what, file }: { what: string; file?: string }) {
  return (
    <div className="rounded-card border border-border bg-surface px-5 py-6 text-center" data-testid="kl-not-on">
      <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-head text-text-muted">
        <PlugZap size={18} aria-hidden="true" />
      </div>
      <p className="text-fs-section font-semibold text-text">{what} is not switched on yet</p>
      <p className="mt-1 text-fs-body text-text-muted">
        The database part for this screen has not been added yet{file ? ` (file ${file})` : ''}. Nothing is lost; it opens here once an Admin adds it.
      </p>
    </div>
  )
}

export function BeingBuilt({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" data-testid="kl-being-built">
      <div className="max-w-md rounded-card border border-border bg-surface px-6 py-8 text-center">
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-head text-text-muted">
          <Hammer size={18} aria-hidden="true" />
        </div>
        <p className="text-fs-section font-semibold text-text">{title}</p>
        <p className="mt-1 text-fs-body text-text-muted">{children ?? 'This Kinetic screen is still being built.'}</p>
        <Link to="/home" className="mt-4 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Back to Home</Link>
      </div>
    </div>
  )
}

/** True when a Supabase error says the table, view or function is not there yet (SQL file not applied). */
export function isMissing(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false
  const c = err.code ?? ''
  const m = (err.message ?? '').toLowerCase()
  return c === '42P01' || c === '42883' || c === 'PGRST202' || c === 'PGRST205' || c === '42703' || m.includes('does not exist') || m.includes('could not find the function') || m.includes('could not find the table') || m.includes('schema cache')
}
