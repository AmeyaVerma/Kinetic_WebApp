import { useMemo, useState } from 'react'
import { BlPop } from './parts'
import { Words } from './SiCard'
import { fillFromSi, wordsAgainst, type SiFilled, type SiItem } from '../../../lib/siRead'

/** Where most words are the same, the ones that are not stand out; a text that is new altogether is plain. */
function Line({ a, b }: { a: string; b: string }) { const w = wordsAgainst(a, b); return w.filter((x) => x.other).length * 2 < w.length ? <Words a={a} b={b} /> : <>{a}</> }

/** All the customer's details the SI would put on the BL, each beside what the BL says now. What is not ticked stays as it is; what stays for a person is named under them. */
export function SiFillPop({ name, fill, left, onPut, onClose }: { name: string; fill: (skip: ReadonlySet<string>) => ReturnType<typeof fillFromSi> | null; /** what differs or was not read */ left: SiItem[]; onPut: (f: SiFilled) => void; onClose: () => void }) {
  const [skip, setSkip] = useState<ReadonlySet<string>>(new Set())
  const all = useMemo(() => fill(new Set())?.rows ?? [], [fill]), now = useMemo(() => fill(skip), [fill, skip])
  const flip = (k: string) => setSkip((s) => { const n = new Set(s); if (!n.delete(k)) n.add(k); return n })
  const taken = new Set(all.map((r) => r.key)), box = all.some((r) => r.key === 'boxes')
  // a container whose weight is taken can still have a seal that differs, so it is named all the same when its seal does
  const other = left.filter((i) => !taken.has(i.key) && !(box && i.key.startsWith('box:') && i.state === 'differs' && !/seal|Not on the SI/.test(i.si) && i.bl)), n = now?.rows.length ?? 0
  const lines = (t: string) => t.split('\n').filter((l) => l.trim())
  return (
    <BlPop open wide onClose={onClose} title="Fill the BL from the SI" subtitle={name} footer={<>
      <button type="button" className="blm-btn" onClick={onClose}>Not now</button>
      <button type="button" className="blm-btn is-main" data-first disabled={!n} onClick={() => now && onPut(now)}>{n ? `Put ${n} on the BL` : 'Nothing is ticked'}</button></>}>
      <p className="mb-3 text-[13.5px] text-text-2">Our clauses, free days, vessel, ports and BL number stay as they are.</p>
      <ul className="divide-y divide-border border-y border-border" data-testid="si-fill">
        {all.map((r) => (
          <li key={r.key} data-fill={r.key}>
            <label className="grid cursor-pointer grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 py-3 text-[13.5px] md:grid-cols-[1.25rem_9.5rem_minmax(0,1fr)_minmax(0,1fr)]">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={!skip.has(r.key)} onChange={() => flip(r.key)} />
              <span className="font-semibold text-text">{r.name}</span>
              <span className="min-w-0 break-words text-text max-md:col-start-2"><b className="block text-[12px] font-semibold text-text-muted">From the SI</b>{lines(r.si).map((l, i) => <span key={i} className="block"><Line a={l} b={r.now} /></span>)}</span>
              <span className="min-w-0 break-words text-text-muted max-md:col-start-2"><b className="block text-[12px] font-semibold">On the BL now</b>{lines(r.now).length ? lines(r.now).map((l, i) => <span key={i} className="block">{l}</span>) : 'Empty'}</span>
            </label>
          </li>))}
      </ul>
      {other.length > 0 && <p className="mt-3 text-[13.5px] text-text-2"><b className="font-semibold text-text">Not filled, please look:</b> {other.map((i) => i.name).join(', ')}.</p>}
    </BlPop>
  )
}
