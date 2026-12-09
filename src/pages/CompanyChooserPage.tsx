import { useEffect, useRef, useState } from 'react'
import { Lock, LogOut } from 'lucide-react'
import { useAuthStore, lastCompanyId } from '../store/useAuthStore'
import { ROLE_LABELS } from '../lib/rbac'
import { companyKindOf } from '../lib/company'
import { trimMargins } from '../lib/useCompanyBrand'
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
function WarehouseMark() {
  return (
    <svg width="32" height="32" viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <path d="M10 34V18l14-7 14 7v16" stroke="#475569" strokeWidth="2.4" strokeLinejoin="round" />
      <path d="M16 34v-9h16v9M16 29h16" stroke="#475569" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  )
}

/** The company's sharp logo seated inside its crisp white 72×52 plaque (stays high-contrast in both light & dark modes). */
function Tile({ mark, letter, isWarehouse }: { mark?: string; letter: string; isWarehouse?: boolean }) {
  if (isWarehouse) return <WarehouseMark />
  if (mark) return <img src={mark} alt="" className="max-h-full max-w-full object-contain" />
  return <span className="text-lg font-extrabold tracking-tight text-[#0F3D3A]">{letter}</span>
}
const ORDER = { kinetic: 0, rks: 1, fedrex: 2 }
type Card = { key: string; id?: string; name: string; type: string; mark?: string; letter: string; live: boolean; locked?: boolean }

