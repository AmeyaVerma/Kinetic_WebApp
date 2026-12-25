import { useEffect, useState } from 'react'
import { useCompanyKind } from '../../lib/company'
import { KineticLogo } from '../brand/KineticLogo'
import { reducedMotion } from './motion'

/** The start screen: shown once per browser session, on the first screen after sign-in, for at most 1.5 s (Launch kit A). Never on later page changes. */
const KEY = 'kinetic.startShown'
export function StartScreen() {
  const kind = useCompanyKind()
  const [show, setShow] = useState(() => { try { return sessionStorage.getItem(KEY) !== '1' } catch { return false } })
  useEffect(() => {
    if (!show) return
    try { sessionStorage.setItem(KEY, '1') } catch { /* private mode: show once per load */ }
    const t = setTimeout(() => setShow(false), 1500)
    return () => clearTimeout(t)
  }, [show])
  if (!show) return null
  // 18 Dec (Sidd): each company shows only its own start screen. Fedrex has none of its own, so it shows neither Kinetic's nor RKS's.
  if (kind === 'fedrex') return null
  // Siddharth 20 Dec (smoother company opening): RKS opens behind its colour screen (CompanyIntro), which lifted straight onto this
  // plain screen for a moment. It now shows only where that screen does not play (reduce motion).
  if (kind === 'rks' && !reducedMotion()) return null
  // Row 001 (Kinetic audit): Kinetic Line shows its own logo here (the loading screen before it already played the reveal), never the RKS name
  if (kind === 'kinetic') return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-bg" role="status" aria-label="Starting">
      <KineticLogo />
    </div>
  )
  return (
    <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-bg" role="status" aria-label="Starting">
      <div className="start-fade text-center">
        <p className="font-display text-3xl font-bold tracking-wide text-heading">RKS</p>
        <p className="mt-0.5 text-[11px] uppercase tracking-[0.3em] text-muted">Global Logistics</p>
        <svg viewBox="0 0 220 28" className="mt-6 h-7 w-56" aria-hidden="true">
          <line x1="8" y1="14" x2="212" y2="14" stroke="#CBD5E1" strokeWidth="2" strokeDasharray="2 7" strokeLinecap="round" />
          <circle cx="8" cy="14" r="4" fill="#10B981" /><circle cx="212" cy="14" r="4" fill="#3B82F6" />
          <rect className="start-box" x="0" y="8" width="16" height="12" rx="2" fill="#10B981" />
        </svg>
      </div>
    </div>
  )
}
