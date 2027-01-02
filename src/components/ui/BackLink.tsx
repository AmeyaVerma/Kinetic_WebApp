import { Children, type MouseEvent, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate, type LinkProps } from 'react-router-dom'
import { cameFrom, stepBefore } from '../../lib/backState'

/** Opens in a new tab, or is not a plain press: left to the browser. */
const notPlain = (e: MouseEvent) => e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey

/** The link's own words, with the page's name in place of the list's: the icon, an arrow and "Back to" stay. */
function named(children: ReactNode, name: string): ReactNode {
  let done = false
  const out = Children.toArray(children).map((c) => {
    if (typeof c !== 'string' || !c.trim()) return c
    if (done) return ''
    done = true
    return (c.match(/^\s*(← |Back to )?/)?.[0] ?? '') + name
  })
  return out
}

/**
 * Siddharth (21 Dec, continuity; January change 13): a "Back" link (a breadcrumb or an arrow) behaves like the browser's Back, for every
 * page: it returns to the page the person came from, as it was left (its view, filters, page and scroll), and says its name. `to` and the
 * link's own words stand when the page was opened by its address or in a new tab. Ctrl or Cmd click still opens a new tab.
 */
export function BackLink({ to, onClick, children, ...rest }: Omit<LinkProps, 'to'> & { to: string }) {
  const navigate = useNavigate(), from = cameFrom()
  const same = !from || (from.path === to.split(/[?#]/)[0] && !from.glance)
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (notPlain(e) || !from) return
    e.preventDefault(); navigate(-from.steps)
  }
  return <Link to={same ? to : from.path} replace={!from} onClick={go} {...rest}>{same ? children : named(children, from.glance ? 'Booking summary' : from.name || 'Back')}</Link>
}

/**
 * The Back button of a page that opens its own lists (Profit, Rates, Money, Customers, Agents): one step back, be it the same page
 * before the list was opened, or another page. `to` and `name` stand when there is no step before.
 */
export function BackStep({ to, name, testId, plain }: { to: string; name: string; testId?: string; plain?: boolean }) {
  const navigate = useNavigate(), from = stepBefore()
  return <Link to={from?.path ?? to} className="ops-btn no-underline" data-testid={testId} onClick={(e) => { if (notPlain(e) || !from) return; e.preventDefault(); navigate(-from.steps) }}>
    <ArrowLeft size={15} aria-hidden="true" /> {plain ? 'Back' : `Back to ${from?.name || name}`}
  </Link>
}
