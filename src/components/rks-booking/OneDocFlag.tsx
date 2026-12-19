import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { oneDocText, type OneDocBox } from '../../lib/blPair'
import { oneDocContainers, type OneDocResult } from '../../lib/blOneDoc'

/**
 * 19 Dec (Ameya: "if a container is just on one bl Flag it"): a container number printed on the HBL or the MBL (or SI) but not on both is
 * not added to Container info. This flag says which document it is on and which it is missing from.
 */
export function OneDocFlag({ boxes, have }: { boxes: OneDocBox[]; have: string[] }) {
  if (!boxes.length) return null
  return (
    <div className="space-y-1 rounded-btn border border-accent-coral/50 bg-accent-coral/10 px-3 py-2 text-[12.5px] text-accent-coral" data-testid="bl-one-doc-flag">
      <p className="font-semibold">{boxes.length === 1 ? '1 container is' : `${boxes.length} containers are`} on one BL only. Only containers on both are added to Container info.</p>
      <ul className="space-y-0.5">
        {boxes.map((b) => <li key={`${b.on}:${b.no}`} className="flex items-start gap-2"><AlertTriangle size={13} className="mt-0.5 shrink-0" /><span>{oneDocText(b, have.includes(b.no))}.</span></li>)}
      </ul>
    </div>
  )
}

/** The same flag where only the booking id is at hand (Container info): reads the latest HBL and MBL (or SI) reads itself. */
export function OneDocFlagFor({ ffId, refresh }: { ffId: string | undefined; refresh?: unknown }) {
  const [r, setR] = useState<OneDocResult | null>(null)
  useEffect(() => {
    let gone = false
    if (ffId) void oneDocContainers(ffId).then((x) => { if (!gone) setR(x) }).catch(() => { if (!gone) setR(null) })
    return () => { gone = true }
  }, [ffId, refresh])
  return r ? <OneDocFlag boxes={r.boxes} have={r.have} /> : null
}
