import { useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'

/**
 * Company launch intro: plays on sign-in and every time a company is selected or switched.
 * - Kinetic Line: 2.0 s Laser Convergence & Shockwave (twin teal & coral beams collide into shockwaves + chevrons).
 * - RKS Global Logistics: 2.1 s Dual Ember Ribbon Trace & Pillar Flash (crossing RKS blue & red ribbons + flash).
 * CSS only (see .intro-* in index.css). A click or Esc skips it. With "reduce motion" it never shows.
 */
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

export function CompanyIntro() {
  const session = useAuthStore((s) => s.session)
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const brand = useCompanyBrand()
  const isKinetic = brand.kind === 'kinetic'
  const isRks = brand.kind === 'rks'
  const vectorIntro = isKinetic || isRks
  const [show, setShow] = useState(false)
  const [go, setGo] = useState(false)
  const done = useRef<string | null>(null)

  // Plays once per sign-in/company reload, and always plays when switching companies (kinetic.introForce).
  const key = session && companyId ? `${session.user.id}|${session.user.last_sign_in_at ?? ''}|${companyId}` : null
  useEffect(() => {
    if (!key || !companyId || done.current === key) return
    let seen: string | null = null
    let forced = false
    try {
      seen = sessionStorage.getItem('kinetic.introFor')
      if (sessionStorage.getItem('kinetic.introForce') === companyId) {
        forced = true
        sessionStorage.removeItem('kinetic.introForce')
      }
    } catch { /* private window */ }
    done.current = key
    if ((!forced && seen === key) || reduced()) return
    try { sessionStorage.setItem('kinetic.introFor', key) } catch { /* private window */ }
    setGo(false); setShow(true)
  }, [key, companyId])

  // Vector intros start immediately; generic logo intros wait at most 700 ms for their logo URL.
  useEffect(() => {
    if (!show) return
    const waitLogo = !vectorIntro && brand.loading
    const t0 = setTimeout(() => setGo(true), waitLogo ? 700 : 0)
    return () => clearTimeout(t0)
  }, [show, vectorIntro, brand.loading])
  useEffect(() => { if (show && (vectorIntro || !brand.loading)) setGo(true) }, [show, vectorIntro, brand.loading])
  useEffect(() => {
    if (!go) return
    const duration = isRks ? 2100 : isKinetic ? 2000 : 1200
    const t = setTimeout(() => setShow(false), duration)
    return () => clearTimeout(t)
  }, [go, isKinetic, isRks])
  useEffect(() => {
    if (!show) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShow(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [show])

  if (!show) return null
  const modeClass = isKinetic ? 'intro-kl' : isRks ? 'intro-rks' : ''
  return (
    <div
      className={`intro-screen ${modeClass} ${go ? 'intro-go' : ''}`}
      onClick={() => setShow(false)}
      role="presentation"
      aria-hidden="true"
    >
      {isKinetic ? (
        <div className="intro-kl-stage">
          <div className="intro-kl-aura" />
          <div className="intro-kl-beam intro-kl-beam-l" />
          <div className="intro-kl-beam intro-kl-beam-r" />
          <div className="intro-kl-ring intro-kl-ring-1" />
          <div className="intro-kl-ring intro-kl-ring-2" />
          <div className="intro-kl-core">
            <svg className="intro-kl-mark" width="92" height="64" viewBox="0 0 88 64" fill="none">
              <path d="M40 8 L14 32 L40 56" stroke="#2DD4BF" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M68 8 L42 32 L68 56" stroke="#F97316" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <p className="intro-kl-name">KINETIC <span>LINE</span></p>
          </div>
        </div>
      ) : isRks ? (
        <div className="intro-rks-stage">
          <svg className="intro-rks-svg" viewBox="0 0 420 240" fill="none">
            <path className="intro-rks-path intro-rks-path-o" d="M 10 30 Q 140 20 210 120 T 410 210" stroke="#0A3FB4" strokeWidth="3.2" strokeLinecap="round" />
            <path className="intro-rks-path intro-rks-path-t" d="M 410 30 Q 280 20 210 120 T 10 210" stroke="#EC3501" strokeWidth="2.8" strokeLinecap="round" />
          </svg>
          <div className="intro-rks-pillar" />
          <div className="intro-rks-core">
            {/* Final decisions (Shell): the original RKS logo on a white tile; the lettering shows only until the logo is known */}
            {brand.logoUrl ? <div className="intro-rks-logo"><img src={brand.logoUrl} alt="RKS Global Logistics" /></div> : <p className="intro-rks-name">RKS <span>GLOBAL</span></p>}
            <div className="intro-rks-line" />
          </div>
        </div>
      ) : (
        <div className="intro-stack">
          <div className="intro-logo">
            {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <span>{brand.initials}</span>}
          </div>
          <div className="intro-line intro-line-kl" />
          <p className="intro-name">{brand.name}</p>
        </div>
      )}
    </div>
  )
}
