import { useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  subtitle?: string
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}

export function Modal({ open, onClose, title, subtitle, children, footer, wide }: Props) {
  // Escape closes the dialog (unless something inside it, such as an open list, already used the key)
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose() }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 max-md:p-0">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        className={`relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-card max-md:h-full max-md:max-h-full max-md:max-w-none max-md:rounded-none max-md:border-0 border border-line bg-surface shadow-card ${
          wide ? 'max-w-3xl lg:max-w-5xl' : 'max-w-lg'
        }`}
      >
        <div className="flex items-start justify-between border-b border-line px-6 py-4 max-md:flex-row-reverse max-md:items-center max-md:justify-end max-md:gap-2 max-md:px-3">
          <div className="min-w-0 break-words">
            <h3 className="text-base font-semibold">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full max-md:h-11 max-md:w-11 text-[var(--icon)] hover:bg-surface-2"
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4 max-md:px-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4 max-md:px-4 max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>
  )
}
