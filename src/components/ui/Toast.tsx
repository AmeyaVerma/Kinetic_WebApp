import { useEffect, useState, type CSSProperties } from 'react'
import { create } from 'zustand'
import { Check, AlertTriangle, X } from 'lucide-react'
import { motionOn } from '../../lib/motionKit'
import { MTick } from './motionKit'
import { reportThisError, useReport } from './reportStore'

type Tone = 'plain' | 'ok' | 'error'
interface ToastItem { id: number; text: string; tone: Tone; stays?: boolean }
const useToasts = create<{ items: ToastItem[]; pushed: number; push: (t: string, tone?: Tone, stays?: boolean) => number; drop: (id: number) => void }>((set) => ({
  items: [],
  pushed: 0,
  push: (text, tone = 'plain', stays) => {
    const id = Date.now() + Math.random()
    set((s) => ({ items: [...s.items, { id, text, tone, stays }].slice(-3), pushed: s.pushed + 1 }))
    return id
  },
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}))

/** Small confirmation, bottom right, gone after about 2.2 s. The undo bar (UndoBar) is separate and keeps working. */
export function toast(text: string) { useToasts.getState().push(text) }
/** The same, but it stays 8 s: a sentence to read, which is not an error. */
export function toastNote(text: string) { useToasts.getState().push(text, 'plain', true) }
/** A green "Saved" style confirmation with a tick. */
export function toastOk(text: string) { useToasts.getState().push(text, 'ok') }
/** A red message that stays 8 s (or until closed), for a save that did not go through. */
export function toastError(text: string): number { return useToasts.getState().push(text, 'error') }
/** Takes a message away that is no longer true. */
export function dropToast(id: number) { useToasts.getState().drop(id) }
/** How many toasts have been shown so far. The save confirmation uses it to stay quiet when a screen already said something. */
export function toastCount() { return useToasts.getState().pushed }

const LOOK: Record<Tone, string> = {
  plain: 'bg-ink text-bg',
  ok: 'bg-ok text-white',
  error: 'pointer-events-auto bg-danger text-white',
}

function One({ item }: { item: ToastItem }) {
  const drop = useToasts((s) => s.drop)
  const canReport = useReport((s) => s.ready)
  const life = item.tone === 'error' || item.stays ? 8000 : 2200
  useEffect(() => { const t = setTimeout(() => drop(item.id), life); return () => clearTimeout(t) }, [item.id, life, drop])
  // Motion 12 (RKS): the ok tick draws itself, and a thin line along the bottom runs out over the toast's life
  const [moving] = useState(motionOn)
  return (
    <div role={item.tone === 'error' ? 'alert' : 'status'} className={`toast-up relative overflow-hidden flex max-w-[min(92vw,420px)] items-start gap-2 rounded-[8px] px-4 py-2.5 text-[13px] font-medium shadow-lg ${LOOK[item.tone]}`}>
      {item.tone === 'ok' && (moving ? <MTick size={15} className="mt-px shrink-0" /> : <Check size={15} className="mt-px shrink-0" aria-hidden="true" />)}
      {item.tone === 'error' && <AlertTriangle size={15} className="mt-px shrink-0" aria-hidden="true" />}
      <span className="min-w-0 break-words">{item.text}
        {item.tone === 'error' && canReport && <button type="button" onClick={() => { reportThisError(item.text); drop(item.id) }} className="mt-1 block py-1 text-left font-semibold underline underline-offset-2" data-testid="toast-report">Send this to Ameya</button>}
      </span>
      {item.tone === 'error' && (
        <button type="button" onClick={() => drop(item.id)} aria-label="Close" className="-mr-1 ml-1 shrink-0 rounded opacity-80 hover:opacity-100"><X size={15} /></button>
      )}
      {moving && <span aria-hidden="true" className="m-timer pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-current opacity-40" style={{ '--m-dur': `${life}ms` } as CSSProperties} />}
    </div>
  )
}

export function Toaster() {
  const items = useToasts((s) => s.items)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || !items.length) return null
  return <div className="pointer-events-none fixed bottom-5 right-5 z-[120] flex flex-col items-end gap-2" aria-live="polite">{items.map((i) => <One key={i.id} item={i} />)}</div>
}
