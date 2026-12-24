import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

/** The to-do cards of a page as one line of counts (audit F165); a press opens that card under it, another press closes it. Nothing to do: nothing shows. */
export interface ToDoItem { key: string; n: number; text: string; /** something in it is overdue */ late: boolean; card: ReactNode }
export function ToDoLine({ items }: { items: (ToDoItem | null)[] }) {
  const [open, setOpen] = useState('')
  const list = items.filter((x): x is ToDoItem => !!x)
  if (!list.length) return null
  const on = list.find((x) => x.key === open)
  return (
    <section aria-label="To do" data-testid="todo-line" className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {list.map((x) => (
          <button key={x.key} type="button" aria-expanded={x.key === open} onClick={() => setOpen(x.key === open ? '' : x.key)}
            className={`flex min-h-10 max-w-full items-center gap-2 rounded-btn border bg-surface px-3 text-left text-[13px] text-text transition-colors hover:bg-surface-head ${x.key === open ? 'border-accent' : 'border-border'}`}>
            <span className={`rkc-pill rkc-pill-${x.late ? 'danger' : 'warn'}`}>{x.n}</span><span className="min-w-0">{x.text}</span>
            <ChevronDown size={15} aria-hidden="true" className={`shrink-0 text-text-muted transition-transform ${x.key === open ? 'rotate-180' : ''}`} />
          </button>
        ))}
      </div>
      {on?.card}
    </section>
  )
}
