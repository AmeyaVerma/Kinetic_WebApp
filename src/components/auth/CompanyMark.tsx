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
        // RKS's logo has dark lettering, so on a dark screen it sits on a white tile (like Fedrex's)
        <span className={kind === 'rks' && onDark ? 'rounded-[8px] bg-white px-2 py-1' : ''}>
          <img src={logo} alt="" style={{ height: kind === 'rks' && onDark ? size - 10 : size, width: 'auto', maxWidth: size * 3.2 }} className="object-contain" onError={() => setBroken(true)} />
        </span>
      )}
      {(broken || kind !== 'kinetic') && <span className={`font-semibold leading-tight ${nameClass}`} style={{ fontSize: Math.round(size * 0.46) }}>{brand.name}</span>}
    </span>
  )
}
