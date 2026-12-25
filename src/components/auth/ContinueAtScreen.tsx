import type { CompanyKind } from '../../lib/company'
import { PORTAL_SITES } from '../../lib/portalHost'
import { CompanyMark } from './CompanyMark'

/**
 * Subdomains v2 (22 Dec, Ameya): a person who works for one company only signs in at that company's address. If they sign in
 * on shippingdesk.in the password is accepted and this step follows: "Your login is for RKS Global Logistics. Continue at
 * rks.shippingdesk.in". The sign-in is shared by every address, so Continue opens it with no second sign-in.
 */
export function ContinueAtScreen({ kind, onContinue, onSignOut }: { kind: CompanyKind; onContinue: () => void; onSignOut: () => void }) {
  const site = PORTAL_SITES[kind]
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4" data-testid="continue-at">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-6 text-center shadow-card">
        <div className="mb-4 flex justify-center text-heading"><CompanyMark kind={kind} size={38} /></div>
        <h1 className="text-base font-semibold text-heading">Your login is for {site.name}</h1>
        <p className="mt-2 text-sm text-muted">{site.name} staff sign in at their own address. You are signed in. Continue there, no second sign-in is needed.</p>
        <button onClick={onContinue} className="mt-5 inline-block w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-ink">
          Continue at {site.host}
        </button>
        <p className="mt-3 text-xs text-muted">Next time, go straight to <span className="font-semibold text-heading">{site.host}</span> to sign in.</p>
        <div>
          <button onClick={onSignOut} className="mt-4 text-xs font-medium text-link hover:underline">Sign out</button>
        </div>
      </div>
    </div>
  )
}
