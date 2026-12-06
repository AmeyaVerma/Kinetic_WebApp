import { useEffect, useState } from 'react'
import { create } from 'zustand'

interface ToastItem { id: number; text: string }
const useToasts = create<{ items: ToastItem[]; push: (t: string) => void; drop: (id: number) => void }>((set) => ({
  items: [],
  push: (text) => { const id = Date.now() + Math.random(); set((s) => ({ items: [...s.items, { id, text }].slice(-3) })) },
  drop: (id) => set((s) => ({ items: s.items.filter((x) => x.id !== id) })),
}))

/** Small confirmation, bottom right, gone after about 2.2 s. The undo bar (UndoBar) is separate and keeps working. */
export function toast(text: string) { useToasts.getState().push(text) }

function One({ item }: { item: ToastItem }) {
  const drop = useToasts((s) => s.drop)
  useEffect(() => { const t = setTimeout(() => drop(item.id), 2200); return () => clearTimeout(t) }, [item.id, drop])
  return <div role="status" className="toast-up rounded-[8px] bg-ink px-4 py-2.5 text-[13px] font-medium text-bg shadow-lg">{item.text}</div>
}

export function Toaster() {
  const items = useToasts((s) => s.items)
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  if (!mounted || !items.length) return null
  return <div className="pointer-events-none fixed bottom-5 right-5 z-[120] flex flex-col gap-2" aria-live="polite">{items.map((i) => <One key={i.id} item={i} />)}</div>
}
