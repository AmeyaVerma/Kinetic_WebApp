import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { nvDest, type DestPart, type NvDest } from '../../lib/klDestBoxes'
import { readKlBoxesTogether } from '../../lib/klBoxesTogether'
import { useOpsRole } from '../ops/role'

type Part = { key: string; label: string; value: number; tone: 'a' | 'b' | 'danger' | 'muted' | 'ok'; to?: string }

/** Whether this login may read the NVOCC containers at all: the same rule as the database (kl_mnr_boxes). undefined until the ticks are read. */
export function useMayReadNvBoxes(): boolean | undefined {
  const { admin } = useOpsRole(), access = useAccess()
  if (admin) return true
  if (!access.loaded) return undefined
  return access.any((k) => k === 'kbookings.nvocc_list.view' || k === 'kb.shipment.view' || k === 'kb.overview.view' || k === 'kl.dnd.view')
}

/** The NVOCC half of "Containers at destination". undefined while it loads; null when this login may not read the boxes or they could not be read. */
export function useNvDest(on: boolean): NvDest | null | undefined {
  const may = useMayReadNvBoxes()
  const [got, setGot] = useState<NvDest | null | undefined>(undefined)
  useEffect(() => {
    if (!on || !may) return
    let live = true
    void readKlBoxesTogether().then((r) => { if (live) setGot(r.rows ? nvDest(r.rows) : null) }, () => { if (live) setGot(null) })
    return () => { live = false }
  }, [on, may])
  return !on || may === false ? null : may === undefined ? undefined : got
}

const Bar = ({ parts }: { parts: Part[] }) => {
  const total = parts.reduce((t, p) => t + Math.max(0, p.value), 0)
  return <div className="rkc-split" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
    {total > 0 && parts.filter((p) => p.value > 0).map((p) => <span key={p.key} className={`rkc-seg rkc-seg-${p.tone}`} style={{ width: `${Math.max(1.5, (p.value / total) * 100)}%` }} />)}
  </div>
}
const Num = ({ p, what }: { p: Part | undefined; what: string }) => {
  const b = <b className="font-semibold tabular-nums">{p?.value ?? 0}</b>
  return p?.to ? <Link to={p.to} className="rkc-legend-row justify-end" aria-label={`${p.label}, ${what}: ${p.value}`}>{b}</Link> : b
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
      <table className="mt-3 w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <th scope="col" className="p-0 pb-1 text-left"><span className="sr-only">Group</span></th>
            <th scope="col" className="ops-cap w-24 p-0 pb-1 text-right font-normal">NVOCC boxes</th>
            <th scope="col" className="ops-cap w-32 p-0 pb-1 text-right font-normal">Freight containers</th>
          </tr>
        </thead>
        <tbody>
          {nv.parts.map((p) => (
            <tr key={p.key}>
              <th scope="row" className="p-0 py-1 text-left font-normal"><span className="rkc-legend-row"><span className={`rkc-swatch rkc-seg-${p.tone}`} aria-hidden="true" /><span className="min-w-0 truncate">{p.label}</span></span></th>
              <td className="p-0 py-1 text-right"><Num p={p} what="NVOCC boxes" /></td>
              <td className="p-0 py-1 text-right"><Num p={ff(p.key)} what="freight containers" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {nv.noFree > 0 && <p className="rkc-note">{nv.noFree} NVOCC {nv.noFree === 1 ? 'box' : 'boxes'} here with free days not set, so {nv.noFree === 1 ? 'its' : 'their'} last day cannot be counted.</p>}
      {note ? <p className="rkc-note">{note}</p> : null}
    </div>
  )
}
