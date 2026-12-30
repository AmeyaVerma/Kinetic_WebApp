import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useExit } from './motionKit'
import { isTopDialog, useDialogKeys } from './useDialogKeys'
import { mayClose, useLeaveGuard } from '../../lib/leaveGuard'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  /** Something was typed here: Esc, the cross and a press beside the window ask before it closes. A Cancel button of the form asks with mayClose (lib/leaveGuard). */
  changed?: boolean
  /** It cannot be closed yet: no cross, and Esc or a press beside it does nothing. What is inside says what has to be done first. */
  locked?: boolean
}

export function Modal({ open, onClose: closeNow, title, subtitle, children, footer, wide, changed = false, locked = false }: Props) {
  const onClose = useCallback(() => { if (!locked && mayClose(changed)) closeNow() }, [changed, closeNow, locked])
  useLeaveGuard(open && changed)
  const box = useRef<HTMLDivElement>(null)
  // A1 (26 Dec): the keyboard goes into the window, Tab stays in it, closing gives the focus back to what opened it. Fedrex too since fr/006.
  useDialogKeys(box, open, 'window')
  // Escape closes the dialog (unless something inside it, such as an open list, already used the key, or another window lies on top)
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key !== 'Escape' || e.defaultPrevented || !isTopDialog(box.current)) return; e.preventDefault(); onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [open, onClose])
  // Motion 10 (RKS): on close the window shrinks out and the backdrop fades for 150 ms; what is inside stays mounted until then
  const { show, closing } = useExit(open, 150)
  if (!show) return null
  // 24 Dec: drawn on the page itself, not inside the card that opened it. A glass card made the window see-through and kept it inside the card.
  return createPortal(
    <div className={`fixed inset-0 z-50 flex items-center justify-center p-4 max-md:p-0 ${closing ? 'pointer-events-none' : ''}`} aria-hidden={closing || undefined}>
      <div className={`absolute inset-0 bg-black/40 ${closing ? 'm-x-fade' : 'm-fade'}`} onClick={onClose} />
      <div
        ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} style={{ outline: 'none' }}
        className={`${closing ? 'm-x-shrink ' : ''}relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-card max-md:h-full max-md:max-h-full max-md:max-w-none max-md:rounded-none max-md:border-0 border border-line bg-surface shadow-card ${
          wide ? 'max-w-3xl lg:max-w-5xl' : 'max-w-lg'
        }`}
      >
        <div className="flex items-start justify-between border-b border-line px-6 py-4 max-md:flex-row-reverse max-md:items-center max-md:justify-end max-md:gap-2 max-md:px-3">
          <div>
            <h3 className="text-base font-semibold">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          {!locked && <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full max-md:h-11 max-md:w-11 text-[var(--icon)] hover:bg-surface-2"
          >
            <X size={16} />
          </button>}
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 max-md:px-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line px-6 py-4 max-md:px-4 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
