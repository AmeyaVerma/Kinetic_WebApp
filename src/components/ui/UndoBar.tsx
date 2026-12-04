import { useEffect, useState } from 'react'
import { create } from 'zustand'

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
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!label) return
    const t = setTimeout(clear, 10_000)
    return () => clearTimeout(t)
  }, [label, at, clear])
  if (!label && !msg) return null
  return (
    <div role="status" className="fixed bottom-4 max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] max-md:max-w-[calc(100vw-1rem)] left-1/2 z-[130] flex -translate-x-1/2 items-center gap-3 rounded-card border border-line bg-surface px-4 py-2.5 text-sm shadow-[0_12px_40px_rgba(15,23,42,0.18)]" data-testid="undo-bar">
      <span className="text-heading">{msg || label}</span>
      {label && undo && !msg && (
        <button className="rounded-btn bg-primary px-3 py-1 text-xs font-semibold text-white hover:bg-primary-hover" onClick={async () => { const e = await undo(); clear(); if (e) { setMsg(e); setTimeout(() => setMsg(''), 5000) } }}>Undo</button>
      )}
    </div>
  )
}
