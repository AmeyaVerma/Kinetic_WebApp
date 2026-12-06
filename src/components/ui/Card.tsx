import type { HTMLAttributes, ReactNode } from 'react'

export function Card({
  className = '',
  children,
  hover = false,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { /** lifts 2 px with an accent border on hover (clickable cards) */ hover?: boolean }) {
  return (
    <div
      className={`rounded-card border border-line bg-surface shadow-card ${hover ? 'lift cursor-pointer' : ''} ${className}`}
      {...rest}
    >
      {children}
    </div>
  )
}

export function CardHeader({
  title,
  action,
}: {
  title: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-center justify-between px-5 pt-5 pb-3">
      <h3 className="text-[15px] font-semibold">{title}</h3>
      {action}
    </div>
  )
}
