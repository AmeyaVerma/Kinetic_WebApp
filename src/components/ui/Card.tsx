import type { HTMLAttributes, ReactNode } from 'react'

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
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-3 pt-4">
      {/* the title takes the row; the action moves under it only when both cannot fit (a phone), never off the card */}
      <div className="flex min-w-0 flex-[1_1_10rem] items-center gap-2">
        <h3 className="font-sans text-fs-section font-semibold text-text">{title}</h3>
        {tag}
      </div>
      {action}
    </div>
  )
}
