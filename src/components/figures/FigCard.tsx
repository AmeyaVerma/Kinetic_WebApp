import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { SPANS, spanWords, type Delta, type Span, type SpanKey } from '../../lib/companyFigures'
import { DateBox } from '../ui/DateInput'
import '../finance/section/office.css'
import './figures.css'

const CLS = 'metric-card group relative w-full overflow-hidden rounded-[14px] border border-border bg-surface px-4 pb-3.5 pt-3.5 text-left'
/** A card of the summary: the figure, how it stands against earlier, what it is made of, and a press opens the details. */
export function FigCard({ label, value, blank = 'Not known yet', tone, deltas, sub, to, open = 'Open details', testId, title, loading }: {
  label: string; /** null = not known, `blank` is said */ value: ReactNode | null; blank?: string; tone?: string; deltas?: Delta[]; sub?: ReactNode; to?: string; open?: string; testId?: string; title?: string; loading?: boolean
}) {
  const body = <>
    <span className="cf-cap">{label}</span>
    {loading ? <span className="shimmer mt-2 block h-8 w-28 rounded-chip" aria-hidden="true" /> : <span className={`cf-big ${tone ?? ''}`}>{value === null ? <span className="cf-blank">{blank}</span> : value}</span>}
    {!loading && !!deltas?.length && <span className="cf-deltas">{deltas.every((d) => d.text === null) ? <span>No earlier figure to compare with</span> : deltas.map((d) => <span key={d.word} title={d.title}>{d.text === null ? `${d.word[0].toUpperCase()}${d.word.slice(1)}: no figure` : <>{d.lead ? `${d.lead} ` : ''}<span className={d.up === null ? '' : d.up ? 'cf-up' : 'cf-down'}>{d.up === null ? '' : d.up ? '▲ ' : '▼ '}<span className="sr-only">{d.up === null ? '' : d.up ? 'up ' : 'down '}</span>{d.up === null && d.lead ? 'same' : d.text}</span> {d.up === null ? 'as' : 'vs'} {d.word}</>}</span>)}</span>}
    {!loading && sub && <span className="cf-sub">{sub}</span>}
    {to && <span className="cf-open">{open} ›</span>}
  </>
  return to ? <Link to={to} className={`${CLS} transition hover:-translate-y-0.5 hover:border-accent hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent`} title={title} aria-busy={loading} data-testid={testId}>{body}</Link>
    : <div className={CLS} title={title} aria-busy={loading} data-testid={testId}>{body}</div>
}

/** Month, quarter, financial year, calendar year or a date range. The range's two boxes stand under the buttons while it is chosen. */
export function SpanPicker({ span, onPick, only }: { span: Span; onPick: (k: SpanKey, from?: string, to?: string) => void; /** the periods offered, when not all */ only?: SpanKey[] }) {
  const [typing, setTyping] = useState(false), [a, setA] = useState(span.from), [b, setB] = useState(span.to), on = typing ? 'range' : span.key
  const bad = typing && a && b && a > b
  const pick = (k: SpanKey) => { if (k === 'range') { setA(span.from); setB(span.to); setTyping(true); return } setTyping(false); onPick(k) }
  const set = (x: string, y: string) => { setA(x); setB(y); if (x && y && x <= y) onPick('range', x, y) }
  const box = typing || span.key === 'range'
  return <div className="space-y-2.5" data-export-note={spanLine(span)}>
    <div role="group" aria-label="Period" className="oex-tabs cf-span">{SPANS.filter((s) => !only || only.includes(s.key)).map((s) => <button key={s.key} type="button" className="oex-tab" aria-pressed={s.key === on} onClick={() => pick(s.key)}>{s.label}</button>)}</div>
    {box && <div className="cf-range" data-testid="span-range"><label className="inline-flex items-center gap-2">From <DateBox aria-label="From" className="oex-box" value={a} onChange={(e) => set(e.target.value, b)} /></label>
      <label className="inline-flex items-center gap-2">to <DateBox aria-label="To" className="oex-box" value={b} onChange={(e) => set(a, e.target.value)} /></label>{bad && <span role="alert" className="oex-err !mt-0">The first day is after the last one.</span>}</div>}
  </div>
}
export const spanLine = (s: Span) => (s.key === 'range' ? spanWords(s) : `${s.name} · ${spanWords(s)}`)
