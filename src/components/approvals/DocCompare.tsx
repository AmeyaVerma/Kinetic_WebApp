import { useEffect, useState, type ReactNode } from 'react'

/**
 * The document, and what it is compared with: one at a time, ours first, or the two side by side on a laptop. The tabs sit in the document's own bar
 * (Siddharth, 23 Dec: "this is too messy"), so there is one line above the page, not three. With nothing to compare there are no tabs. Shared by the
 * invoice (with its purchase invoice) and the BL (with the customer's SI).
 */
export interface CompareDoc { id: string; name: string; title?: string; draw: (lead: ReactNode) => ReactNode }
export function DocCompare({ of, word, main, docs, phone, onSide, problem, testId = 'purchase-compare' }: {
  /** whose document this is: another one starts at the first tab */ of: string; word: string; /** draws ours, with these tabs in its bar */ main: (lead?: ReactNode) => ReactNode
  docs: (side: boolean) => CompareDoc[]; phone: boolean; /** told when the two stand side by side, so the page can make room */ onSide?: (on: boolean) => void; problem?: string | null; testId?: string
}) {
  const [at, setAt] = useState('sales')
  const [both, setBoth] = useState(false)
  useEffect(() => { setAt('sales') }, [of])
  const side = both && !phone && docs(false).length > 0
  const list = docs(side)
  const doc = list.find((d) => d.id === at) ?? (side ? list[0] : undefined)
  const tab = (key: string, label: string, on: boolean, title?: string) => (
    <button key={key} type="button" aria-pressed={on} title={title} onClick={() => setAt(key)} className={`min-h-9 max-w-[60vw] shrink-0 truncate rounded-btn px-3 text-fs-table font-semibold lg:max-w-[260px] ${on ? 'bg-accent-tint text-accent' : 'text-text-muted hover:text-text'}`}>{label}</button>
  )
  const bar = (inside: ReactNode, end?: ReactNode) => <div className="flex min-w-0 flex-1 items-center gap-1"><div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]">{inside}</div>{end}</div>
  const others = list.map((d) => tab(d.id, d.name, doc?.id === d.id, d.title))
  const flip = !phone && list.length > 0 && <button type="button" className="min-h-9 shrink-0 px-2 text-fs-table font-semibold text-accent hover:underline" onClick={() => { setBoth(!both); setAt('sales'); onSide?.(!both) }}>{side ? 'One at a time' : 'Side by side'}</button>
  const one = list.length ? bar(<>{tab('sales', word, !doc)}{others}</>, flip) : undefined
  return (
    <div className="flex min-h-[9rem] flex-1 flex-col" data-testid={testId}>
      {problem && <p role="alert" className="border-b border-border px-4 py-2 text-fs-table text-danger">{problem}</p>}
      <div className="flex min-h-0 flex-1">
        {/* ours stays loaded while the other one is looked at */}
        <div className={`min-h-0 min-w-0 flex-1 flex-col ${doc && !side ? 'hidden' : 'flex'}`}>{main(side ? bar(<span className="px-2 text-fs-table font-semibold text-text">{word}</span>) : one)}</div>
        {doc && <div className={`flex min-h-0 min-w-0 flex-1 flex-col ${side ? 'border-l border-border' : ''}`}>{doc.draw(side ? bar(others, flip) : one)}</div>}
      </div>
    </div>
  )
}
