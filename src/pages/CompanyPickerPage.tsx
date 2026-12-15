import { useEffect, useState } from 'react'
import { loginBrand } from '../lib/loginBrand'
import { PICKER_ORDER, PORTAL_SITES } from '../lib/portalHost'
import type { CompanyKind } from '../lib/company'

/**
 * Portal pack 2.1: "Which company are you working with?" One card per company, no login form here.
 * Each card opens that company's own address, where its own sign-in lives. Shown at /companies on any address,
 * and at shippingdesk.in itself once VITE_ROOT_PICKER is set (docs/PORTAL_PLAN.md, DEV step 6).
 */
const BLURB: Record<CompanyKind, string> = {
  kinetic: 'Customers and overseas agents',
  rks: 'Customers',
  fedrex: 'Terminal staff',
}

function CompanyCard({ kind }: { kind: CompanyKind }) {
  const site = PORTAL_SITES[kind]
  const logo = loginBrand(kind).logo
  const [logoOk, setLogoOk] = useState(true)
  return (
    <a
      href={`https://${site.host}/`}
      data-testid={`company-card-${kind}`}
      className="group flex items-center gap-4 rounded-[12px] border border-[#E2E8F0] bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2"
      style={{ borderLeft: `4px solid ${site.colour}` }}
    >
      <div className="flex h-12 w-24 shrink-0 items-center justify-center rounded-[8px] bg-white">
        {logoOk
          ? <img src={logo} alt="" onError={() => setLogoOk(false)} className="max-h-full max-w-full object-contain" />
          : <span className="text-xs font-bold" style={{ color: site.colour }}>{site.name}</span>}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[15px] font-semibold text-[#0F1B2D]">{site.name}</div>
        <div className="text-xs text-[#64748B]">{BLURB[kind]}</div>
      </div>
      <span className="text-sm font-semibold" style={{ color: site.colour }} aria-hidden>Sign in →</span>
    </a>
  )
}

export function CompanyPickerPage() {
  useEffect(() => { document.title = 'Choose company · ShippingDesk' }, [])
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#F3F5F9] px-4 py-10 font-sans">
      <div className="w-full max-w-[460px]">
        <h1 className="text-center text-[22px] font-bold text-[#0F1B2D]">Which company are you working with?</h1>
        <p className="mt-1 text-center text-sm text-[#64748B]">Pick the company that sent you your login.</p>
        <div className="mt-6 flex flex-col gap-3">
          {PICKER_ORDER.map((k) => <CompanyCard key={k} kind={k} />)}
        </div>
        <p className="mt-8 text-center text-[11px] text-[#94A3B8]">Powered by ShippingDesk</p>
      </div>
    </main>
  )
}
