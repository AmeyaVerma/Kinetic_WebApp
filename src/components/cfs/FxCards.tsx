import { AllDoneShip } from '../ui/doneMotion'
import type { CSSProperties, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { InHero } from '../ui/heroSlot'
import { useUiStore } from '../../store/useUiStore'
import { useChangeClass } from '../ui/motionKit'

/**
 * Fedrex cards (Ameya, 21 Dec: "do the same for fedrex pages now, also, add the container animation on a truck on a road in the job orders page").
 * The RKS card language in the Fedrex colours (styles/fedrex-cards.css): one route card per page at most (the road on Job orders), and
 * other cards that differ from each other: a to-do list with buttons, a split bar, a week strip, meters. Every row and card opens something.
 */

const Chev = () => (
  <svg className="fxc-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
)
const num = (n: number | undefined) => (n === undefined ? '–' : String(n))

/** True when the app's own reduce-motion switch is on (the device setting is handled in the stylesheet). */
const useStill = () => useUiStore((s) => s.reduceMotion)

/** A container on a truck, side view, facing right: coral box with ribs and an amber roof, amber cab, four wheels. */
export function FxTruck({ className = '' }: { className?: string }) {
  return (
    <svg className={`fxc-truck ${className}`} width="112" height="48" viewBox="0 0 112 48" aria-hidden="true">
      <g className="fxc-truck-body">
        <rect x="2" y="3" width="76" height="30" rx="2" fill="var(--fx-coral, #C4372F)" />
        <rect x="2" y="3" width="76" height="3.5" rx="1" fill="var(--fx-amber, #C98512)" />
        <g stroke="#000" strokeOpacity="0.2" strokeWidth="1.2">
          {[9, 16, 23, 30, 37, 44, 51, 58, 65, 72].map((x) => <line key={x} x1={x} y1="9" x2={x} y2="30" />)}
        </g>
        <rect x="0" y="33" width="100" height="4.5" rx="1.5" fill="#2A1F1D" />
        <path d="M82 37.5V15a4 4 0 0 1 4-4h11l11 13v13.5z" fill="var(--fx-amber, #C98512)" />
        <path d="M88 14.5h8.5l7.5 9H88z" fill="#2A0E0C" fillOpacity="0.55" />
        <rect x="104" y="30" width="5" height="3" rx="1" fill="#FFE6A8" />
      </g>
      {[16, 30, 64, 94].map((x) => (
        <g key={x} className="fxc-wheel">
          <circle cx={x} cy="41" r="6.2" fill="#1A1312" />
          <circle cx={x} cy="41" r="2.4" fill="#D9CDC8" />
          <rect x={x - 0.7} y="35.6" width="1.4" height="3" rx="0.7" fill="#D9CDC8" />
        </g>
      ))}
    </svg>
  )
}

export interface RoadStop { key: string; stage: string; label: string; n?: number; sub?: string; warn?: boolean }
export interface RoadRow { key: string; label: string; n?: number }

/** Job orders: the route card. Left, the job order counts; right, the stops a box passes in order, on a road a container truck drives along.
 *  Pressing a row or stop filters the list under it. */
export function FxYardRoad({ title, rows, stops, active, onOpen }: {
  title: string; rows: RoadRow[]; stops: RoadStop[]; active: string | null; onOpen: (k: string) => void
}) {
  const still = useStill()
  const n = stops.length
  return (
    <InHero fallback={false}>
      <section className={`fxc-road ${still ? 'is-still' : ''}`} aria-label="Job order counts" data-testid="fx-yard-road" style={{ '--stops': n } as CSSProperties}>
        <div className="fxc-road-left">
          <p className="fxc-label">Job orders</p>
          <div className="fxc-road-rows">
            {rows.map((r) => (
              <button key={r.key} type="button" className="fxc-road-row" aria-pressed={active === r.key} onClick={() => onOpen(r.key)} data-testid={`fx-road-${r.key}`}>
                <span className="fxc-road-row-label">{r.label}</span><span className="fxc-road-num">{num(r.n)}</span><Chev />
              </button>
            ))}
          </div>
        </div>
        <div className="fxc-road-right">
          <p className="fxc-label">{title}</p>
          <ol className="fxc-stops m-stagger">
            {stops.map((s) => (
              <li key={s.key}>
                <button type="button" className={`fxc-stop ${s.warn ? 'is-warn' : ''}`} aria-pressed={active === s.key} onClick={() => onOpen(s.key)} data-testid={`fx-road-${s.key}`}>
                  <span className="fxc-stage">{s.stage}<Chev /></span>
                  <span className="fxc-main"><span className="fxc-big">{num(s.n)}</span><span className="fxc-name">{s.label}</span></span>
                  {s.sub && <span className="fxc-sub">{s.sub}</span>}
                </button>
              </li>
            ))}
          </ol>
          <div className="fxc-lane" aria-hidden="true">
            <div className="fxc-asphalt"><span className="fxc-dashes" /></div>
            {stops.map((s, i) => <span key={s.key} className={`fxc-post ${s.warn ? 'is-warn' : ''} ${(s.n ?? 0) > 0 ? 'is-on' : ''}`} style={{ left: `${((i + 0.5) / n) * 100}%` }} />)}
            <div className="fxc-driver"><FxTruck /></div>
          </div>
        </div>
      </section>
    </InHero>
  )
}

/** A white panel with a title and an optional link on the right (the RKS card). */
export function FxPanel({ title, link, tag, children, className = '' }: { title: ReactNode; link?: { to: string; label: string }; tag?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`fxc-panel fx-card m-rise rounded-[16px] border border-line bg-card shadow-card ${className}`}>
      <div className="fxc-panel-head">
        <h2 className="fxc-panel-title">{title}{tag}</h2>
        {link && <Link to={link.to} className="fxc-panel-link">{link.label}<span className="fxc-arrow" aria-hidden="true">→</span></Link>}
      </div>
      <div className="fxc-panel-body">{children}</div>
    </section>
  )
}

