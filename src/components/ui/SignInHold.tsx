import { useLayoutEffect, useRef } from 'react'
import { Check } from 'lucide-react'
import { flowFill, flowKeep, flowUp } from '../../lib/flow'
import { hostCompanyKind, loginBrand } from '../../lib/loginBrand'
import { AuthShell, authButton, authInput, authLabel } from './AuthShell'

let cardHeight = 0
/** The sign-in form is about to go: its still copy takes the same height (a company's address has more lines in it), so the card does not move (kr/142). */
export function keepCardHeight() { cardHeight = document.querySelector('.sd-auth-card')?.getBoundingClientRect().height ?? 0 }

/** The sign-in screen as it looks the moment a sign-in succeeds (fields kept, button reads "Signed in" with a tick).
 *  30 Dec (kr/132): the card's liquid spills over the page from here, and the next screen takes it over (lib/flow.ts); `ghost` is the still copy.
 *  Shown while the profile and companies load, and drawn once more over the company chooser where it flies away (Siddharth, 20 Dec). */
export function SignInHold({ ghost = false }: { ghost?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const card = box.current?.querySelector<HTMLElement>('.sd-auth-card')
    if (card && cardHeight) card.style.minHeight = `${cardHeight}px`
    if (ghost) return
    if (!flowUp()) void flowFill(hostCompanyKind() ? loginBrand().kind : 'desk', card?.getBoundingClientRect() ?? null, { ms: 900 })
    return flowKeep()
  }, [ghost])
  return (
    <div ref={box} className="sd-hold contents">
    <AuthShell title="Sign in" subtitle="Use your username or email and password.">
      <label className={authLabel}>Username or email</label><div className={authInput}>&nbsp;</div>
      <label className={authLabel}>Password</label><div className={authInput}>••••••••</div>
      <div className={`${authButton} inline-flex items-center justify-center gap-1.5`}><Check size={16} strokeWidth={2.6} aria-hidden="true" />Signed in</div>
      {/* the same height as the real form's "Forgot password?" line, so the card does not jump when this copy replaces it (22 Dec) */}
      <div className="mt-4 flex justify-end text-xs" aria-hidden="true"><span className="invisible font-semibold">Forgot password?</span></div>
    </AuthShell>
    </div>
  )
}
