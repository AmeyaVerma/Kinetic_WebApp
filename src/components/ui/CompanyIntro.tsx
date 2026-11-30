import { useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'

/**
 * The logo intro (Polish round 1): about 1.2 s, once per sign-in and on switching company. A dark screen, the logo zooms in with a slight
 * overshoot, a thin line sweeps under it (orange for RKS, green for Kinetic), the name fades in, then it all fades into Home.
 * CSS only (see .intro-* in index.css). A click or Esc skips it. With "reduce motion" it never shows.
 */
const reduced = () => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }

export function CompanyIntro() {
  const session = useAuthStore((s) => s.session)
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const brand = useCompanyBrand()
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

  // start when the logo has loaded (at most 700 ms), then run 1.2 s
  useEffect(() => {
    if (!show) return
    const t0 = setTimeout(() => setGo(true), brand.loading ? 700 : 0)
    return () => clearTimeout(t0)
  }, [show, brand.loading])
  useEffect(() => { if (show && !brand.loading) setGo(true) }, [show, brand.loading])
  useEffect(() => {
    if (!go) return
    const t = setTimeout(() => setShow(false), 1200)
    return () => clearTimeout(t)
  }, [go])
  useEffect(() => {
    if (!show) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setShow(false) }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [show])

  if (!show) return null
  return (
    <div className={`intro-screen ${go ? 'intro-go' : ''}`} onClick={() => setShow(false)} role="presentation" aria-hidden="true">
      <div className="intro-stack">
        <div className="intro-logo">
          {brand.logoUrl ? <img src={brand.logoUrl} alt="" /> : <span>{brand.initials}</span>}
        </div>
        <div className={`intro-line ${brand.kind === 'rks' ? 'intro-line-rks' : 'intro-line-kl'}`} />
        <p className="intro-name">{brand.name}</p>
      </div>
    </div>
  )
}
