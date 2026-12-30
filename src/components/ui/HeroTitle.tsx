import { useEffect, useRef, type ReactNode } from 'react'
import { useInTab } from './inTab'
import { InHero, useHeroSlot } from './heroSlot'
import { setPageActions, takePageActions } from '../../lib/pageActions'

/** A page that writes its own title (the masters, rate cards, mail): the title, its way back and its buttons stand in the banner, as on every
 *  other page, with Excel and PDF beside them. Inside a tab of a merged page, or where a page is shown embedded (`off`), nothing moves. */
export function HeroTitle({ children, off }: { children: ReactNode; off?: boolean }) {
  const inTab = useInTab(), slot = useHeroSlot(), actions = useRef<HTMLDivElement>(null), still = !!off || inTab || !slot
  useEffect(() => {
    const el = actions.current
    if (still || !el) return
    setPageActions(el)
    return () => takePageActions(el)
  }, [still])
  if (still) return <>{children}</>
  return <InHero><div className="page-header page-header-own flex flex-wrap items-end justify-between gap-3"><div className="m-rise min-w-0 flex-1">{children}</div><div ref={actions} className="flex flex-wrap items-center gap-2 empty:hidden" /></div></InHero>
}
