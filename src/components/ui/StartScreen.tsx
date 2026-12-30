import { useEffect, useState } from 'react'
import { useCompanyKind } from '../../lib/company'
import { BootCard } from './BootCard'
import { reducedMotion } from './motion'

/** The start screen under "Reduce motion": the company's card (BootCard) for a moment after sign-in, once per browser session. With motion on, the
 *  company's opening screen (CompanyIntro) plays instead and this stays away. */
const KEY = 'kinetic.startShown'
export function StartScreen() {
  const kind = useCompanyKind()
  const [show, setShow] = useState(() => { try { return reducedMotion() && sessionStorage.getItem(KEY) !== '1' } catch { return false } })
  useEffect(() => {
    if (!show) return
    try { sessionStorage.setItem(KEY, '1') } catch { /* private mode: show once per load */ }
    const t = setTimeout(() => setShow(false), 900)
    return () => clearTimeout(t)
  }, [show])
  return show ? <BootCard kind={kind} text="Opening" /> : null
}
