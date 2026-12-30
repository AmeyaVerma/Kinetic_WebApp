import { useEffect } from 'react'
import { backHook } from '../backHook'

const ASK = 'What you typed here is not saved yet. Leave without saving?'
/** While `dirty`, leaving the page asks first: a reload or closing the tab, any link or menu entry, and the browser's Back and Forward. */
export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const here = (window.history.state as { idx?: number } | null)?.idx
    let sure = false, back = false // sure = already said yes to a link that itself goes Back; back = our own step to stay here
    const onUnload = (e: BeforeUnloadEvent) => { if (!sure) { e.preventDefault(); e.returnValue = '' } }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return
      const url = new URL(a.href, window.location.href)
      if (url.protocol === 'blob:' || (url.origin === window.location.origin && url.pathname === window.location.pathname)) return
      if (window.confirm(ASK)) { sure = true; window.setTimeout(() => { sure = false }, 1500) } else { e.preventDefault(); e.stopPropagation() }
    }
    const onPop = (e: PopStateEvent) => {
      if (back) { back = false; e.stopImmediatePropagation(); return }
      const to = (window.history.state as { idx?: number } | null)?.idx
      if (sure || here === undefined || to === undefined || to === here || window.confirm(ASK)) return
      e.stopImmediatePropagation(); back = true; window.history.go(here - to)
    }
    window.addEventListener('beforeunload', onUnload); document.addEventListener('click', onClick, true); backHook.ask = onPop
    return () => { window.removeEventListener('beforeunload', onUnload); document.removeEventListener('click', onClick, true); if (backHook.ask === onPop) backHook.ask = null }
  }, [dirty])
}
