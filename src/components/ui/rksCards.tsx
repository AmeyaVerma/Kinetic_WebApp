import { useShowAll } from '../../lib/exportAll'
import { type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useFoldedCounts } from './foldCounts'

/**
 * RKS card kit (Ameya, 21 Dec: "add multiple cards where its needed but not all the same", route cards "one on the page for its
 * respective page but not ... on the home page"). Each page mixes these instead of rows of identical count tiles:
 * HeroFigures (plain figures in the blue band), HeroRoute (a page's one route, Option C without the boat), ActionList (things to do,
 * each with its button), WeekStrip (a week of days with a list under it), SplitBar (one bar split into parts), Meters (how many of
 * how many, with a fix link). Styles: styles/rks-cards.css.
 */

type Tone = 'warn' | 'danger' | 'ok' | 'accent' | undefined
const dash = (v: ReactNode | undefined) => (v === undefined || v === null ? '–' : v)

/** A day outside the strip (an ETA already passed), written like the days in it: "Mon 21". */
const shortDay = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`)
  return Number.isNaN(d.getTime()) ? iso : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]} ${d.getUTCDate()}`
}

/** Plain figures in the hero band, divided by hairlines: no tiles. Each opens its list. */
export function HeroFigures({ items, testId, last }: { /** one more card at the end, such as Quick booking */ last?: ReactNode; items: { label: string; value: ReactNode | undefined; note?: ReactNode; tone?: Tone; to?: string; onClick?: () => void }[]; testId?: string }) {
  return (
    <div className="rkc-figs" style={{ ['--rkc-n' as string]: items.length + (last ? 1 : 0) }} data-testid={testId}>
      {items.map((f) => {
        const inner = (
          <>
            <span className="rkc-fig-label">{f.label}</span>
            <span className={`rkc-fig-value${f.value === undefined ? ' rkc-loading' : ''}`}>{dash(f.value)}</span>
            {f.note ? <span className={`rkc-fig-note${f.tone === 'danger' || f.tone === 'warn' ? ' rkc-fig-note-warn' : ''}`}>{f.note}</span> : null}
          </>
        )
        return f.to ? <Link key={f.label} to={f.to} className="rkc-fig">{inner}</Link>
          : f.onClick ? <button key={f.label} type="button" className="rkc-fig" onClick={f.onClick}>{inner}</button>
          : <div key={f.label} className="rkc-fig">{inner}</div>
      })}
      {last}
    </div>
  )
}

export interface RouteStop { key: string; stage: string; n: number | undefined; label: string; sub?: string; warn?: boolean; ok?: boolean; to?: string; onClick?: () => void; active?: boolean }

