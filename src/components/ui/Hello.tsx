import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flowDrain, flowEnd, flowFill, flowPossible, flowUp } from '../../lib/flow'
import { hostCompanyKind, loginBrand } from '../../lib/loginBrand'
import { ShippingDeskLogo } from '../brand/ShippingDeskLogo'
import { CompanyMark } from '../auth/CompanyMark'

const KEY = 'sd.hello'
const seen = () => { try { return sessionStorage.getItem(KEY) === '1' } catch { return true } }

/**
 * The start of ShippingDesk (siddharth, 30 Dec; kr/132): a drop opens into the liquid, the mark shows on it, then the liquid runs into the sign-in
 * card while the mark goes to its place at the top. Once per browser tab, about two and a half seconds; the first key or click ends it, and the
 * form is there and works from the start. A company's own address shows that company's logo and colours.
 */
export function Hello() {
  const [on, setOn] = useState(() => flowPossible() && !seen())
  const mark = useRef<HTMLDivElement>(null)
  const kind = hostCompanyKind() ? loginBrand().kind : null
  useLayoutEffect(() => {
    if (!on) return
    const html = document.documentElement, cls = ['sd-hello', 'sd-hello-land'], times: ReturnType<typeof setTimeout>[] = []
    let left = false, gone = false
    const finish = () => { if (gone) return; gone = true; html.classList.remove(...cls); setOn(false) }
    const leave = (ms: number) => {
      if (left) return
      left = true
      try { sessionStorage.setItem(KEY, '1') } catch { /* private window: not shown at all */ }
      const card = document.querySelector('.sd-auth-card')?.getBoundingClientRect(), home = document.querySelector('.sd-auth header > *')?.getBoundingClientRect(), own = mark.current?.firstElementChild?.getBoundingClientRect()
      html.classList.remove('sd-hello'); html.classList.add('sd-hello-land')
      if (mark.current && home && own?.width) {
        const s = home.height / own.height
        mark.current.animate([{ transform: 'none' }, { transform: `translate(${home.left - own.left}px, ${home.top - own.top}px) scale(${s})` }], { duration: ms * 0.72, easing: 'cubic-bezier(.6, 0, .1, 1)', fill: 'forwards' })
      }
      void flowDrain(card ? [{ rect: card, ink: kind ?? 'desk' }] : [], ms)
      times.push(setTimeout(finish, ms * 0.74))
    }
    const skip = () => leave(520)
    html.classList.add('sd-hello')
    void flowFill(kind ?? 'desk', { left: window.innerWidth / 2, top: window.innerHeight * 0.46, width: 0, height: 0 }, { ms: 950, r: 0, half: () => mark.current?.classList.add('is-in') })
      .then((whole) => { if (whole) times.push(setTimeout(() => leave(1250), 750)) })
    if (!flowUp()) { finish(); return }
    window.addEventListener('keydown', skip); window.addEventListener('pointerdown', skip)
    return () => {
      times.forEach(clearTimeout); window.removeEventListener('keydown', skip); window.removeEventListener('pointerdown', skip)
      // the page went away half way (signed in from another tab): nothing may stay over the next screen
      if (!gone) { html.classList.remove(...cls); if (!left) flowEnd() }
    }
  }, [on, kind])
  useEffect(() => { if (!on) { try { sessionStorage.setItem(KEY, '1') } catch { /* private window */ } } }, [on])
  if (!on) return null
  return <div ref={mark} className="sd-hello-mark" aria-hidden="true">{kind ? <CompanyMark kind={kind} size={44} nameClass="text-white" onDark /> : <ShippingDeskLogo size={64} className="whitespace-nowrap" />}</div>
}
