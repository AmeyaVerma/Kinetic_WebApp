import { useEffect, useRef, type ReactNode } from 'react'
import { isTopDialog, useDialogKeys } from './useDialogKeys'

/** The plain pop-up of the SOA pages: its look is unchanged; it has a name, keeps the keyboard inside, closes on Escape and gives the focus back. */
export function OverlayDialog({ title, onClose, width, scroll = true, children }: { title: string; onClose: () => void; width: string; scroll?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useDialogKeys(box, true)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && isTopDialog(box.current)) { e.preventDefault(); onClose() } }
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className={`fixed inset-0 z-50 flex items-center justify-center ${scroll ? 'overflow-y-auto ' : ''}bg-black/40 p-4`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={title} className={`w-full ${width} rounded-[16px] bg-surface p-6`}><h3 className="mb-3 text-lg font-bold">{title}</h3>{children}</div>
    </div>
  )
}
