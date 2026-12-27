import type { ReactNode, SelectHTMLAttributes } from 'react'
import { Search } from 'lucide-react'
import { Skel } from './ui'

/**
 * RKS MNR layout pieces (Ameya 19 Dec: "make the mnr section more organised ... spacious and professional"). Styling only: one toolbar shape,
 * one filter bar, one chip, one table frame and one footer for the Tracking list and both reports, all on the design tokens (light and dark).
 * Use inside <Bk> so the bk-input / bk-table colours apply.
 */

/** A quick-filter chip with its count. `tint` gives an off chip a soft colour of its own (the pendency and repair stages). */
export function MnrChip({ on, onClick, label, count, tint, toneText }: { on: boolean; onClick: () => void; label: ReactNode; count?: number; tint?: string; toneText?: string }) {
  const off = tint ? `${tint} ${toneText ?? ''} hover:brightness-[0.97] dark:hover:brightness-110` : 'border-border bg-surface text-text-2 hover:border-accent/50 hover:text-text'
  const onCls = tint ? `${tint} ${toneText ?? ''} font-semibold ring-2 ring-accent/45 ring-offset-1 ring-offset-surface` : 'border-accent bg-accent-tint font-semibold text-accent'
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className={`inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-full border px-3 text-[12.5px] transition-colors ${on ? onCls : off}`}>
      <span>{label}</span>
      {count !== undefined && (
        <span className={`min-w-[1.25rem] rounded-full px-1.5 text-center text-[11px] font-semibold tabular-nums leading-[18px] ${on && !tint ? 'bg-accent text-accent-ink dark:!text-accent-ink' : count ? 'bg-black/[0.06] dark:bg-white/10' : 'bg-black/[0.04] opacity-60 dark:bg-white/5'}`}>{count}</span>
      )}
    </button>
  )
}

/** A select with its name inside the box on the left ("Line  All ▾"), so a row of filters reads as one tidy bar. */
export function MnrSelect({ label, strong, className = '', children, ...rest }: { label: string; strong?: boolean } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <label className={`flex h-9 min-w-0 items-center overflow-hidden rounded-md border border-border bg-surface pl-3 max-md:h-11 text-[13px] transition-colors focus-within:border-accent focus-within:ring-1 focus-within:ring-accent hover:border-accent/50 ${className}`}>
      <span className="shrink-0 text-[12px] text-text-muted">{label}</span>
      <select aria-label={label} className={`mnr-sel h-full min-w-0 max-w-[16rem] flex-1 cursor-pointer truncate bg-transparent pl-2 pr-7 text-[13px] text-text outline-none max-md:max-w-none ${strong ? 'font-semibold' : ''}`} {...rest}>{children}</select>
    </label>
  )
}

export function MnrSearch({ value, onChange, placeholder, className = '' }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <label className={`relative flex h-9 items-center max-md:h-11 ${className}`}>
      <Search size={15} className="pointer-events-none absolute left-3 text-text-muted" aria-hidden="true" />
      <input aria-label="Search" type="search" className="bk-input !h-9 !pl-9 max-md:!h-11" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

/** The filters row: drop-downs on the left, search (and Clear) on the right. Sits inside a card, under its chips. */
export function MnrFilterBar({ children, search, clear }: { children?: ReactNode; search?: ReactNode; clear?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {children}
      <div className="ml-auto flex items-center gap-3">
        {clear && <button type="button" className="text-[12.5px] font-medium text-accent hover:underline" onClick={clear}>Clear filters</button>}
        {search}
      </div>
    </div>
  )
}

/** A white card whose table runs edge to edge: a padded top (chips, filters), the table, and a quiet footer. */
export function MnrPanel({ top, children, footer, testId }: { top?: ReactNode; children: ReactNode; footer?: ReactNode; testId?: string }) {
  return (
    <section className="overflow-hidden rounded-card border border-border bg-surface shadow-card" data-testid={testId}>
      {top && <div className="space-y-4 px-5 py-4">{top}</div>}
      <div className={top ? 'border-t border-border' : ''}>{children}</div>
      {footer && <div className="border-t border-border bg-surface-head/50 px-5 py-3">{footer}</div>}
    </section>
  )
}

/** A table that scrolls sideways on a small screen, with roomier rows than the booking pages. */
export function MnrTable({ minWidth, children }: { minWidth: string; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="mnr-table" style={{ minWidth }}>{children}</table>
    </div>
  )
}

/** The bar above a report: the report pick (and its view) on the left, the date and Excel on the right. */
export function MnrToolbar({ left, right }: { left: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">{left}</div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  )
}

/** A secondary toolbar button (Daily list, Excel). */
export function MnrButton({ children, ...rest }: { children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-surface px-3.5 text-[13px] font-medium text-text transition-colors hover:border-accent/50 hover:bg-surface-head disabled:cursor-not-allowed disabled:opacity-50" {...rest}>{children}</button>
  )
}

/** Nothing to show: a calm centred line, not a bare sentence under the filters. */
export function MnrEmpty({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-1 px-5 py-12 text-center">
      <p className="text-[13.5px] font-semibold text-text">{title}</p>
      {hint && <p className="max-w-sm text-[12px] text-text-muted">{hint}</p>}
    </div>
  )
}

/** Grey bars the height of the rows while the data loads, so the page does not jump. */
export function MnrLoading({ rows = 6 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-3 px-5 py-5">
      {Array.from({ length: rows }, (_, i) => <Skel key={i} h={18} w={`${92 - (i % 3) * 9}%`} />)}
    </div>
  )
}

/** One line of coloured dots and what they mean. */
export function MnrLegend({ items }: { items: [string, string][] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1">
      {items.map(([dot, label]) => <span key={label} className="inline-flex items-center gap-1.5"><span className={`inline-block h-2 w-2 rounded-full ${dot}`} />{label}</span>)}
    </span>
  )
}
