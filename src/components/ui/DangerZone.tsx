import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

/**
 * A marked area for steps that cannot be undone (Bin removal, year close). It sits apart from the everyday buttons,
 * and its button works only after the person types the exact word shown, so a stray click never removes anything.
 */
export function DangerZone({ title, note, confirmText, actionLabel, disabled, why, onConfirm, children, testId }: {
  title: string
  note: ReactNode
  /** The exact text the person has to type, e.g. the record number or "2025-26". Empty disables the button. */
  confirmText: string
  actionLabel: string
  disabled?: boolean
  why?: string
  onConfirm: () => Promise<unknown> | void
  children?: ReactNode
  testId?: string
}) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setTyped('') }, [confirmText])
  const match = !!confirmText && typed.trim() === confirmText
  const off = disabled || !match || busy
  return (
    <section className="rounded-card border border-er/50 bg-ers/30 p-4" data-testid={testId} aria-label={title}>
      <div className="flex items-center gap-2">
        <AlertTriangle size={15} className="text-er" aria-hidden />
        <h3 className="text-sm font-semibold text-text">{title}</h3>
        <span className="rounded-badge bg-ers px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-er">Cannot be undone</span>
      </div>
      <div className="mt-1 text-xs text-muted">{note}</div>
      {children && <div className="mt-3 flex flex-wrap items-end gap-3">{children}</div>}
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="text-[11px] font-semibold text-muted">
          {confirmText ? <>Type <span className="font-mono text-text">{confirmText}</span> to confirm</> : 'Choose above first'}
          <input value={typed} onChange={(e) => setTyped(e.target.value)} disabled={!confirmText || disabled} autoComplete="off" spellCheck={false}
            className="mt-0.5 block min-w-[min(12rem,100%)] rounded-input border border-border bg-surface px-2 py-1.5 font-mono text-xs text-text disabled:opacity-50" />
        </label>
        <button type="button" disabled={off} title={disabled ? why : !match ? 'Type the text shown to confirm' : undefined}
          onClick={async () => { setBusy(true); try { await onConfirm(); setTyped('') } finally { setBusy(false) } }}
          className="press rounded-btn bg-er px-3 py-1.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">
          {busy ? 'Working...' : actionLabel}
        </button>
      </div>
    </section>
  )
}
