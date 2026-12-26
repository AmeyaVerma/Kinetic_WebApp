/** The counts that need somebody today, as plain cards on the page (a page inside a tab has no blue band to stand in). Each one filters the list under it. */
export interface UrgentCount { id: string; label: string; n: number | undefined; hot?: boolean }
export function UrgentCounts({ items, active, onPick, testId }: { items: UrgentCount[]; active: string | null; onPick: (id: string) => void; testId?: string }) {
  return (
    <section aria-label="What needs somebody today" className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid={testId}>
      {items.map((x) => (
        <button key={x.id} type="button" aria-pressed={active === x.id} onClick={() => onPick(x.id)}
          className={`rounded-card border bg-surface px-4 py-3 text-left shadow-card hover:border-accent/60 ${active === x.id ? 'border-accent ring-1 ring-accent' : 'border-border'}`}>
          <span className={`block text-[24px] font-bold leading-tight tabular-nums ${x.hot && x.n ? 'text-danger' : 'text-text'}`}>{x.n ?? '–'}</span>
          <span className="block text-[12.5px] text-text-2">{x.label}</span>
        </button>
      ))}
    </section>
  )
}
