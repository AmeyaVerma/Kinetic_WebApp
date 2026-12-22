import { useState } from 'react'
import type { CompanyKind } from '../../lib/company'
import { loginBrand } from '../../lib/loginBrand'

/**
 * A company's logo and name for the screens shown before anyone is signed in (company sign-in, "Continue at" step).
 * Before sign-in the database cannot be read, so the logo is the bundled file (public/brand); if that file is missing the
 * name stands alone. Subdomains v2, 22 Dec.
 */
export function CompanyMark({ kind, size = 40, nameClass = '', onDark = false }: { kind: CompanyKind; size?: number; nameClass?: string; onDark?: boolean }) {
  const brand = loginBrand(kind)
  // Kinetic's logo is a wordmark that already spells the name, so the name is not repeated beside it; on a dark screen its light version is used.
  const logo = kind === 'kinetic' && onDark ? '/brand/kinetic-line-light.png' : brand.logo
  const [broken, setBroken] = useState(false)
  return (
    <span className="inline-flex items-center gap-3">
      {!broken && (
        <img src={logo} alt="" style={{ height: size, width: 'auto', maxWidth: size * 3.2 }} className="object-contain" onError={() => setBroken(true)} />
      )}
      {(broken || kind !== 'kinetic') && <span className={`font-semibold leading-tight ${nameClass}`} style={{ fontSize: Math.round(size * 0.46) }}>{brand.name}</span>}
    </span>
  )
}