/** A page's one route card: stops in the order things happen, dots on a dashed line (Bookings' Option C look, no boat). */
export function HeroRoute({ title, note, stops, counts, testId, aside }: {
  title: string; note?: string; stops: RouteStop[]
  counts?: { title: string; rows: { key: string; label: string; n: number | undefined; to?: string; onClick?: () => void }[] }
  testId?: string
  /** a narrow third column on the right (Ameya, 21 Dec: Job orders to be sent on MNR); the route gives it the room */
  aside?: ReactNode
}) {
  const n = stops.length
  const { folded, foldButton } = useFoldedCounts()
  const chev = <svg className="bkj-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
  const stopBody = (s: RouteStop) => (
    <>
      <span className="bkj-stage">{s.stage}{chev}</span>
      <span className="bkj-main"><span className="bkj-big">{s.n === undefined ? '–' : s.n}</span><span className="bkj-name">{s.label}</span></span>
      {s.sub && <span className={`bkj-sub${s.warn ? ' bkj-sub-warn' : s.ok ? ' rkc-sub-ok' : ''}`}>{s.sub}</span>}
    </>
  )
  return (
    <section className={`bkj${counts ? '' : ' rkc-route-only'}${aside ? ` bkj-has-odex${n > 4 ? ' rkc-aside-many' : ''}` : ''}${folded ? ' bkj-folded' : ''}`} aria-label={title} data-testid={testId}>
      {counts && (
        <div className="bkj-left">
          <p className="bkj-label">{counts.title}</p>
          <div className="bkj-rows">
            {counts.rows.map((r) => {
              const body = <><span className="bkj-row-label">{r.label}</span><span className="bkj-num">{r.n === undefined ? '–' : r.n}</span>{chev}</>
              return r.to ? <Link key={r.key} to={r.to} className="bkj-row">{body}</Link> : <button key={r.key} type="button" className="bkj-row" onClick={r.onClick}>{body}</button>
            })}
          </div>
        </div>
      )}
      <div className="bkj-right">
        <p className="bkj-label rkc-route-head"><span>{title}</span>{note && <span className="rkc-route-note">{note}</span>}</p>
        <ol className="bkj-route rkc-route-n m-stagger" style={{ ['--bkj-n' as string]: n, ['--bkj-inset' as string]: `${(50 / n).toFixed(2)}%` }}>
          {stops.map((s) => (
            <li key={s.key} className={s.warn ? 'bkj-warn' : undefined}>
              {s.to ? <Link to={s.to} className="bkj-stop" aria-current={s.active ? 'true' : undefined}>{stopBody(s)}</Link>
                : <button type="button" className="bkj-stop" aria-pressed={s.active} onClick={s.onClick}>{stopBody(s)}</button>}
            </li>
          ))}
        </ol>
      </div>
      {aside}
      {foldButton}
    </section>
  )
}

