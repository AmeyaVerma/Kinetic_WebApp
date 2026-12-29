import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { UNSAFE_NavigationContext, type To } from 'react-router-dom'
import { holdBack } from '../../lib/backGuard'
import { isAskingUnsaved } from '../../lib/busyPage'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'

/**
 * Leaving an invoice with typing that is not saved asks first (28 Dec): the back link, any link or tab of the app, the browser's Back, and closing or reloading
 * the tab (there the browser asks in its own words). Nothing is saved by itself: a save takes a number and rewrites the lines, so the person decides.
 */
export function useLeaveAsk(dirty: () => boolean): { ask: (go: () => void) => void; asking: (() => void) | null; stay: () => void; leave: () => void; box: React.RefObject<HTMLDivElement | null> } {
  const now = useRef(dirty); now.current = dirty
  const off = useRef(false)
  const box = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState<(() => void) | null>(null)
  const { navigator } = useContext(UNSAFE_NavigationContext)
  const ask = useCallback((go: () => void) => { if (off.current || !now.current()) { off.current = true; go(); off.current = false } else setAsking(() => go) }, [])
  useEffect(() => {
    let at = Number((window.history.state as { idx?: number } | null)?.idx ?? 0), back = false
    const unload = (e: BeforeUnloadEvent) => { if (now.current() && !(off.current && !isAskingUnsaved())) { e.preventDefault(); e.returnValue = '' } }
    const click = (e: MouseEvent) => {
      if (off.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const el = (e.target as Element | null)?.closest?.('a[href], [role="tab"]') as HTMLElement | null
      if (!el || !now.current()) return
      if (el instanceof HTMLAnchorElement) {
        if (el.target === '_blank' || el.hasAttribute('download')) return
        const url = new URL(el.href, window.location.href)
        if (url.origin !== window.location.origin || (url.pathname === window.location.pathname && url.search === window.location.search)) return
      } else if (box.current?.contains(el) || el.getAttribute('aria-selected') === 'true') return
      e.preventDefault(); e.stopPropagation()
      ask(() => { if (el.isConnected) el.click(); else if (el instanceof HTMLAnchorElement) window.location.assign(el.href) })
    }
    // the browser's Back and Forward: the step is undone, the question is asked, and the step is taken again if the person wants to leave
    const pop = (e: PopStateEvent) => {
      const to = Number((e.state as { idx?: number } | null)?.idx ?? 0), by = to - at
      if (back) { back = false; e.stopImmediatePropagation(); return }
      if (off.current || !by || !now.current()) { at = to; return }
      e.stopImmediatePropagation(); back = true; window.history.go(-by)
      setAsking(() => () => window.history.go(by))
    }
    window.addEventListener('beforeunload', unload); document.addEventListener('click', click, true); const free = holdBack(pop)
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', click, true); free() }
  }, [ask])
  // the menus, the search and other buttons that open another page: every one goes through the app's own push or replace
  useEffect(() => {
    const { push, replace } = navigator
    // another page, another tab of this page, or a new invoice in place of this one ("Make local invoice" at the top of the booking)
    const other = (to: To) => {
      const { pathname, search } = typeof to === 'string' ? new URL(to, window.location.href) : { pathname: to.pathname ?? '', search: to.search ?? '' }
      if (pathname && pathname !== window.location.pathname) return true
      const was = new URLSearchParams(window.location.search), will = new URLSearchParams(search)
      return (will.get('tab') ?? '') !== (was.get('tab') ?? '') || (!!will.get('new') && will.get('new') !== was.get('new'))
    }
    navigator.push = (to, ...rest) => { if (!off.current && other(to) && now.current()) ask(() => push.call(navigator, to, ...rest)); else push.call(navigator, to, ...rest) }
    navigator.replace = (to, ...rest) => { if (!off.current && other(to) && now.current()) ask(() => replace.call(navigator, to, ...rest)); else replace.call(navigator, to, ...rest) }
    return () => { navigator.push = push; navigator.replace = replace }
  }, [navigator, ask])
  const stay = useCallback(() => setAsking(null), [])
  // stays off after leaving: the step back through the history comes a moment later. A link that did not leave turns it on again.
  const leave = useCallback(() => { const go = asking; setAsking(null); off.current = true; go?.(); setTimeout(() => { off.current = false }, 1500) }, [asking])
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
