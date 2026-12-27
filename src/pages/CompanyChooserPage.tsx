import { SeasonSky } from '../components/ui/Season'
import { useEffect, useRef, useState } from 'react'
import { Lock, LogOut } from 'lucide-react'
import { useAuthStore, lastCompanyId } from '../store/useAuthStore'
import { companyKindOf } from '../lib/company'
import { trimMargins, rksLogoSrc } from '../lib/useCompanyBrand'
import { supabase } from '../lib/supabaseClient'
import { clearSignedIn, justSignedIn } from '../lib/authTransition'
import { glowClock } from '../lib/glowClock'
import { SignInHold } from '../components/ui/SignInHold'
import { ThemeMoonButton } from '../components/layout/ThemeToggle'
import { ShippingDeskLogo } from '../components/brand/ShippingDeskLogo'
import { reducedMotion } from '../components/ui/motion'
import { applySavedTheme } from '../lib/themePref'
import { endHandoff, type HandoffKind } from '../lib/companyHandoff'
import { useUiStore } from '../store/useUiStore'

/**
 * Which company am I working in? (spec A2, K23, brief RKS_LOGIN_CHOOSER_V2)
 *
 * Kinetic and RKS are separate GST-registered businesses that share a login, so the choice is made deliberately. Someone who belongs to
 * one company never sees this. The Fedrex card is a static placeholder (no company behind it yet).
 * After a fresh sign-in the sign-in page fades out over the cards (0.6 s), the cards rise one after another, and picking one fades the
 * other two and scales the chosen card before the app opens.
 * Siddharth 39: all three cards wear the same look; only the "Last used" tag tells the last company apart. A page reload shows the cards without the sign-in ghost.
 */
const ORDER = { kinetic: 0, rks: 1, fedrex: 2 }
type Card = { key: string; id?: string; name: string; short: string; type: string; kind: string; mark?: string; letter: string; live: boolean; locked?: boolean }

