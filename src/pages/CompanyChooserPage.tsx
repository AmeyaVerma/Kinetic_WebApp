import { useEffect, useRef, useState } from 'react'
import { LogOut } from 'lucide-react'
import { useAuthStore, lastCompanyId } from '../store/useAuthStore'
import { ROLE_LABELS } from '../lib/rbac'
import { companyKindOf } from '../lib/company'
import { trimMargins, useThemedLogo } from '../lib/useCompanyBrand'
import { supabase } from '../lib/supabaseClient'
import { takeSignedIn } from '../lib/authTransition'
import { AuthShell, authButton, authInput, authLabel } from '../components/ui/AuthShell'
import { ThemeMoonButton } from '../components/layout/ThemeToggle'
import { ShippingDeskLogo } from '../components/brand/ShippingDeskLogo'
import { reducedMotion } from '../components/ui/motion'

/**
 * Which company am I working in? (spec A2, K23, brief RKS_LOGIN_CHOOSER_V2)
 *
 * Kinetic and RKS are separate GST-registered businesses that share a login, so the choice is made deliberately. Someone who belongs to
 * one company never sees this. The Fedrex card is a static placeholder (no company behind it yet).
 * After a fresh sign-in the sign-in page fades out over the cards (0.6 s), the cards rise one after another, and picking one fades the
 * other two and scales the chosen card before the app opens. A page reload shows the cards without the sign-in ghost.
 */
/** The company's mark in its 52 px tile; in dark mode it is recoloured so it stays readable. */
function Tile({ mark, letter }: { mark?: string; letter: string }) {
  const src = useThemedLogo(mark ?? null)
  return <>{mark ? (src ? <img src={src} alt="" className="w-10 object-contain" /> : null) : letter}</>
}
/** A light line drawing in the middle of each panel, so the tall card does not look empty. Decorative. */
function ShipArt({ kind }: { kind: 'liner' | 'forwarder' | 'warehouse' }) {
  return (
    <svg viewBox="0 0 240 120" aria-hidden="true" className="mx-auto my-6 w-full max-w-[240px] flex-1 text-[var(--c-acc)] opacity-60">
      {kind === 'warehouse' ? (
        <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
          <path d="M30 100V50l90-30 90 30v50Z" /><path d="M60 100V66h120v34" /><path d="M60 78h120M60 90h120" />
        </g>
      ) : (
        <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round">
          {kind === 'liner' ? (<><rect x="62" y="40" width="26" height="16" /><rect x="90" y="40" width="26" height="16" /><rect x="118" y="40" width="26" height="16" /><rect x="76" y="24" width="26" height="16" /><rect x="104" y="24" width="26" height="16" /><path d="M160 58V30h14v28" /></>)
            : (<><rect x="80" y="38" width="34" height="18" /><rect x="116" y="38" width="34" height="18" /><path d="M150 30l20-10M170 20v36" /></>)}
          <path d="M40 58h170l-18 24H58Z" />
          <path className="sd-wave" d="M20 96c10 0 10-6 20-6s10 6 20 6 10-6 20-6 10 6 20 6 10-6 20-6 10 6 20 6 10-6 20-6 10 6 20 6 10-6 20-6 10 6 20 6" />
        </g>
      )}
    </svg>
  )
}
type Card = { key: string; id?: string; name: string; type: string; mark?: string; letter: string; live: boolean }

