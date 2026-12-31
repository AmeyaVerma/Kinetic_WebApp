import { useEffect, useRef, useState } from 'react'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { KineticLogo } from '../brand/KineticLogo'
import { CompanyVeil } from './CompanyVeil'
import { flowDrain, flowUp, heroPool } from '../../lib/flow'
import { endHandoff, handoffKind, veilElapsed, type HandoffKind } from '../../lib/companyHandoff'

/**
 * Company launch intro: plays on sign-in and every time a company is selected or switched, only for the company opened.
 * - Kinetic Line: 2.0 s Laser Convergence & Shockwave (twin teal & coral beams collide into shockwaves, then the real logo: its three arrows slide in, then the wordmark).
 * - RKS Global Logistics and Fedrex Terminals (Siddharth, 20 Dec: "let the transition animation be better ... its weird now"): the
 *   company veil (CompanyVeil, styles/company-handoff.css). After a pick it is already on screen from the picker and the loading
 *   screen, so it carries on from where it is; it holds until the logo has been seen (about 1.3 s from its start), then the pane lifts
 *   and the gradient clears to the app, which has been drawing underneath.
 * A click or Esc skips it. With "reduce motion" it never shows.
 */
// RKS and Fedrex also follow the app's own "Reduce motion" setting (html.reduce-motion); Kinetic keeps the system setting only, as before.
const reduced = (appSetting: boolean) => {
  try { return (appSetting && document.documentElement.classList.contains('reduce-motion')) || window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}
/** How long the veil stays before it lifts (from its first frame), and how long the lift takes (keep with .sd-veil-leave). */
/* Siddharth, 22 Dec ("make smooth transitions, its okay if its 2-4 seconds long"): the veil stays at least VEIL_HOLD_MS so the logo is
   seen, then waits until the app has drawn Home with its numbers (no loading placeholders left, checked twice in a row) but never more
   than VEIL_MAX_MS, and then fades out over VEIL_LEAVE_MS (keep with .sd-veil-leave in styles/quick-motion.css). */
const VEIL_HOLD_MS = 1200
const VEIL_MAX_MS = 3800
/** On slow internet the app itself comes late: its page still gets this long to fill before the veil lifts (kr/142). */
const PAGE_MS = 1800
const VEIL_LEAVE_MS = 700
const FLOW_LEAVE_MS = 1200
/** The app under the veil has drawn: its page is there and nothing in it is still a loading placeholder. */
const appDrawn = () => {
  const main = document.querySelector('main')
  // Home's figures at the top show a dash until they are read; an empty page has nothing to show yet (kr/142)
  const waits = window.location.pathname === '/home' && [...document.querySelectorAll('.we-hero *')].some((e) => !e.childElementCount && /^[—–]$/.test(e.textContent?.trim() ?? ''))
  return !!main && !waits && (main.textContent ?? '').trim().length > 20 && !main.querySelector('.shimmer, [aria-busy="true"]') && !document.querySelector('.page-loader, [data-testid="route-loading"]')
}

export function CompanyIntro() {
  const session = useAuthStore((s) => s.session)
  const companyId = useAuthStore((s) => s.activeCompanyId)
  const brand = useCompanyBrand()
  const isKinetic = brand.kind === 'kinetic'
  const veilKind: HandoffKind | null = brand.kind === 'rks' || brand.kind === 'fedrex' || brand.kind === 'kinetic' ? brand.kind : null
  const vectorIntro = isKinetic || !!veilKind
  // Fedrex check (20 Dec): when RKS or Fedrex is being opened, the veil is drawn on the very first render. Waiting for the effect below
  // left one frame between the loading veil and this one where the shell showed before Layout had set the Fedrex colours.
  const [show, setShow] = useState(() => !!veilKind && handoffKind() === veilKind && !reduced(true))
  const [go, setGo] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const done = useRef<string | null>(null)

  // Plays once per sign-in/company reload, and always plays when switching companies (kinetic.introForce).
  const key = session && companyId ? `${session.user.id}|${session.user.last_sign_in_at ?? ''}|${companyId}` : null
  useEffect(() => {
    if (!key || !companyId || done.current === companyId) return // once per opening: a renewed sign-in must not bring it back over the page
    let seen: string | null = null
    let forced = false
    try {
      seen = sessionStorage.getItem('kinetic.introFor')
      if (sessionStorage.getItem('kinetic.introForce') === companyId) {
        forced = true
        sessionStorage.removeItem('kinetic.introForce')
      }
    } catch { /* private window */ }
    done.current = companyId
    // picked just now. Each company's address keeps its own notes, so the hand-off counts too (kr/142: without it the logo came and went at once)
    if (veilKind && handoffKind() === veilKind) forced = true
    if ((!forced && seen === key) || reduced(!!veilKind)) { endHandoff(); setShow(false); return }
    try { sessionStorage.setItem('kinetic.introFor', key) } catch { /* private window */ }
    setGo(false); setLeaving(false); setShow(true)
  }, [key, companyId, veilKind])

  // Vector intros start immediately; generic logo intros wait at most 700 ms for their logo URL.
  useEffect(() => {
    if (!show) return
    const waitLogo = !vectorIntro && brand.loading
    const t0 = setTimeout(() => setGo(true), waitLogo ? 700 : 0)
    return () => clearTimeout(t0)
  }, [show, vectorIntro, brand.loading])
  useEffect(() => { if (show && (vectorIntro || !brand.loading)) setGo(true) }, [show, vectorIntro, brand.loading])
  // Kinetic and the generic intro end on their own clock
  useEffect(() => {
    if (!go || veilKind) return
    const t = setTimeout(() => setShow(false), isKinetic ? 2000 : 1200)
    return () => clearTimeout(t)
  }, [go, isKinetic, veilKind])
  // RKS and Fedrex: hold the veil until the logo has been seen, then lift it
  useEffect(() => {
    if (!go || !veilKind || leaving) return
    let stable = 0
    const until = Math.max(VEIL_MAX_MS, veilElapsed() + PAGE_MS)
    let poll: ReturnType<typeof setInterval> | undefined
    const start = setTimeout(() => {
      poll = setInterval(() => {
        stable = appDrawn() ? stable + 1 : 0
        if (stable >= 2 || veilElapsed() >= until) { clearInterval(poll); setLeaving(true) }
      }, 100)
    }, Math.max(0, VEIL_HOLD_MS - veilElapsed()))
    return () => { clearTimeout(start); if (poll) clearInterval(poll) }
  }, [go, veilKind, leaving])
  useEffect(() => {
    if (!leaving) return
    // the liquid runs into the banner at the top of the page (lib/flow.ts); without it the veil fades as before
    const flow = flowUp()
    if (flow) void flowDrain(heroPool(), FLOW_LEAVE_MS)
    const t = setTimeout(() => { setShow(false); endHandoff() }, flow ? FLOW_LEAVE_MS : VEIL_LEAVE_MS)
    return () => clearTimeout(t)
  }, [leaving])
  const skip = () => { if (veilKind) setLeaving(true); else setShow(false) }
  useEffect(() => {
    if (!show) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (veilKind) setLeaving(true); else setShow(false) } }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [show, veilKind])

  if (!show) return null
  if (veilKind) return <CompanyVeil kind={veilKind} leaving={leaving} onClick={skip} />
  return (
    <div
      className={`intro-screen ${isKinetic ? 'intro-kl' : ''} ${go ? 'intro-go' : ''}`}
      onClick={skip}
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
            {/* Row 002 (Kinetic audit): the real logo (three arrows and the wordmark), wordmark in white on the dark intro */}
            <KineticLogo play={go} tone="light" width={420} className="intro-kl-mark" />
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
