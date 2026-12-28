import { CloudOff, Lock } from 'lucide-react'
import { Link } from 'react-router-dom'
import { retryAccess } from '../../lib/access'

/** What staff see on an Admin-only page (Rates, Zoho sync, SOA, Users and Roles, Bin and year close): a simple lock page,
 *  not a broken screen or a redirect (spec section 3). */
export function LockPage({ title, what = 'This page' }: { title?: string; what?: string }) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center" data-testid="lock-page">
      <div className="max-w-sm rounded-card border border-border bg-surface px-8 py-10 text-center">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-surface-head text-text-muted">
          <Lock size={20} aria-hidden="true" />
        </div>
        {title && <h1 className="mb-1 font-sans text-fs-title font-semibold text-text">{title}</h1>}
        <p className="text-fs-section font-semibold text-text">Admin only</p>
        <p className="mt-1.5 text-fs-body text-text-muted">{what} is open to Admins only. Ask an Admin if you need something from it.</p>
        <Link to="/home" className="mt-5 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Back to Home</Link>
      </div>
    </div>
  )
}

/** Siddharth 168–171: what an RKS staff member sees on a page their ticks don't open, in place of a jump to Home.
 *  The menu already hides these pages; this covers a typed address, a bookmark or an old link. */
export function NoAccessNote() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" data-testid="no-access">
      <div className="max-w-sm rounded-card border border-border bg-surface px-6 py-8 text-center">
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-head text-text-muted">
          <Lock size={18} aria-hidden="true" />
        </div>
        <p role="heading" aria-level={1} className="text-fs-section font-semibold text-text">You don't have access to this — ask an Admin.</p>
        <Link to="/home" className="mt-4 inline-block rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Back to Home</Link>
      </div>
    </div>
  )
}

/** kr/018: a person's access could not be read, so the page says that and offers Retry. It used to say "You don't have access", which was not true. */
export function AccessFailed() {
  return (
    <div className="flex min-h-[40vh] items-center justify-center" role="alert" data-testid="access-failed">
      <div className="max-w-sm rounded-card border border-border bg-surface px-6 py-8 text-center">
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface-head text-text-muted">
          <CloudOff size={18} aria-hidden="true" />
        </div>
        <p role="heading" aria-level={1} className="text-fs-section font-semibold text-text">Could not load your access</p>
        <p className="mt-1.5 text-fs-body text-text-muted">Check your internet and try again.</p>
        <button type="button" onClick={retryAccess} className="mt-4 rounded-btn border border-border px-3 py-1.5 text-fs-body font-medium text-accent hover:bg-surface-head">Retry</button>
      </div>
    </div>
  )
}
