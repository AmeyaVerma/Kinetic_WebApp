import { useEffect, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import { useExit } from '../ui/motionKit'
import { ConnectionBanner } from '../ui/TopProgress'
import { staySignedIn, useIdleWarning } from '../../lib/useIdleSignOut'
import { reducedMotion } from '../ui/motion'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { forgetPage, keptPage } from '../../lib/signedOut'

/**
 * More RKS motion (Siddharth, 20 Dec): 64 Back to top, 65 sticky table header shadow, 72 sign-out warning, 73 connection banner.
 * New buttons and banners show for RKS only (html[data-tenant='rks']), with or without "Reduce motion"; their animation is
 * in src/styles/motion-more-a.css, under the same tenant rule, and index.css cuts it under "Reduce motion".
 */
const isRks = () => typeof document !== 'undefined' && ['rks', 'fedrex', 'kinetic'].includes(document.documentElement.getAttribute('data-tenant') ?? '')

/** The top banners (connection, sign-out warning), stacked and centred under the top edge. */
export function TopBanners() {
  return (
    <div className="pointer-events-none fixed inset-x-0 top-2 z-[115] flex flex-col items-center gap-2 px-2 print:hidden">
      <ConnectionBanner />
      <IdleWarningBanner />
      <KeptPageBanner />
    </div>
  )
}

/** After a sign-in that had ended by itself: the start is Home as always, and one line offers the page the person was on (lib/signedOut). */
function KeptPageBanner() {
  const navigate = useNavigate(), at = useLocation()
  const user = useAuthStore((s) => s.session?.user.id), company = useAuthStore((s) => s.activeCompanyId)
  const [page, setPage] = useState<string | null>(null)
  useEffect(() => { setPage(keptPage(user, company)) }, [user, company])
  const done = () => { forgetPage(); setPage(null) }
  if (!page || at.pathname + at.search === page) return null
  return (
    <div role="status" data-testid="kept-page" className="m-topbanner-in pointer-events-auto flex max-w-full flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-2.5 text-fs-body text-text shadow-card">
      <span>You were signed out while a page was open. What was typed there and not saved is gone.</span>
      <button type="button" onClick={() => { done(); navigate(page) }} className="rounded-btn bg-accent px-3 py-1 text-fs-table font-semibold text-accent-ink hover:bg-accent-hover">Open that page</button>
      <button type="button" onClick={done} className="rounded-btn px-2 py-1 text-fs-table font-semibold text-text hover:bg-surface-2">Close</button>
    </div>
  )
}

/** 72: "You'll be signed out in 30 minutes…", again at 15 minutes. Idle (customers, agents): Stay signed in, or any click, key, touch or scroll, hides it.
    Staff and Admins get it before their 15 or 30 days end (SQL 2680); nothing extends those, so its button only closes it. */
function IdleWarningBanner() {
  const warning = useIdleWarning()
  const [last, setLast] = useState(warning)
  useEffect(() => { if (warning) setLast(warning) }, [warning])
  const bar = useExit(warning !== null, 200)
  if (!isRks() || !bar.show) return null
  const { mins, days } = warning ?? last ?? { mins: 30, days: null }
  return (
    <div role="alert" data-testid="idle-warning"
      className={`${bar.closing ? 'm-x-topbanner pointer-events-none' : 'm-topbanner-in pointer-events-auto'} flex max-w-full flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-2.5 text-fs-body text-text shadow-[var(--sh)]`}>
      <span>{days ? `You'll be signed out in ${mins} minutes because your ${days} days are up. Save your work, then sign in again.` : `You'll be signed out in ${mins} minutes because nothing has happened on this screen.`}</span>
      <button type="button" onClick={staySignedIn} className="rounded-btn bg-accent px-3 py-1 text-fs-table font-semibold text-accent-ink hover:bg-accent-hover">{days ? 'OK' : 'Stay signed in'}</button>
    </div>
  )
}

/** 64: a round Back to top button at the bottom left once the page is scrolled more than 800 px (bottom right holds the toasts and Report a problem). */
export function BackToTop() {
  const [far, setFar] = useState(false)
  useEffect(() => {
    let raf = 0
    const on = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; setFar(window.scrollY > 800) }) }
    on()
    window.addEventListener('scroll', on, { passive: true })
    return () => { window.removeEventListener('scroll', on); if (raf) cancelAnimationFrame(raf) }
  }, [])
  const bar = useExit(far, 180)
  if (!isRks() || !bar.show) return null
  return (
    <button type="button" aria-label="Back to top" title="Back to top" data-testid="back-to-top"
      onClick={() => window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' })}
      className={`${bar.closing ? 'm-x-totop pointer-events-none' : 'm-totop-in'} fixed bottom-4 left-4 z-[40] flex h-10 w-10 items-center justify-center rounded-full border border-border bg-surface text-text-2 shadow-card hover:text-text max-md:bottom-24 print:hidden`}>
      <ArrowUp size={18} />
    </button>
  )
}

/**
 * 65: a table whose header row sticks inside its own scrolling box gets a soft shadow under the header once that box is scrolled.
 * One capture-phase scroll listener for the page; the shadow is a pseudo-element whose opacity changes (motion-more-a.css).
 */
export function useStickyHeadShadow() {
  useEffect(() => {
    const pending = new Set<Element>()
    let raf = 0
    const flush = () => {
      raf = 0
      if (!isRks()) { pending.clear(); return }
      for (const box of pending) {
        const scrolled = (box as HTMLElement).scrollTop > 0
        for (const head of box.querySelectorAll('thead')) {
          if (!head.dataset.mSh) {
            const th = head.querySelector('th')
            const thSticky = !!th && getComputedStyle(th).position === 'sticky'
            const headSticky = getComputedStyle(head).position === 'sticky'
            head.dataset.mSh = thSticky ? 'th' : headSticky ? 'head' : 'none'
          }
          if (head.dataset.mSh === 'none') continue
          head.classList.toggle('m-sh-on', scrolled)
        }
      }
      pending.clear()
    }
    const onScroll = (e: Event) => {
      const t = e.target
      if (!(t instanceof Element) || !t.querySelector('thead')) return
      pending.add(t)
      if (!raf) raf = requestAnimationFrame(flush)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => { document.removeEventListener('scroll', onScroll, { capture: true }); if (raf) cancelAnimationFrame(raf) }
  }, [])
}
