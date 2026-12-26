import { useState } from 'react'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../ui/DialogFocus'
import { Act, DirSeg, Say } from './bits'
import { loadSheet, portName, type Dir, type LcPort, type LcSheet } from '../../lib/localCharges'

/** Copies what is missing here from another port or the other direction. Nothing is saved until Save rates is pressed. */
export function CopyPort({ ports, here, onClose, onCopy }: { ports: LcPort[]; here: { id: string; dir: Dir }; onClose: () => void; onCopy: (s: LcSheet) => void }) {
  const [dir, setDir] = useState<Dir>(here.dir); const [bad, setBad] = useState('')
  const can = ports.filter((p) => !(p.id === here.id && dir === here.dir) && (dir === 'Export' ? p.export : p.import) > 0)
  const [port, setPort] = useState('')
  const pick = can.some((p) => p.id === port) ? port : can[0]?.id ?? ''
  const go = async () => { try { onCopy(await loadSheet(pick, dir)) } catch (e) { setBad((e as Error).message) } }
  return (
    <Modal open onClose={onClose} title="Copy from another port" subtitle="Rates already typed here stay; only what is missing is copied." footer={<><Act onClick={onClose}>Cancel</Act><Act main disabled={!pick} why="No port has rates to copy yet" onClick={go}>Copy</Act></>}>
      <div className="lc-dialog space-y-3"><DialogFocus /><DirSeg dir={dir} onChange={setDir} />
        {can.length ? <label className="block text-[14px] text-text">Port<select className="lc-input mt-1 block w-full" value={pick} onChange={(e) => setPort(e.target.value)}>{can.map((p) => <option key={p.id} value={p.id}>{portName(p.name)}</option>)}</select></label>
          : <p className="text-[14px] text-text">No other port has {dir.toLowerCase()} rates yet.</p>}
        {bad && <Say bad>{bad}</Say>}</div>
    </Modal>
  )
}
