import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { DestPart, NvDest } from '../../lib/klDestBoxes'

type Part = { key: string; label: string; value: number; tone: 'a' | 'b' | 'danger' | 'muted' | 'ok'; to?: string }

const Bar = ({ parts }: { parts: Part[] }) => {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0)
  return <div className="rkc-split" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
    {total > 0 && parts.filter((p) => p.value > 0).map((p) => <span key={p.key} className={`rkc-seg rkc-seg-${p.tone}`} style={{ width: `${Math.max(1.5, (p.value / total) * 100)}%` }} />)}
  </div>
}
const Num = ({ p, what }: { p: Part | undefined; what: string }) => {
  const b = <b className="font-semibold tabular-nums">{p?.value ?? 0}</b>
  return p?.to ? <Link to={p.to} className="rkc-legend-row justify-end" aria-label={`${p.label}, ${what}: ${p.value}`}>{b}</Link> : <span className="rkc-legend-row justify-end">{b}</span>
}

/**
 * Kinetic Home, "Containers at destination" (Siddharth, 2 Jan 2027: "Add NVOCC boxes"): our NVOCC boxes and the freight containers side by side in the
 * same four groups, a bar for each kind. Every figure opens its own list: MNR tracking for NVOCC, the freight jobs list for freight.
 */
export function KlDestBoxes({ nv, freight, note }: { nv: NvDest | undefined; freight: Part[] | undefined; note?: ReactNode }) {
  if (!nv || !freight) return <div className="rkc-pad"><span className="shimmer block h-4 rounded-full" aria-busy="true" /></div>
  const ff = (k: DestPart['key']) => freight.find((p) => p.key === k)
  return (
    <div className="rkc-pad" data-testid="kl-dest-boxes">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
        <span className="ops-cap">NVOCC</span><Bar parts={nv.parts} />
        <span className="ops-cap">Freight</span><Bar parts={freight} />
      </div>
      {/* a grid, not a table: the app's table rules (phone scrolling, row bands) are for lists and would bend this card */}
      <div role="table" aria-label="Containers at destination, by free days" className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-5 gap-y-2 text-[13px]">
        <div role="row" className="contents">
          <span role="columnheader" aria-label="Group" />
          <span role="columnheader" className="ops-cap text-right">NVOCC boxes</span>
          <span role="columnheader" className="ops-cap text-right">Freight containers</span>
        </div>
        {nv.parts.map((p) => (
          <div role="row" className="contents" key={p.key}>
            <span role="rowheader" className="rkc-legend-row min-w-0"><span className={`rkc-swatch rkc-seg-${p.tone}`} aria-hidden="true" /><span className="min-w-0 truncate">{p.label}</span></span>
            <span role="cell" className="text-right"><Num p={p} what="NVOCC boxes" /></span>
            <span role="cell" className="text-right"><Num p={ff(p.key)} what="freight containers" /></span>
          </div>
        ))}
      </div>
      {nv.noFree > 0 && <p className="rkc-note">{nv.noFree} NVOCC {nv.noFree === 1 ? 'box' : 'boxes'} here with free days not set, so {nv.noFree === 1 ? 'its' : 'their'} last day cannot be counted.</p>}
      {note ? <p className="rkc-note">{note}</p> : null}
    </div>
  )
}
