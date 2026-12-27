import { useState } from 'react'
import type { CompanyKind } from '../../lib/company'
import { loginBrand } from '../../lib/loginBrand'
import { RksGlassLogo } from '../layout/RksGlassLogo'

/** On a dark screen (the sign-in pages) each company wears the logo its own top bar shows inside the ERP (RksTopNav, FedrexTopNav), straight on
 *  the page with no white box (Siddharth, 22 Dec: "change the logos as in the erp"). RKS is drawn (RksGlassLogo). */
const BAR_LOGO: Partial<Record<CompanyKind, { src: string; height: number }>> = {
  kinetic: { src: '/brand/kinetic-line-light.webp', height: 26 },
  fedrex: { src: '/brand/fedrex-mark-white.webp', height: 22 },
}

/**
 * A company's logo and name for the screens shown before anyone is signed in (company sign-in, "Continue at" step).
 * Before sign-in the database cannot be read, so the logo is the bundled file (public/brand); if that file is missing the
 * name stands alone. Subdomains v2, 22 Dec.
 */
export function CompanyMark({ kind, size = 40, nameClass = '', onDark = false }: { kind: CompanyKind; size?: number; nameClass?: string; onDark?: boolean }) {
  const brand = loginBrand(kind)
  // Kinetic's logo is a wordmark that already spells the name, so the name is not repeated beside it.
  const bar = onDark ? BAR_LOGO[kind] : undefined
  const [broken, setBroken] = useState(false)
  return (
    <span className="inline-flex items-center gap-3">
      {onDark && kind === 'rks'
        ? <RksGlassLogo className="h-[30px] w-auto" />
        : !broken && (bar
          ? <img src={bar.src} alt="" style={{ height: bar.height, width: 'auto' }} onError={() => setBroken(true)} />
          : <img src={brand.logo} alt="" style={{ height: size, width: 'auto', maxWidth: size * 3.2 }} className="object-contain" onError={() => setBroken(true)} />)}
      {(broken || kind !== 'kinetic') && <span className={`font-semibold leading-tight ${nameClass}`} style={{ fontSize: Math.round(size * 0.46) }}>{brand.name}</span>}
    </span>
  )
}
