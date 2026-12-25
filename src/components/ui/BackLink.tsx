import type { MouseEvent } from 'react'
import { Link, useNavigate, type LinkProps } from 'react-router-dom'
import { stepsBackTo } from '../../lib/backState'

/**
 * Siddharth (21 Dec, continuity): a "Back to the list" link (a breadcrumb or an arrow) behaves like the browser's Back when the person
 * came from that list, so the list opens exactly as it was left (its view, filters, page and scroll). When they came from somewhere
 * else (Home, a search, another page) it opens the list fresh, as before. Ctrl or Cmd click still opens a new tab.
 */
export function BackLink({ to, onClick, ...rest }: Omit<LinkProps, 'to'> & { to: string }) {
  const navigate = useNavigate()
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const n = stepsBackTo(to.split(/[?#]/)[0])
    if (n) { e.preventDefault(); navigate(-n) }
  }
  return <Link to={to} onClick={go} {...rest} />
}