export type FxTone = 'coral' | 'amber' | 'green' | 'gray' | 'red'
export interface TodoItem { key: string; title: string; note?: ReactNode; n: number; tone?: FxTone; to: string; action: string }

/** To-do list: a dot, what it is, a short line, the count and a button that opens it. Rows with nothing to do are left out. */
export function FxTodo({ items, empty = 'Nothing needs you right now.' }: { items: TodoItem[]; empty?: string }) {
  const live = items.filter((i) => i.n > 0)
  if (!live.length) return <AllDoneShip bare still words={empty} />
  return (
    <div className="fxc-todo">
      {live.map((i) => (
        <div key={i.key} className="fxc-todo-row" data-testid={`fx-todo-${i.key}`}>
          <span className={`fxc-dot is-${i.tone ?? 'coral'}`} aria-hidden="true" />
          <Link to={i.to} className="fxc-todo-text"><span className="fxc-todo-title">{i.title}</span>{i.note && <span className="fxc-todo-note">{i.note}</span>}</Link>
          <FxCount n={i.n} tone={i.tone} />
          <Link to={i.to} className="fxc-btn">{i.action}</Link>
        </div>
      ))}
    </div>
  )
}

/** The count on a to-do row; pops when the number changes (not on first show). */
function FxCount({ n, tone }: { n: number; tone?: FxTone }) {
  const pop = useChangeClass(n)
  return <span className={`fxc-count is-${tone ?? 'coral'} ${pop}`}>{n}</span>
}

export interface SplitPart { key: string; label: string; n: number; color: string; to?: string }

/** One bar split into parts, with a legend under it; each legend item opens its list. */
export function FxSplit({ parts, note }: { parts: SplitPart[]; note?: ReactNode }) {
  const total = parts.reduce((s, p) => s + p.n, 0)
  return (
    <div className="fxc-split">
      <div className="fxc-split-bar" role="img" aria-label={parts.map((p) => `${p.label} ${p.n}`).join(', ')}>
        {total > 0 ? parts.filter((p) => p.n > 0).map((p) => <span key={p.key} style={{ flexGrow: p.n, background: p.color }} />) : <span className="is-empty" />}
      </div>
      <div className="fxc-legend">
        {parts.map((p) => {
          const body = <><span className="fxc-swatch" style={{ background: p.color }} />{p.label}<b>{p.n}</b></>
          return p.to ? <Link key={p.key} to={p.to} className="fxc-legend-item">{body}</Link> : <span key={p.key} className="fxc-legend-item">{body}</span>
        })}
      </div>
      {note && <p className="fxc-note">{note}</p>}
    </div>
  )
}

export interface WeekDay { iso: string; dow: string; day: string; n: number; today?: boolean }
export interface WeekItem { key: string; when: string; title: string; sub: string; to: string; tag?: string }

/** Seven days with a mark under each day that has something, then the list itself. */
export function FxWeek({ days, items, empty }: { days: WeekDay[]; items: WeekItem[]; empty: string }) {
  return (
    <div className="fxc-week">
      <div className="fxc-week-days">
        {days.map((d) => (
          <div key={d.iso} className={`fxc-week-day ${d.today ? 'is-today' : ''}`}>
            <span className="fxc-week-dow">{d.dow}</span><span className="fxc-week-num">{d.day}</span>
            <span className={`fxc-week-mark ${d.n ? 'is-on' : ''}`} aria-label={d.n ? `${d.n} due` : undefined} />
          </div>
        ))}
      </div>
      {items.length ? items.map((i) => (
        <Link key={i.key} to={i.to} className="fxc-week-item">
          <span className="fxc-week-when">{i.when}</span>
          <span className="fxc-week-text"><span className="fxc-week-title">{i.title}</span><span className="fxc-week-sub">{i.sub}</span></span>
          {i.tag && <span className="fxc-week-tag">{i.tag}</span>}
        </Link>
      )) : <p className="fxc-empty">{empty}</p>}
    </div>
  )
}

export interface Meter { key: string; label: string; sub: string; pct: number; tone: FxTone; to: string }

/** Progress bars with a label and a short line each (free days used, for example). */
export function FxMeters({ items, empty }: { items: Meter[]; empty: string }) {
  if (!items.length) return <p className="fxc-empty">{empty}</p>
  return (
    <div className="fxc-meters">
      {items.map((m) => (
        <Link key={m.key} to={m.to} className="fxc-meter">
          <span className="fxc-meter-top"><span className="fxc-meter-label">{m.label}</span><span className={`fxc-meter-sub is-${m.tone}`}>{m.sub}</span></span>
          <span className="fxc-meter-track"><span className={`fxc-meter-fill is-${m.tone}`} style={{ width: `${Math.max(3, Math.min(100, m.pct))}%` }} /></span>
        </Link>
      ))}
    </div>
  )
}

/** The page's key figures as glass cards in the hero band (the RKS figure row). */
export function FxHeroFigures({ children }: { children: ReactNode[] }) {
  const items = children.filter(Boolean)
  if (!items.length) return null
  return <InHero><div className={`rks-hero-kpis m-stagger grid grid-cols-2 gap-4 ${items.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'}`} style={{ ['--m-step' as string]: '40ms' } as CSSProperties} data-testid="fx-hero-figures">{items}</div></InHero>
}