export function CompanyChooserPage() {
  const { companies, setActiveCompany, signOut, profile } = useAuthStore()
  const [logos, setLogos] = useState<Map<string, string>>(new Map())
  // Fedrex card counts (open job orders, in CFS, approvals waiting); only a Fedrex member gets numbers back
  const [fx, setFx] = useState<{ open_jo: number; in_cfs: number; approvals: number } | null>(null)
  useEffect(() => { void supabase.rpc('cfs_chooser_counts').then(({ data, error }) => { if (!error && data) setFx((Array.isArray(data) ? data[0] : data) as { open_jo: number; in_cfs: number; approvals: number }) }) }, [companies.length])
  const [picked, setPicked] = useState<string | null>(null)
  // R1c: every company is listed; the ones this person has no membership in are shown locked. Falls back to the member-only list.
  const [all, setAll] = useState<{ id: string; name: string; has_access: boolean }[] | null>(null)
  useEffect(() => { void supabase.rpc('chooser_companies').then(({ data, error }) => { if (!error && Array.isArray(data)) setAll(data as { id: string; name: string; has_access: boolean }[]) }) }, [companies.length])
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

  const lastId = lastCompanyId()
  const hasLast = !!lastId && companies.some((c) => c.id === lastId)

  const listed = all && all.length ? all.map((t) => ({ id: t.id, name: t.name, locked: !t.has_access && !companies.some((c) => c.id === t.id) })) : companies.map((c) => ({ id: c.id, name: c.name, locked: false }))
  const cards: Card[] = listed
    .sort((a, b) => ORDER[companyKindOf(a.name)] - ORDER[companyKindOf(b.name)])
    .map((c) => {
      const kind = companyKindOf(c.name)
      return {
        key: c.id, id: c.id, live: !c.locked, locked: c.locked, mark: logos.get(c.id), letter: kind === 'kinetic' ? 'K' : kind === 'fedrex' ? 'F' : 'R',
        name: kind === 'kinetic' ? 'Kinetic Line' : kind === 'rks' ? 'RKS Global' : kind === 'fedrex' ? 'Fedrex' : c.name,
        type: kind === 'kinetic' ? 'NVOCC · Container Liner' : kind === 'rks' ? 'Freight Forwarding · Mumbai' : kind === 'fedrex' ? 'CFS / Warehouse' : '',
      }
    })
  if (!cards.some((c) => c.letter === 'F')) cards.push({ key: 'fedrex', name: 'Fedrex', type: 'CFS / Warehouse', letter: 'F', live: false })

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

  if (companies.length === 0 && !(all && all.length)) {
    return (
      <div className="chooser flex min-h-screen flex-col items-center justify-center px-4">
        <div className="max-w-sm rounded-[16px] border border-[var(--c-line)] bg-[var(--c-card)] p-6 text-center">
          <p className="text-sm font-semibold">You have not been given access to a company yet.</p>
          <p className="mt-1 text-xs text-[var(--c-mut)]">An Admin can grant it from Users and Roles.</p>
          <button type="button" onClick={() => void signOut()} className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--c-mut)] hover:underline"><LogOut size={13} /> Log out</button>
        </div>
      </div>
    )
  }

  return (
    <div className={`chooser relative flex min-h-screen flex-col ${picked ? 'picking' : ''} ${ghost ? 'chooser-in' : ''}`} style={ghost && !still ? { animationDelay: '300ms' } : undefined}>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--c-line)] bg-[var(--c-card)]/90 px-5 text-sm font-semibold backdrop-blur-md md:px-10">
        <ShippingDeskLogo size={32} className="whitespace-nowrap text-[var(--c-ink)]" />
        <div className="flex items-center gap-3">
          <span className="hidden truncate font-medium text-[var(--c-mut)] sm:inline">{profile ? `${profile.name} · ${ROLE_LABELS[profile.role] ?? profile.role}` : ''}</span>
          <ThemeMoonButton />
          <button type="button" onClick={() => void signOut()} aria-label="Log out" title="Log out" className="text-[var(--c-mut)] hover:text-[var(--c-ink)]"><LogOut size={16} /></button>
        </div>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center px-4 pb-20 pt-8 md:pt-10">
        <h1 className="text-center text-[32px] font-extrabold tracking-[-0.025em]">Choose a company</h1>
        <p className="mb-10 mt-2 text-center text-[15px] text-[var(--c-mut)]">Select where you want to work.</p>
        <div ref={row} onKeyDown={onKeys} className="flex w-full max-w-[1040px] flex-col items-stretch justify-center gap-7 md:flex-row">
          {cards.map((c, i) => {
            const isLast = !c.locked && !!c.id && c.id === lastId
            const isHero = c.live && (isLast || (!hasLast && c.letter === 'R'))
            return (
              <button
                key={c.key}
                type="button"
                data-last={isLast}
                aria-disabled={!c.live}
                onClick={() => open(c)}
                className={`chooser-card card-rise relative flex min-h-[340px] w-full flex-col overflow-hidden rounded-[24px] p-7 text-left md:h-[390px] md:w-[320px] ${
                  isHero ? 'chooser-card-hero' : 'chooser-card-pearl'
                } ${c.live ? 'cursor-pointer' : 'cursor-default'} ${c.locked ? 'opacity-60 grayscale' : ''} ${picked === c.key ? 'picked' : ''}`}
                style={{ animationDelay: ghost && !still ? `${500 + i * 150}ms` : `${i * 100}ms` }}
              >
                <div className="chooser-rings" aria-hidden="true" />
                <div className="relative z-10 flex items-center justify-between gap-2">
                  <span className="flex h-[52px] w-[72px] shrink-0 items-center justify-center rounded-[12px] border border-[#E2E8F0] bg-white p-2 shadow-sm">
                    <Tile mark={c.letter === 'F' && c.live ? '/brand/fedrex.png' : c.mark} letter={c.letter} isWarehouse={c.key === 'fedrex'} />
                  </span>
                  {c.locked && <Lock size={18} className="text-[var(--c-mut)]" aria-label="Locked" />}
                  {isLast && (
                    <span className="rounded-full border border-[#5EEAD4]/30 bg-[#2DD4BF]/15 px-2.5 py-1 text-[11px] font-bold text-[#5EEAD4]">
                      Last used
                    </span>
                  )}
                </div>

                <div className="relative z-10 mt-6">
                  <span className={`block text-[22px] font-extrabold tracking-[-0.02em] ${isHero ? 'text-white' : 'text-[var(--c-ink)]'}`}>
                    {c.name}
                  </span>
                  <span className={`mt-1.5 block text-[13.5px] ${isHero ? 'text-[#CCFBF1]/85' : 'text-[var(--c-mut)]'}`}>
                    {c.type}
                  </span>
                  {c.letter === 'F' && c.live && fx && (
                    <span className={`mt-3 block text-[12.5px] ${isHero ? 'text-[#CCFBF1]/85' : 'text-[var(--c-mut)]'}`}>{fx.open_jo} open job orders · {fx.in_cfs} in CFS · {fx.approvals} approvals waiting</span>
                  )}
                </div>

                <span
                  className={`relative z-10 mt-auto block w-full rounded-[12px] py-3 text-center text-[13.5px] ${
                    isHero
                      ? 'bg-[#2DD4BF] font-bold text-[#042F2E]'
                      : c.live
                        ? 'bg-[#0F172A] font-bold text-white dark:bg-[#1E293B]'
                        : 'bg-[#EEF2F6] font-semibold text-[#64748B] dark:bg-[#162235] dark:text-[#94A3B8]'
                  }`}
                >
                  {isHero ? `Open ${c.name} →` : c.locked ? 'No access. Ask Admin' : c.live ? `Open ${c.name}` : 'Coming soon'}
                </span>
              </button>
            )
          })}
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
