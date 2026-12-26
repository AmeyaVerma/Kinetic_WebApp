import type { ReactNode } from 'react'

/** Small shared pieces of the Kinetic portals (tokens only, light and dark, phone first). */
export function Kpi({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'warn' | 'bad' }) {
  const colour = tone === 'bad' ? 'text-chip-hold-fg' : tone === 'warn' ? 'text-chip-customs-fg' : 'text-text'
  return (
    <div className="rounded-card border border-border bg-surface px-4 py-3">
      <p className="text-fs-caption text-text-muted">{label}</p>
      <p className={`mt-1 font-mono text-2xl font-semibold ${colour}`}>{value}</p>
      {note && <p className="mt-1 text-fs-caption text-text-muted">{note}</p>}
    </div>
  )
}

export function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="text-fs-caption font-medium text-text-2">{label}{required && ' *'}</span>
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-fs-caption text-text-muted">{hint}</span>}
    </label>
  )
}

export const INPUT = 'w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none'
export const TH = 'px-3 py-2.5 text-left text-fs-caption font-medium uppercase tracking-wide text-text-muted'
export const TD = 'px-3 py-2.5 text-fs-body text-text'

export function Note({ children }: { children: ReactNode }) {
  return <p className="rounded-card bg-surface-head px-3 py-2.5 text-fs-caption text-text-2">{children}</p>
}

export function Msg({ text, ok }: { text: string; ok?: boolean }) {
  if (!text) return null
  return <p role="status" className={`text-fs-caption ${ok ? 'text-chip-delivered-fg' : 'text-chip-hold-fg'}`}>{text}</p>
}

/** A card title without the card header's own padding, for cards that set their own. */
export function Title({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div>
      <h3 className="font-sans text-fs-section font-semibold text-text">{children}</h3>
      {note && <p className="text-fs-caption text-text-muted">{note}</p>}
    </div>
  )
}
