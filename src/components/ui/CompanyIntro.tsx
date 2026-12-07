import { useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'

/**
 * Company launch intro: plays once per sign-in and on switching company.
 * - Kinetic Line: 2.0 s Laser Convergence & Shockwave (twin teal & coral beams collide into shockwaves + chevrons).
 * - RKS Global Logistics: 1.2 s zoom + underline sweep.
 * CSS only (see .intro-* in index.css). A click or Esc skips it. With "reduce motion" it never shows.
 */
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

export function CompanyIntro() {
  const session = useAuthStore((s) => s.session)
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const brand = useCompanyBrand()
  const isKinetic = brand.kind === 'kinetic'
  const [show, setShow] = useState(false)
  const [go, setGo] = useState(false)
  const done = useRef<string | null>(null)

  // one key per sign-in and company: a reload of the same sign-in and company does not replay it
  const key = session && companyId ? `${session.user.id}|${session.user.last_sign_in_at ?? ''}|${companyId}` : null
  useEffect(() => {
    if (!key || done.current === key) return
    let seen: string | null = null
    try { seen = sessionStorage.getItem('kinetic.introFor') } catch { /* private window */ }
    done.current = key
    if (seen === key || reduced()) return
    try { sessionStorage.setItem('kinetic.introFor', key) } catch { /* private window */ }
    setGo(false); setShow(true)
  }, [key])

  // Kinetic's vector mark needs no logo fetch; RKS waits up to 700 ms for its logo URL before starting
  useEffect(() => {
    if (!show) return
    const waitLogo = !isKinetic && brand.loading
    const t0 = setTimeout(() => setGo(true), waitLogo ? 700 : 0)
    return () => clearTimeout(t0)
  }, [show, isKinetic, brand.loading])
  useEffect(() => { if (show && (isKinetic || !brand.loading)) setGo(true) }, [show, isKinetic, brand.loading])
  useEffect(() => {
    if (!go) return
    const t = setTimeout(() => setShow(false), isKinetic ? 2000 : 1200)
    return () => clearTimeout(t)
  }, [go, isKinetic])
  useEffect(() => {
    if (!show) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShow(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [show])

  if (!show) return null
  return (
    <div
      className={`intro-screen ${isKinetic ? 'intro-kl' : ''} ${go ? 'intro-go' : ''}`}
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
      ) : (
        <div className="intro-stack">
          <div className="intro-logo">
            {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <span>{brand.initials}</span>}
          </div>
          <div className={`intro-line ${brand.kind === 'rks' ? 'intro-line-rks' : 'intro-line-kl'}`} />
          <p className="intro-name">{brand.name}</p>
        </div>
      )}
    </div>
  )
}