export function CompanyChooserPage() {
  const { companies, setActiveCompany, signOut, profile } = useAuthStore()
  const [logos, setLogos] = useState<Map<string, string>>(new Map())
  const [picked, setPicked] = useState<string | null>(null)
  // R1c: every company is listed; the ones this person has no membership in are shown locked. Falls back to the member-only list.
  const [all, setAll] = useState<{ id: string; name: string; has_access: boolean }[] | null>(null)
  useEffect(() => { void supabase.rpc('chooser_companies').then(({ data, error }) => { if (!error && Array.isArray(data)) setAll(data as { id: string; name: string; has_access: boolean }[]) }) }, [companies.length])
  // the sign-in page, drawn once more on top, fading out (only straight after signing in)
  // 22 Dec: read without using it up, then cleared once mounted; using it up inside the first render lost it when the chooser
  // was drawn twice on the way in, so the sign-in card vanished in one frame instead of fading
  const [ghost, setGhost] = useState(() => justSignedIn())
  useEffect(() => { clearSignedIn() }, [])
  const row = useRef<HTMLDivElement>(null)
  const still = reducedMotion()
  // 45: the saved theme is applied here already, so what the chooser shows is what the app opens in
  const userId = profile?.id
  useEffect(() => {
    if (!userId) return
    applySavedTheme(userId, (m) => { if (m !== useUiStore.getState().themeMode) useUiStore.getState().setThemeMode(m, false) })
  }, [userId])

  // Siddharth 20 Dec "i cant see it": the sign-in copy now sits outside the page (the page fade had hidden it), stays for the whole move,
  // and the cards drop their entry animation once it has played, so hover lift and the pick zoom work again.
  const [intro] = useState(() => ghost && !still)
  const [settled, setSettled] = useState(false)
  const [clock] = useState(glowClock)
  useEffect(() => { if (!ghost) return; const t = setTimeout(() => setGhost(false), 750); return () => clearTimeout(t) }, [ghost])
  useEffect(() => { const t = setTimeout(() => setSettled(true), intro ? 1300 : 900); return () => clearTimeout(t) }, [intro])

  // the square mark of each company the person belongs to, signed for a short time
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await supabase.rpc('company_logos')
      const rows = (data as { tenant_id: string; mark_path: string | null; logo_path: string | null }[] | null) ?? []
      const out = new Map<string, string>()
      for (const r of rows) {
        const path = r.mark_path || r.logo_path
        if (!path) continue
        const { data: s } = await supabase.storage.from('company-assets').createSignedUrl(path, 3600)
        if (s?.signedUrl) out.set(r.tenant_id, await trimMargins(s.signedUrl))
      }
      if (live) setLogos(out)
    })()
    return () => { live = false }
  }, [companies.length])

  // SQL 2296: live figures for each company this person belongs to, since 1 April (Siddharth 20 Dec: "real time data only 2 or 3,
  // teus, bookings and port lanes used, make something like that for cfs too")
  const [stats, setStats] = useState<Map<string, { a: number; b: number; c: number }>>(new Map())
  useEffect(() => {
    let live = true
    void supabase.rpc('chooser_stats').then(({ data, error }) => {
      if (!live || error || !Array.isArray(data)) return
      setStats(new Map((data as { tenant_id: string; a: number; b: number; c: number }[]).map((r) => [r.tenant_id, { a: r.a, b: r.b, c: r.c }])))
    })
    return () => { live = false }
  }, [companies.length])

  const lastId = lastCompanyId()

  const listed = all && all.length ? all.map((t) => ({ id: t.id, name: t.name, locked: !t.has_access && !companies.some((c) => c.id === t.id) })) : companies.map((c) => ({ id: c.id, name: c.name, locked: false }))
  const cards: Card[] = listed
    // Final decisions (Company picker): all three companies show to everyone; one without access says "No access"
    .sort((a, b) => ORDER[companyKindOf(a.name)] - ORDER[companyKindOf(b.name)])
    .map((c) => {
      const kind = companyKindOf(c.name)
      return {
        // Final decisions: only the logos are fixed: the bundled screen logo where there is one (Kinetic, Fedrex), RKS's own stored logo or its kept copy
        // Siddharth 20 Dec: logos straight on the glass, no white box (light-lettered Kinetic, see-through Fedrex, RKS drawn as RksGlassLogo)
        key: c.id, id: c.id, live: !c.locked, locked: c.locked, mark: kind === 'kinetic' ? '/brand/kinetic-line-light.webp' : kind === 'fedrex' ? '/brand/fedrex-clear.webp' : logos.get(c.id) ?? rksLogoSrc(), letter: kind === 'kinetic' ? 'K' : kind === 'fedrex' ? 'F' : 'R',
        // Siddharth 20 Dec: the cards show the registered names; the button keeps the short name
        name: kind === 'kinetic' ? 'Kinetic International Logistics Private Limited' : kind === 'rks' ? 'RKS Global Logistics Private Limited' : kind === 'fedrex' ? 'Fedrex Terminals' : c.name,
        kind,
        short: kind === 'kinetic' ? 'Kinetic Line' : kind === 'rks' ? 'RKS Global' : kind === 'fedrex' ? 'Fedrex Terminals' : c.name,
        type: kind === 'kinetic' ? 'NVOCC and freight forwarding' : kind === 'rks' ? 'Freight forwarding' : kind === 'fedrex' ? 'CFS and warehouse' : '',

      }
    })

  // Siddharth 20 Dec ("let the transition animation be better"): RKS and Fedrex grow the picked card into the company's colour screen,
  // which stays up across the reload and lifts off the app (lib/companyHandoff.ts, styles/company-handoff.css). Kinetic is unchanged.
  const flood = useRef<HTMLDivElement>(null)
  const [handing, setHanding] = useState<{ kind: HandoffKind; clip: string } | null>(null)
  useEffect(() => {
    if (!handing || !flood.current || typeof flood.current.animate !== 'function') return
    const a = flood.current.animate(
      [
        // Siddharth, 22 Dec (quick and minimal): the colour screen simply fades in over the whole page; the card no longer grows into it
        { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 0 },
        { clipPath: 'inset(0px 0px 0px 0px round 0px)', opacity: 1 },
      ],
      { duration: 500, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' } // 22 Dec: "make smooth transitions": a slow, even fade // UI v2 (22 Dec): a softer ease-out, so the card opens out smoothly,
    )
    return () => a.cancel()
  }, [handing])
  // back to this page from the browser's memory (Back after the company opened): show the cards again, not the colour screen
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) { setHanding(null); setPicked(null) } }
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
  }, [])

  const open = (card: Card, el: HTMLElement) => {
    if (!card.live || !card.id || picked) return
    setPicked(card.key)
    const kind = card.kind === 'rks' || card.kind === 'fedrex' || card.kind === 'kinetic' ? card.kind : null
    if (!kind || still) {
      // the other cards fade (0.3 s) and this one grows a little, then the app opens
      setTimeout(() => void setActiveCompany(card.id!), still ? 0 : 350)
      return
    }
    const r = el.getBoundingClientRect()
    const clip = `inset(${Math.max(0, r.top)}px ${Math.max(0, window.innerWidth - r.right)}px ${Math.max(0, window.innerHeight - r.bottom)}px ${Math.max(0, r.left)}px round 16px)`
    setHanding({ kind, clip })
    setTimeout(() => {
      const before = useAuthStore.getState().authError
      void setActiveCompany(card.id!).then(() => {
        // the company could not be opened (a new error shows): give the cards back
        const after = useAuthStore.getState().authError
        if (after && after !== before) { endHandoff(); setHanding(null); setPicked(null) }
      })
    }, 520)
  }

  // Left and Right move between the cards (Enter opens the focused one: they are real buttons)
  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    const btns = Array.from(row.current?.querySelectorAll<HTMLButtonElement>('button.chooser-card') ?? [])
    const i = btns.indexOf(document.activeElement as HTMLButtonElement)
    if (i < 0) return
    e.preventDefault()
    btns[Math.min(btns.length - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus()
  }
  // keyboard starts on the company used last (else the first one that opens)
  useEffect(() => {
    const b = row.current?.querySelector<HTMLButtonElement>('button[data-last="true"]') ?? row.current?.querySelector<HTMLButtonElement>('button[aria-disabled="false"]')
    b?.focus({ preventScroll: true })
  }, [cards.length])

  if (companies.length === 0 && !(all && all.length)) {
    return (
      <div className="chooser sd-pick flex min-h-screen flex-col items-center justify-center px-4">
        <div className="chooser-card-pearl max-w-sm rounded-[16px] p-6 text-center">
          <p className="text-sm font-semibold">You have not been given access to a company yet.</p>
          <p className="sd-pick-type mt-1 text-xs">An Admin can grant it from Users and Roles.</p>
          <button type="button" onClick={() => void signOut()} className="sd-pick-type mt-4 inline-flex items-center gap-1.5 text-xs font-medium hover:underline"><LogOut size={13} /> Log out</button>
        </div>
      </div>
    )
  }

  return (
    <>
    <div className={`chooser sd-pick relative flex min-h-screen flex-col ${picked ? 'picking' : ''} ${handing ? 'handing' : ''} ${intro && !settled ? 'sd-intro' : ''}`} style={clock}>
      <SeasonSky lightsAt={0} />
      {/* Glass look (Siddharth, 20 Dec; styles/auth-glass.css): one gradient across the page, the cards are frosted glass on it. */}
      <div className="sd-pick-hero">
        <header className="sd-pick-bar mx-auto flex h-16 w-full max-w-[1480px] shrink-0 items-center justify-between gap-3 px-5 text-sm font-semibold md:px-10">
          <ShippingDeskLogo size={30} tone="dark" className="whitespace-nowrap text-white" />
          <div className="flex items-center gap-2">
            <span className="hidden truncate px-1 font-medium text-white/80 sm:inline">{profile ? profile.name : '' /* final decisions: the name only, no role */}</span>
            <ThemeMoonButton />
            <button type="button" onClick={() => void signOut()} aria-label="Log out" title="Log out" className="flex h-9 w-9 items-center justify-center"><LogOut size={16} /></button>
          </div>
        </header>
        <div className="px-4 pb-8 pt-6 text-center md:pb-10 md:pt-12">
          <h1 className="text-[28px] font-bold tracking-[-0.025em] text-white md:text-[34px]">Choose a company</h1>
          <p className="sd-pick-sub mt-2 text-[15px]">Select where you want to work.</p>
        </div>
      </div>

      <main className="relative flex flex-1 flex-col items-center px-4 pb-24">
        <div ref={row} onKeyDown={onKeys} className="flex w-full max-w-[1040px] flex-col items-stretch justify-center gap-4 md:flex-row md:gap-7">
          {cards.map((c, i) => {
            const isLast = !c.locked && !!c.id && c.id === lastId
            return (
              <button
                key={c.key}
                type="button"
                data-last={isLast}
                aria-disabled={!c.live}
                onClick={(e) => open(c, e.currentTarget)}
                className={`chooser-card chooser-card-pearl ${settled ? '' : 'card-rise'} relative flex min-h-[188px] w-full flex-col overflow-hidden rounded-[16px] p-5 text-left md:h-[clamp(340px,calc(100vh-330px),540px)] md:w-[320px] md:p-7 ${c.live ? 'cursor-pointer' : 'cursor-default'} ${c.locked ? 'opacity-60 grayscale' : ''} ${picked === c.key ? 'picked' : ''}`}
                style={settled ? undefined : { animationDelay: intro ? `${100 + i * 120}ms` : `${i * 120}ms` }}
              >
                <div className="chooser-rings" aria-hidden="true" />
                {/* Siddharth 20 Dec 3:43 PM: "remove the logos from the cards"; the row keeps the lock and the Last used chip */}
                <div className="relative z-10 flex min-h-[28px] items-start justify-end gap-2">
                  {c.locked && <Lock size={18} className="sd-pick-type mt-1" aria-label="Locked" />}
                  {isLast && (
                    <span className="sd-pick-last mt-1 rounded-full px-2.5 py-1 text-[12px] font-semibold">
                      Last used
                    </span>
                  )}
                </div>

                <div className="relative z-10 mb-5 mt-1 md:mb-0 md:mt-2">
                  <span className="sd-pick-name block text-[20px] font-bold leading-[1.2] tracking-[-0.02em]">
                    {c.name}
                  </span>
                  {c.type && <span className="sd-pick-type mt-1.5 block text-[13px]">{c.type}</span>}
                </div>
                {!c.locked && c.id && (() => {
                  const st = stats.get(c.id)
                  const labels = c.kind === 'fedrex' ? ['Job orders', 'In CFS now', 'Containers handled'] : ['Bookings', 'TEUs', 'Port lanes']
                  const vals = st ? [st.a, st.b, st.c] : [null, null, null]
                  return (
                    <div className="relative z-10 mb-5 md:mb-0 md:mt-7">
                      <div className="grid grid-cols-3 gap-2">
                        {labels.map((l, k) => (
                          <div key={l} className="sd-pick-stat rounded-[10px] px-2.5 py-2.5">
                            <div className="text-[22px] font-bold leading-none tabular-nums">{vals[k] === null ? '–' : vals[k]!.toLocaleString('en-IN')}</div>
                            <div className="sd-pick-type mt-1.5 text-[12px] leading-tight">{l}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })()}

                <span
                  className={`relative z-10 mt-auto block w-full rounded-[8px] py-3 text-center text-[14px] font-semibold ${
                    c.live ? 'sd-pick-open' : 'sd-pick-closed'
                  }`}
                >
                  {c.locked ? 'No access' : c.live ? `Open ${c.short}` : 'Coming soon'}
                </span>
              </button>
            )
          })}
        </div>
        <p className="sd-pick-foot mt-8 text-center text-[13px]">You can switch company any time from the top bar.</p>
      </main>

    </div>
    {handing && <div ref={flood} className={`sd-veil sd-veil-${handing.kind} sd-veil-flood`} style={{ clipPath: handing.clip, opacity: 0 }} aria-hidden="true" />}
    {ghost && (
      <div className={`sd-intro-ghost fixed inset-0 z-50 ${intro ? '' : 'login-out'}`} aria-hidden="true">
        <SignInHold />
      </div>
    )}
    </>
  )
}
