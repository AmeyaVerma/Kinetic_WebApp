import { useCompanyKind } from '../../lib/company'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Check, ChevronDown } from 'lucide-react'

/**
 * Home cards by job (Siddharth, 22 Dec: "the cards are very messed up", for everyone): each block has a heading and only its own cards, in the
 * same order for every login. A card with nothing pending is one short line at the foot of its block (`done`); a block with nothing is not drawn.
 */
export interface HomePart { key: string; node: ReactNode; /** a table that needs the whole row */ wide?: boolean; /** how many are pending: shown on the folded heading on a phone */ n?: number; /** set when nothing is pending: the line shown in place of the card */ done?: { text: string; note?: string; to?: string } | null }

const FOLD_KEY = 'kl-home-open'
const readOpen = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[] } catch { return [] } }

/** Phone only (Siddharth, 23 Dec: Home was six screens long): a block starts folded under its heading, with its pending count on it, and stays the
 *  way the person left it on that phone. From a tablet up everything is open, as before. */
function useFold(id: string) {
  const [open, setOpen] = useState(() => readOpen().includes(id))
  const toggle = () => setOpen((was) => {
    try { localStorage.setItem(FOLD_KEY, JSON.stringify([...readOpen().filter((k) => k !== id), ...(was ? [] : [id])])) } catch { /* private mode: it just is not remembered */ }
    return !was
  })
  return { open, toggle }
}

function FoldHead({ id, title, n, open, toggle }: { id: string; title: string; n?: number; open: boolean; toggle: () => void }) {
  return (
    <button type="button" className="sd-fold md:hidden" aria-expanded={open} aria-controls={`home-body-${id}`} onClick={toggle}>
      <span className="min-w-0 flex-1 text-left">{title}</span>
      {!!n && <span className="rkc-pill rkc-count">{n}</span>}
      <ChevronDown size={18} aria-hidden="true" className={`shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  )
}

/** Cards that have no heading on a computer, folded under one on a phone. */
export function PhoneFold({ id, title, n, children }: { id: string; title: string; n?: number; children: ReactNode }) {
  const { open, toggle } = useFold(id)
  return (
    <div className="min-w-0">
      <FoldHead id={id} title={title} n={n} open={open} toggle={toggle} />
      <div id={`home-body-${id}`} className={open ? 'max-md:pt-3' : 'max-md:hidden'}>{children}</div>
    </div>
  )
}

export function HomeSection({ id, title, note, parts }: { id: string; title: string; note?: string; parts: (HomePart | false | null | undefined)[] }) {
  const { open: shown, toggle } = useFold(id)
  const rks = useCompanyKind() === 'rks' // F185: at RKS a card ends after its last row instead of stretching to its neighbour
  const all = parts.filter((p): p is HomePart => !!p)
  if (!all.length) return null
  const open = all.filter((p) => !p.done)
  const done = all.filter((p) => p.done)
  const narrow = open.filter((p) => !p.wide).length
  const cols = narrow <= 1 ? 'grid-cols-1' : narrow === 2 || narrow === 4 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
  return (
    <section aria-labelledby={`home-sec-${id}`} data-testid={`home-sec-${id}`} className="min-w-0">
      <FoldHead id={id} title={title} n={open.reduce((t, p) => t + (p.n ?? 0), 0)} open={shown} toggle={toggle} />
      <div className="mb-2 mt-2 flex flex-wrap items-baseline gap-x-2 px-1 max-md:hidden">
        <h2 id={`home-sec-${id}`} className="text-[15px] font-bold text-text">{title}</h2>
        {note && <span className="text-[12.5px] text-text-muted">{note}</span>}
      </div>
      <div id={`home-body-${id}`} className={shown ? 'max-md:pt-3' : 'max-md:hidden'}>
      {open.length > 0 && <div className={`m-stagger grid gap-3 ${rks ? 'items-start' : ''} ${cols}`}>{open.map((p) => <div key={p.key} className={`flex min-w-0 flex-col gap-3 ${p.wide ? 'col-span-full' : ''}`}>{p.node}</div>)}</div>}
      {done.length > 0 && (
        <ul className={`flex flex-wrap gap-x-5 gap-y-1 px-1 text-[13px] text-text-muted ${open.length ? 'mt-2.5' : ''}`}>
          {done.map((p) => (
            <li key={p.key} className="flex min-w-0 items-start gap-1.5">
              <Check size={15} strokeWidth={2.5} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" />
              <span className="min-w-0">{p.done!.to ? <Link to={p.done!.to} className="hover:underline">{p.done!.text}</Link> : p.done!.text}{p.done!.note ? ` · ${p.done!.note}` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      </div>
    </section>
  )
}
