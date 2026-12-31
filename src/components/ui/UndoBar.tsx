import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { create } from 'zustand'
import { motionOn } from '../../lib/motionKit'
import { useExit } from './motionKit'
import { beforeUndo } from '../../lib/touches'
import { Undo2 } from 'lucide-react'

/**
 * I8: after a delete or a status change a bar shows Undo for 10 seconds. Only the callers that can undo offer it: a locked record
 * (a Tax Invoice, a closed period) is never offered, because the database refuses the undo as well.
 */
interface UndoState { label: string | null; undo: (() => Promise<string | null>) | null; at: number; offer: (label: string, undo: () => Promise<string | null>) => void; clear: () => void }
export const useUndo = create<UndoState>((set) => ({
  label: null, undo: null, at: 0,
  offer: (label, undo) => set({ label, undo, at: Date.now() }),
  clear: () => set({ label: null, undo: null }),
}))

export function UndoBar() {
  const { label, undo, at, clear } = useUndo()
  const [msg, setMsg] = useState(''), [going, setGoing] = useState(false)
  useEffect(() => {
    if (!label) return
    const t = setTimeout(clear, 10_000)
    return () => clearTimeout(t)
  }, [label, at, clear])
  // Motion 13 (RKS): slides up, a 10 s line runs out along its bottom, slides back down when it goes
  const visible = !!label || !!msg
  const { show, closing } = useExit(visible, 200)
  const lastText = useRef('')
  if (visible) lastText.current = msg || label || ''
  if (!show) return null
  return (
    <div role="status" className={`${closing ? 'm-x-undo pointer-events-none' : 'm-undo-in'} overflow-hidden fixed bottom-4 max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] max-md:max-w-[calc(100vw-1rem)] left-1/2 z-[130] flex -translate-x-1/2 items-center gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-sm shadow-[0_12px_40px_rgba(15,23,42,0.18)]`} data-testid="undo-bar">
      <span className="text-heading">{visible ? (msg || label) : lastText.current}</span>
      {label && undo && !msg && (
        <button className="inline-flex items-center gap-1.5 rounded-btn bg-primary px-3 py-1 text-xs font-semibold text-white hover:bg-primary-hover" disabled={going} onClick={async () => { const done = beforeUndo(); setGoing(true); let e: string | null; try { e = await undo() } finally { setGoing(false) } clear(); if (!e) done(); if (e) { setMsg(e); setTimeout(() => setMsg(''), 5000) } }}><Undo2 size={13} aria-hidden="true" className={going ? 'tch-back' : ''} />Undo</button>
      )}
      {label && !msg && motionOn() && <span key={at} aria-hidden="true" className="m-timer pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-primary opacity-50" style={{ '--m-dur': '10000ms' } as CSSProperties} />}
    </div>
  )
}
