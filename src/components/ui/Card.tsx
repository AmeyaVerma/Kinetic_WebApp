import type { HTMLAttributes, ReactNode } from 'react'
import { newKeys } from '../../lib/tabArrows'

/** A surface with a 1 px border and the 6 px card radius. `hover` lifts it with an accent border (clickable cards). */
export function Card({
  className = '',
  children,
  hover = false,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { /** lifts 2 px with an accent border on hover (clickable cards) */ hover?: boolean }) {
  return (
    <div
      className={`rounded-card border border-border bg-surface shadow-card ${hover ? 'lift cursor-pointer' : ''} ${className}`}
      {...rest}
    >
      {children}
    </div>
  )
}

/** Section title (14 / 600) with an optional tag and an action on the right. */
export function CardHeader({
  title,
  action,
  tag,
}: {
  title: ReactNode
  action?: ReactNode
  tag?: ReactNode
}) {
  // A14: a card's title is the level under the page's title, so a screen reader can walk the page by its headings. Looks the same. Fedrex as it was.
  const Title = newKeys() ? 'h2' : 'h3'
  return (
    <div className="flex items-center justify-between gap-3 px-5 pb-3 pt-4">
      <div className="flex min-w-0 items-center gap-2">
        <Title className="font-sans text-fs-section font-semibold text-text">{title}</Title>
        {tag}
      </div>
      {action}
    </div>
  )
}
