import type { DocFile } from './ffDocs'
import type { DocKind } from './docSpec'
import type { FfShipment } from './types'

/** Why a freight document cannot be made yet, in one line, or null when it can. The Documents tab and the Lifecycle ask the same rule. `sellIn`: is there a sell rate in USD (null = not asked)? */
export function docNotReady(kind: DocKind | undefined, f: FfShipment, files: DocFile[], sellIn: boolean | null, certRule: boolean): string | null {
  const have = (k: string) => files.some((x) => x.slot === k && x.status !== 'Superseded')
  const need = kind === 'CAN' ? [!have('MBL') && 'MBL', !have('HBL') && 'HBL', !f.podEta && 'POD ETA', !f.destination && 'POD']
    : kind === 'FREIGHT_CERT' ? [!(f.hblNo || f.mblNo) && 'MBL or HBL no.', !(f.numberOfContainers ?? 0) && 'at least one container', certRule && sellIn === false && 'the sell rate in USD (an Admin enters it)']
    : []
  const list = need.filter(Boolean)
  return list.length ? `Generate opens once these are in: ${list.join(', ')}.` : null
}
