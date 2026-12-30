import { useCallback, useEffect, useRef, useState } from 'react'
import { letGo, useLeaveGuard, type At } from '../../lib/leaveGuard'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

const param = (a: At, k: string) => new URLSearchParams(a.search).get(k) ?? ''
/** On the same page the invoice also goes with any link or Back, with another tab, and with a new invoice in its place ("Make local invoice" at the top of the booking). */
export const invoiceGoes = (a: At, b: At, how: 'link' | 'back' | 'app'): boolean => how !== 'app' || param(a, 'tab') !== param(b, 'tab') || (!!param(b, 'new') && param(a, 'new') !== param(b, 'new'))

/**
 * Leaving an invoice with typing that is not saved asks first (28 Dec): the back link, any link or tab of the app, the browser's Back, and closing or reloading
 * the tab (there the browser asks in its own words). Nothing is saved by itself: a save takes a number and rewrites the lines, so the person decides.
 * The listening is done by the one guard of the app (lib/leaveGuard); only the window that asks, and the tabs of the page, are the invoice's own.
 */
export function useLeaveAsk(dirty: () => boolean): { ask: (go: () => void) => void; asking: (() => void) | null; stay: () => void; leave: () => void; box: React.RefObject<HTMLDivElement | null> } {
  const now = useRef(dirty); now.current = dirty
  const gone = useRef(0) // the person chose to leave: until then nothing asks again
  const box = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState<(() => void) | null>(null)
  const hold = useCallback((go: () => void) => setAsking(() => go), [])
  const ask = useCallback((go: () => void) => { if (Date.now() < gone.current || !now.current()) go(); else hold(go) }, [hold])
  useLeaveGuard(() => now.current(), undefined, invoiceGoes, hold)
  useEffect(() => { // a tab that is no link
    const click = (e: MouseEvent) => {
      if (Date.now() < gone.current || e.defaultPrevented || e.button !== 0) return
      const el = (e.target as Element | null)?.closest?.('a[href], [role="tab"]') as HTMLElement | null
      if (!el || el instanceof HTMLAnchorElement || !now.current() || box.current?.contains(el) || el.getAttribute('aria-selected') === 'true') return
      e.preventDefault(); e.stopPropagation()
      hold(() => { if (el.isConnected) el.click() })
    }
    document.addEventListener('click', click, true)
    return () => document.removeEventListener('click', click, true)
  }, [hold])
  const stay = useCallback(() => setAsking(null), [])
  // a step back through the history comes a moment later. A link that did not leave is asked about again.
  const leave = useCallback(() => { const go = asking; setAsking(null); gone.current = Date.now() + 1500; letGo(1500); go?.() }, [asking])
  return { ask, asking, stay, leave, box }
}

/** `save`: saves the draft and says whether it worked; not given while the invoice cannot be saved yet. */
export function LeaveAskBox({ open, onStay, onLeave, save, isNew }: { open: boolean; onStay: () => void; onLeave: () => void; save?: () => Promise<boolean>; isNew: boolean }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal open={open} onClose={onStay} title="Leave without saving?" subtitle={isNew ? 'This invoice is not saved yet' : 'Your changes are not saved yet'}
      footer={<div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="ghost" data-testid="leave-anyway" disabled={busy} onClick={onLeave}>Leave without saving</Button>
        {save && <Button size="sm" variant="secondary" data-testid="leave-save" disabled={busy} onClick={() => { setBusy(true); void save().then((ok) => { setBusy(false); if (ok) onLeave(); else onStay() }) }}>{busy ? 'Saving…' : 'Save draft and leave'}</Button>}
        <Button size="sm" data-testid="leave-stay" disabled={busy} onClick={onStay}>Keep editing</Button></div>}>
      <p className="text-sm text-body">{isNew ? 'What you typed is lost if you leave now.' : 'If you leave now, the invoice stays as it was last saved.'}</p>
    </Modal>
  )
}
