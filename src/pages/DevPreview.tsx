import { ArrowRight, Lock } from 'lucide-react'
import type { CompanyKind } from '../lib/company'
import { companyAddressUrl, movePath, switchAddressFor } from '../lib/companyAddress'
import { PORTAL_SITES } from '../lib/portalHost'
import { ContinueAtScreen } from '../components/auth/ContinueAtScreen'
import { CompanyMark } from '../components/auth/CompanyMark'
import { WrongAddressScreen } from '../App'

/**
 * Screens that need a signed-in person, drawn with made-up data so they can be looked at (npm run dev only; App.tsx mounts this
 * under /__preview/ when import.meta.env.DEV, so it is not in a build). Used for the subdomains v2 screenshots, 22 Dec.
 */
const kindOf = (): CompanyKind => { const k = new URLSearchParams(window.location.search).get('kind'); return k === 'kinetic' || k === 'fedrex' ? k : 'rks' }

function SwitchPreview() {
  const kind = kindOf()
  const target = switchAddressFor('www.shippingdesk.in', kind, true) ?? kind
  const url = companyAddressUrl(target, movePath('/'))
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-xl rounded-card border border-line bg-surface p-6 shadow-card">
        <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Admin, signed in at www.shippingdesk.in, picks {PORTAL_SITES[kind].name}</p>
        <div className="rounded-lg border border-line bg-bg p-3">
          <div className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-muted"><Lock size={13} /> https://www.shippingdesk.in/</div>
        </div>
        <div className="my-3 flex justify-center text-muted"><ArrowRight className="rotate-90" size={20} /></div>
        <div className="rounded-lg border border-line bg-bg p-3">
          <div className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-semibold text-heading" data-testid="new-address"><Lock size={13} /> {url}</div>
          <div className="mt-3 flex items-center gap-3 text-heading"><CompanyMark kind={kind} size={30} /><span className="text-xs text-muted">opens signed in, no second sign-in</span></div>
        </div>
        <p className="mt-3 text-[11px] text-muted">Drawn from the app's own rule (switchAddressFor + movePath). The real move is tested on live after Ameya's yes.</p>
      </div>
    </div>
  )
}

export function DevPreview() {
  const part = window.location.pathname.replace(/^\/__preview\/?/, '')
  const kind = kindOf()
  if (part === 'continue') return <ContinueAtScreen kind={kind} onContinue={() => undefined} onSignOut={() => undefined} />
  if (part === 'noaccess') return <WrongAddressScreen company={kind} own={['rks']} onSignOut={() => undefined} />
  if (part === 'switch') return <SwitchPreview />
  return <div className="p-6 text-sm">continue, noaccess, switch (add ?kind=rks|kinetic|fedrex)</div>
}