export function CompanyChooserPage() {
  const { companies, setActiveCompany, signOut, profile } = useAuthStore()
  const [logos, setLogos] = useState<Map<string, string>>(new Map())
  const [picked, setPicked] = useState<string | null>(null)
  // the sign-in page, drawn once more on top, fading out (only straight after signing in)
  const [ghost, setGhost] = useState(() => takeSignedIn())
  const row = useRef<HTMLDivElement>(null)
  const still = reducedMotion()

  useEffect(() => { if (!ghost) return; const t = setTimeout(() => setGhost(false), 700); return () => clearTimeout(t) }, [ghost])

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

  const cards: Card[] = [...companies]
    .sort((a, b) => (companyKindOf(a.name) === 'kinetic' ? -1 : 1) - (companyKindOf(b.name) === 'kinetic' ? -1 : 1))
    .map((c) => {
      const kind = companyKindOf(c.name)
      return {
        key: c.id, id: c.id, live: true, mark: logos.get(c.id), letter: kind === 'kinetic' ? 'K' : 'R',
        name: kind === 'kinetic' ? 'Kinetic Line' : kind === 'rks' ? 'RKS Global' : c.name,
        type: kind === 'kinetic' ? 'NVOCC' : kind === 'rks' ? 'Freight forwarding' : '',
      }
    })
  cards.push({ key: 'fedrex', name: 'Fedrex', type: 'CFS / warehouse', letter: 'F', live: false })

  const open = (card: Card) => {
    if (!card.live || !card.id || picked) return
    setPicked(card.key)
    // the other cards fade (0.3 s) and this one grows a little, then the app opens
    setTimeout(() => void setActiveCompany(card.id!), still ? 0 : 450)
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

  if (companies.length === 0) {
    return (
      <div className="chooser flex min-h-screen flex-col items-center justify-center px-4">
        <div className="max-w-sm rounded-[12px] border border-[var(--c-line)] bg-[var(--c-card)] p-6 text-center">
          <p className="text-sm font-semibold">You have not been given access to a company yet.</p>
          <p className="mt-1 text-xs text-[var(--c-mut)]">An Admin can grant it from Users and Roles.</p>
          <button type="button" onClick={() => void signOut()} className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--c-mut)] hover:underline"><LogOut size={13} /> Log out</button>
        </div>
      </div>
    )
  }

  return (
    <div className={`chooser relative flex min-h-screen flex-col ${picked ? 'picking' : ''} ${ghost ? 'chooser-in' : ''}`} style={ghost && !still ? { animationDelay: '300ms' } : undefined}>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--c-line)] bg-[var(--c-card)] px-5 text-sm font-semibold md:px-10">
        <ShippingDeskLogo size={32} className="whitespace-nowrap text-[var(--c-ink)]" />
        <div className="flex items-center gap-3">
          <span className="hidden truncate font-medium text-[var(--c-mut)] sm:inline">{profile ? `${profile.name} · ${ROLE_LABELS[profile.role] ?? profile.role}` : ''}</span>
          <ThemeMoonButton />
          <button type="button" onClick={() => void signOut()} aria-label="Log out" title="Log out" className="text-[var(--c-mut)] hover:text-[var(--c-ink)]"><LogOut size={16} /></button>
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center px-4 pb-20 pt-10 md:pt-12">
        <h1 className="text-center text-[30px] font-bold tracking-[-0.01em]">Choose a company</h1>
        <p className="mb-10 mt-2 text-center text-[15px] text-[var(--c-mut)]">Select where you want to work.</p>
        {/* 7 Dec (Phase 3): tall panels that reach down the page on a laptop; they stack on a phone */}
        <div ref={row} onKeyDown={onKeys} className="flex w-full max-w-[1040px] flex-1 flex-col items-stretch justify-center gap-7 md:flex-row">
          {cards.map((c, i) => (
            <button
              key={c.key}
              type="button"
              data-last={c.id === lastCompanyId()}
              aria-disabled={!c.live}
              onClick={() => open(c)}
              className={`chooser-card card-rise flex min-h-[300px] w-full flex-col rounded-[12px] md:min-h-[calc(100vh-330px)] md:w-[300px] border border-[var(--c-line)] bg-[var(--c-card)] p-7 text-left ${c.live ? 'cursor-pointer' : 'cursor-default'} ${picked === c.key ? 'picked' : ''}`}
              style={{ animationDelay: ghost && !still ? `${500 + i * 150}ms` : `${i * 100}ms` }}
            >
              <span className="flex items-center gap-3.5">
                <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[10px] border border-[var(--c-line)] bg-[var(--c-chip)] text-xl font-extrabold text-[var(--c-acc)]">
                  <Tile mark={c.mark} letter={c.letter} />
                </span>
                <span><span className="block text-lg font-bold">{c.name}</span><span className="mt-0.5 block text-[13px] text-[var(--c-mut)]">{c.type}</span></span>
              </span>
              <ShipArt kind={c.key === 'fedrex' ? 'warehouse' : c.letter === 'K' ? 'liner' : 'forwarder'} />
              <span className={`mt-auto block rounded-[8px] py-3 text-center text-sm font-semibold ${c.live ? 'bg-[var(--c-acc)] text-[var(--c-accink)]' : 'border border-[var(--c-line)] bg-[var(--c-chip)] text-[var(--c-mut)]'}`}>
                {c.live ? 'Open' : 'Coming soon'}
              </span>
            </button>
          ))}
        </div>
      </main>
      <p className="absolute bottom-7 w-full text-center text-[12.5px] text-[var(--c-mut)]">You can switch company any time from the top bar.</p>

      {ghost && (
        <div className="login-out fixed inset-0 z-50" aria-hidden="true">
          <AuthShell title="Sign in" subtitle="Use your username or email and password.">
            <label className={authLabel}>Username or email</label><div className={authInput}>&nbsp;</div>
            <label className={authLabel}>Password</label><div className={authInput}>&nbsp;</div>
            <div className={authButton}>Sign in</div>
          </AuthShell>
        </div>
      )}
    </div>
  )
}