/** A short to-do list: each row says what needs doing, how many, and has its own button. Rows with nothing to do are left out by the caller. */
export function ActionList({ rows, empty = 'Nothing needs you right now.' }: {
  rows: { key: string; title: string; tag?: string; sub?: ReactNode; count?: ReactNode; tone?: Tone; to?: string; onClick?: () => void; button: string }[] | undefined
  empty?: string
}) {
  if (!rows) return <div className="rkc-pad" aria-busy="true"><span className="shimmer block h-10 rounded-chip" /><span className="shimmer mt-2 block h-10 rounded-chip" /></div>
  if (!rows.length) return <p className="rkc-pad rkc-muted m-empty">{empty}</p>
  return (
    <ul className="rkc-actions">
      {rows.map((r) => (
        <li key={r.key} className="rkc-action">
          <span className={`rkc-dot rkc-dot-${r.tone ?? 'accent'}`} aria-hidden="true" />
          <span className="min-w-0"><span className="rkc-action-title">{r.title}{r.tag ? <span className="rkc-action-tag">{r.tag}</span> : null}</span>{r.sub ? <span className="rkc-action-sub">{r.sub}</span> : null}</span>
          <span className="rkc-action-end">
            {r.count !== undefined && <span className={`rkc-pill rkc-pill-${r.tone ?? 'accent'}`}>{r.count}</span>}
            {r.to ? <Link to={r.to} className="rkc-btn">{r.button}</Link> : <button type="button" className="rkc-btn" onClick={r.onClick}>{r.button}</button>}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** The short to-do list: a name and its count per line, the whole line opens the list (Home, Siddharth, 23 Dec: "small card, not details"). */
export function CountList({ rows, empty }: { rows: { key: string; title: string; /** Kinetic: which business the line is about, NVOCC or Freight */ mark?: string; count?: ReactNode; tone?: Tone; to?: string; onClick?: () => void; sub?: ReactNode }[] | undefined; empty: string }) {
  if (!rows) return <div className="rkc-pad" aria-busy="true"><span className="shimmer block h-8 rounded-chip" /><span className="shimmer mt-2 block h-8 rounded-chip" /></div>
  if (!rows.length) return <p className="rkc-pad rkc-muted m-empty">{empty}</p>
  const cls = 'flex min-h-10 w-full items-center gap-2.5 rounded-btn px-2 py-1.5 text-left text-[13.5px] font-medium text-text no-underline hover:bg-accent-tint focus-visible:outline focus-visible:outline-2'
  return (
    <ul className="px-3 pb-3">
      {rows.map((r) => {
        const body = <><span className={`rkc-dot rkc-dot-${r.tone ?? 'accent'}`} aria-hidden="true" /><span className="min-w-0 flex-1">{r.title}{r.mark && <span className="ml-2 inline-block rounded-badge bg-surface-2 px-1.5 text-[12px] font-semibold text-text-2">{r.mark}</span>}</span>{r.count !== undefined && <span className={`rkc-pill rkc-count rkc-pill-${r.tone ?? 'accent'}`}>{r.count}</span>}</>
        const tip = typeof r.sub === 'string' ? r.sub : undefined
        return <li key={r.key}>{r.to ? <Link to={r.to} className={cls} title={tip}>{body}</Link> : <button type="button" className={cls} title={tip} onClick={r.onClick}>{body}</button>}</li>
      })}
    </ul>
  )
}

/** "Show 4 more" / "Show fewer" under a list cut to its first rows. */
export function MoreRows({ n, max, all, onToggle }: { n: number; max?: number; all: boolean; onToggle: () => void }) {
  if (!max || n <= max) return null
  return <button type="button" className="rkc-link mt-2 text-[13px]" aria-expanded={all} onClick={onToggle}>{all ? 'Show fewer' : `Show ${n - max} more`}</button>
}

/** A week of days as small tiles (days with something are marked), then the items under it by day. */
export function WeekStrip({ days, items, empty, max }: {
  days: { iso: string; dow: string; day: string }[]
  items: { key: string; iso: string; title: ReactNode; sub?: ReactNode; chip?: ReactNode; to?: string }[] | undefined
  empty: string
  /** Show this many first; the rest open with a press (the day tiles still mark them all). */
  max?: number
}) {
  const [all, setAll] = useShowAll()
  const has = new Set((items ?? []).map((i) => i.iso))
  return (
    <div className="rkc-pad">
      <div className="rkc-week" style={{ '--rkc-days': days.length } as CSSProperties}>
        {days.map((d) => (
          <span key={d.iso} className={`rkc-day${has.has(d.iso) ? ' rkc-day-on' : ''}`}><span className="rkc-day-dow">{d.dow}</span><span className="rkc-day-n">{d.day}</span><span className="rkc-day-dot" /></span>
        ))}
      </div>
      {!items ? <span className="shimmer mt-3 block h-10 rounded-chip" aria-busy="true" />
        : !items.length ? <p className="rkc-muted m-empty mt-3">{empty}</p>
        : (
          <><ul className="rkc-week-list">
            {(max && !all ? items.slice(0, max) : items).map((i) => {
              const d = days.find((x) => x.iso === i.iso)
              const body = <><span className="rkc-week-when">{d ? `${d.dow} ${d.day}` : shortDay(i.iso)}</span><span className="min-w-0"><span className="rkc-week-title">{i.title}</span>{i.sub ? <span className="rkc-action-sub">{i.sub}</span> : null}</span>{i.chip ?? <span />}</>
              return <li key={i.key}>{i.to ? <Link to={i.to} className="rkc-week-row">{body}</Link> : <div className="rkc-week-row">{body}</div>}</li>
            })}
          </ul>
          <MoreRows n={items.length} max={max} all={all} onToggle={() => setAll((v) => !v)} /></>
        )}
    </div>
  )
}

/** One bar split into parts, with a legend of what each part is. */
export function SplitBar({ parts, note }: { parts: { key: string; label: string; value: number; shown?: string; tone: 'a' | 'b' | 'danger' | 'muted' | 'ok'; to?: string }[] | undefined; note?: ReactNode }) {
  if (!parts) return <div className="rkc-pad"><span className="shimmer block h-4 rounded-full" aria-busy="true" /></div>
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0)
  return (
    <div className="rkc-pad">
      <div className="rkc-split" role="img" aria-label={parts.map((p) => `${p.label} ${p.shown ?? p.value}`).join(', ')}>
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => <span key={p.key} className={`rkc-seg rkc-seg-${p.tone}`} style={{ width: `${Math.max(1.5, (p.value / total) * 100)}%` }} />)}
      </div>
      <ul className="rkc-legend">
        {parts.map((p) => {
          const body = <><span className={`rkc-swatch rkc-seg-${p.tone}`} aria-hidden="true" /><span className="min-w-0 truncate">{p.label}</span><b>{p.shown ?? p.value}</b></>
          return <li key={p.key}>{p.to ? <Link to={p.to} className="rkc-legend-row">{body}</Link> : <span className="rkc-legend-row">{body}</span>}</li>
        })}
      </ul>
      {note ? <p className="rkc-note">{note}</p> : null}
    </div>
  )
}

/** "How many of how many" rows with a thin bar each, and a link to fix them. */
export function Meters({ rows }: { rows: { key: string; label: string; n: number; of: number; to?: string; action?: string }[] | undefined }) {
  if (!rows) return <div className="rkc-pad"><span className="shimmer block h-8 rounded-chip" aria-busy="true" /></div>
  return (
    <ul className="rkc-meters">
      {rows.map((r) => {
        const pct = r.of > 0 ? Math.min(100, (r.n / r.of) * 100) : 0
        const tone = r.n === 0 ? 'ok' : pct >= 40 ? 'danger' : 'warn'
        return (
          <li key={r.key} className="rkc-meter">
            <span className="rkc-meter-top">
              <span className="min-w-0">{r.label}</span>
              <b className={`rkc-meter-n rkc-t-${tone}`}>{r.n}</b><span className="rkc-muted text-[12px]">of {r.of}</span>
              {r.to && r.n > 0 && <Link to={r.to} className="rkc-link">{r.action ?? 'Fix'}</Link>}
            </span>
            <span className="rkc-meter-bar"><span className={`rkc-meter-fill rkc-bg-${tone}`} style={{ width: `${pct}%` }} /></span>
          </li>
        )
      })}
    </ul>
  )
}

/** Ranked bars: who or what is biggest, with its figure, each row a link. Used for "Who owes us" on Invoicing. */
export function Bars({ rows, empty }: { rows: { key: string; label: string; value: number; shown: string; note?: string; to?: string; onClick?: () => void }[] | undefined; empty: string }) {
  if (!rows) return <div className="rkc-pad"><span className="shimmer block h-8 rounded-chip" aria-busy="true" /></div>
  if (!rows.length) return <p className="rkc-pad rkc-muted m-empty">{empty}</p>
  const max = Math.max(...rows.map((r) => r.value), 1)
  return (
    <ul className="rkc-meters">
      {rows.map((r) => {
        const body = (
          <>
            <span className="rkc-meter-top">
              <span className="min-w-0 truncate">{r.label}</span>
              <b className="rkc-meter-n tabular-nums">{r.shown}</b>
            </span>
            <span className="rkc-meter-bar"><span className="rkc-meter-fill rkc-seg-a" style={{ width: `${Math.max(3, (r.value / max) * 100)}%` }} /></span>
            {r.note && <span className="rkc-muted mt-1 block text-[12px]">{r.note}</span>}
          </>
        )
        return (
          <li key={r.key} className="rkc-meter">
            {r.to ? <Link to={r.to} className="block text-inherit no-underline hover:opacity-90">{body}</Link>
              : r.onClick ? <button type="button" className="block w-full text-left" onClick={r.onClick}>{body}</button> : body}
          </li>
        )
      })}
    </ul>
  )
}
