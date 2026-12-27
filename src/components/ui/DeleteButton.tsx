import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'

/** What a delete may answer: nothing or null when it worked, else the reason (a text, or the error of the database). */
type Answer = string | null | undefined | void | boolean | { error?: { message: string } | null }
const reason = (a: Answer): string => (typeof a === 'string' ? a : a && typeof a === 'object' && a.error ? a.error.message : '')

/**
 * kr/020: every button that deletes something already saved asks first, in place: "Delete Rice? Yes / No". At least 32 px, named for screen readers,
 * Escape or No leaves it as it was, and a delete that is refused says why right here. In a table, where the last column is narrow, the question lies over the row.
 */
export function DeleteButton({ what, onConfirm, verb = 'Delete', children, disabled, className = '', asks = true }: {
  /** the thing in its own name, e.g. "Diwali" or "the rate for JNPT to Jebel Ali" */ what: string
  onConfirm: () => Answer | PromiseLike<Answer>; verb?: string
  /** shown beside the bin; without it the button is the bin alone */ children?: ReactNode
  disabled?: boolean; className?: string
  /** false where the delete already opens its own box (a reason has to be typed) */ asks?: boolean
}) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const no = useRef<HTMLButtonElement>(null), bin = useRef<HTMLButtonElement>(null), back = useRef(false), here = useRef(true)
  const [at, setAt] = useState<{ top: number; right: number } | null>(null)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // the question takes the focus on No, and gives it back to the bin
  useEffect(() => { if (asking) no.current?.focus(); else if (back.current) { back.current = false; bin.current?.focus() } }, [asking])
  const ask = () => {
    const b = bin.current, r = b?.getBoundingClientRect()
    setAt(b && r && b.closest('td') && !b.closest('[role=dialog]') ? { top: Math.max(8, Math.min(r.top + r.height / 2 - 25, window.innerHeight - 58)), right: Math.max(8, document.documentElement.clientWidth - r.right) } : null)
    setAsking(true)
  }
  // lying over the row it would stay behind when the page moves
  useEffect(() => {
    if (!asking || !at) return
    const go = () => { if (!busy) { setAsking(false); setErr('') } }
    window.addEventListener('scroll', go, true); window.addEventListener('resize', go)
    return () => { window.removeEventListener('scroll', go, true); window.removeEventListener('resize', go) }
  }, [asking, at, busy])
  const leave = () => { back.current = true; setAsking(false); setErr('') }
  const yes = async () => {
    setBusy(true); setErr('')
    let bad = ''
    try { bad = reason(await onConfirm()) } catch (e) { bad = (e as Error).message }
    if (!here.current) return // the row is gone
    setBusy(false)
    if (bad) { setErr(bad); if (!asking) ask() } else setAsking(false)
  }
  const button = (
    <button ref={bin} type="button" disabled={disabled || busy} aria-label={`${verb} ${what}`} title={`${verb} ${what}`} onClick={(e) => { e.stopPropagation(); if (asks) ask(); else void yes() }}
        className={`inline-flex min-h-8 min-w-8 items-center justify-center gap-1.5 rounded-btn text-text-muted hover:bg-danger/10 hover:text-danger disabled:opacity-50 ${children ? 'px-2 text-[13px] font-medium' : ''} ${className}`}>
        <Trash2 size={15} aria-hidden="true" />{children}
      </button>
  )
  if (!asking) return button
  const btn = 'min-h-8 rounded-btn border px-2.5 text-[13px] font-semibold disabled:opacity-60'
  const box = (
    <span role="alertdialog" aria-label={`${verb} ${what}?`} data-save-feedback="off" style={at ? { position: 'fixed', top: at.top, right: at.right } : undefined}
      className={`${at ? 'z-[80] rounded-card border border-border bg-[color:var(--surface-solid,var(--surface))] p-2 pl-3 shadow-lg ' : ''}inline-flex max-w-[22rem] flex-wrap items-center justify-end gap-1.5 whitespace-normal text-left font-sans text-[13px] text-text`}
      onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Escape' && !busy) { e.stopPropagation(); leave() } }}>
      <span className="break-words">{verb} <b>{what}</b>?</span>
      <button type="button" disabled={busy} onClick={() => void yes()} className={`${btn} border-[#B42318] bg-[#B42318] text-white`}>{busy ? 'Wait…' : 'Yes'}</button>
      <button ref={no} type="button" disabled={busy} onClick={leave} className={`${btn} border-border bg-surface text-text`}>No</button>
      {err && <span role="alert" className="w-full text-danger">Not done: {err}</span>}
    </span>
  )
  return at ? <>{button}{createPortal(box, document.body)}</> : box
}
