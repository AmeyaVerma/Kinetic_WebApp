import { useRef, useState, type ButtonHTMLAttributes, type MouseEvent } from 'react'
import { previewGuardOn } from '../../lib/previewGuard'

type Variant = 'primary' | 'secondary' | 'ghost'

const styles: Record<Variant, string> = {
  primary:
    'bg-primary text-primary-ink hover:bg-primary-hover shadow-sm',
  secondary:
    'bg-surface text-body border border-line hover:bg-surface-2',
  ghost: 'bg-transparent text-body hover:bg-surface-2',
}

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: 'sm' | 'md'
  /** Why the button is disabled; shown as a tooltip while it is. */
  why?: string
}

/**
 * A button that cannot be double-clicked (Launch kit A). When its click handler returns a promise (an async save), the button shows a spinner and
 * disables itself until the work is done, then shows a tick for 2 s. A handler that returns nothing still ignores a second click within 700 ms.
 */
export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  onClick,
  disabled,
  why,
  title,
  ...rest
}: Props) {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const lastClick = useRef(0)
  const pad = size === 'sm' ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'
  const handle = (e: MouseEvent<HTMLButtonElement>) => {
    const now = Date.now()
    if (state === 'busy' || now - lastClick.current < 700) { e.preventDefault(); return }
    lastClick.current = now
    const r = onClick?.(e) as unknown
    if (r && typeof (r as Promise<unknown>).then === 'function') {
      setState('busy')
      void (r as Promise<unknown>).then(() => {
        if (previewGuardOn()) { setState('idle'); return } // nothing is saved in a preview, so no tick either (kr/072)
        // Fedrex: a save that stopped at a wrong date (lib/badDate puts the keyboard in that box) saved nothing, so no tick
        if (document.documentElement.getAttribute('data-tenant') === 'fedrex' && document.activeElement?.hasAttribute('data-bad-date')) { setState('idle'); return }
        setState('done'); setTimeout(() => setState('idle'), 2000) }, () => setState('idle'))
    }
  }
  return (
    <button
      className={`inline-flex items-center gap-2 press rounded-btn font-medium transition-[background-color,color,transform] ${pad} ${styles[variant]} ${className} ${state === 'busy' ? 'cursor-wait' : ''}`}
      {...rest}
      title={disabled ? (why ?? title ?? 'Not available yet: a required field is empty or a step is not finished.') : title}
      disabled={disabled || state === 'busy'}
      aria-busy={state === 'busy'}
      onClick={handle}
    >
      {state === 'busy' && <span className="btn-spinner" aria-hidden="true" />}
      {children}
      {state === 'done' && <span aria-hidden="true" className="text-[1.05em] leading-none">✓</span>}
    </button>
  )
}
