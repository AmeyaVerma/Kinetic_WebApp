import { useState } from 'react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Chip, Note, Select, Table, Td, Tr } from '../../../components/cfs/ui'
import { fmtDate } from '../../../lib/cfs/core'
import { isoSize, readEdiTable, readEdiText } from '../../../lib/cfs/edi'
import { fromBl, fromEdi, sizeWord, type JoRead } from '../../../lib/cfs/joRead'
import { isoCheck } from './containers'

/** Reads a BL (PDF, scan or photo, with the RKS BL reader) or an EDI / IGM / Excel container list. Nothing is saved here. */
export async function readPaper(file: File, kind: 'BL' | 'EDI', onProgress?: (m: string) => void): Promise<JoRead> {
  if (kind === 'EDI') {
    if (/\.xlsx?$/i.test(file.name)) return fromEdi(readEdiTable(await (await import('../../../lib/spreadsheet')).readStatement(file)))
    if (/\.pdf$/i.test(file.name)) return fromEdi(readEdiText((await (await import('../../../lib/blReader')).pdfLines(await file.arrayBuffer())).map((l) => l.text).join('\n')))
    return fromEdi(readEdiText(await file.text()))
  }
  const { pdfLines, pdfPages, ocrLines } = await import('../../../lib/blReader'); const { parseBl, blDate } = await import('../../../lib/blParse')
  const isPdf = file.type.includes('pdf') || /\.pdf$/i.test(file.name)
  let lines = isPdf ? await pdfLines(await file.arrayBuffer()) : []; let ocr = false
  if (lines.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0) < 40) { ocr = true; onProgress?.('Reading the scan, this can take a minute…'); lines = await ocrLines(isPdf ? await pdfPages(await file.arrayBuffer()) : [file], onProgress) }
  return fromBl({ ...parseBl(lines).read, _method: ocr ? 'ocr' : 'text' }, (t) => isoSize(t), blDate)
}

/** What was found, to be checked and ticked before it is put on the job order. */
export function ReadPaperModal({ r, sizes, onClose, onUse }: { r: JoRead; sizes: string[]; onClose: () => void; onUse: (r: JoRead, blIs: 'hbl' | 'mbl') => void }) {
  const [off, setOff] = useState<Record<string, boolean>>({}); const [blIs, setBlIs] = useState<'hbl' | 'mbl'>(r.from === 'BL' ? 'hbl' : 'mbl')
  const facts = ([['bl', 'BL number', r.bl], ['bl_date', 'BL date', fmtDate(r.bl_date)], ['vessel', 'Vessel and voyage', [r.vessel, r.voyage].filter(Boolean).join(' ')], ['igm_no', 'IGM', r.igm_no], ['shipper', 'Shipper', r.shipper], ['consignee', 'Consignee', r.consignee], ['pol', 'Port of loading', r.pol], ['cargo', 'Cargo', r.cargo], ['packages', 'Packages', r.packages], ['weight', 'Gross weight, kg', r.weight]] as [string, string, string | number | null][]).filter(([, , v]) => v)
  const boxes = r.boxes.filter((b) => !off[b.container_no])
  const use = () => {
    const x = { ...r, boxes }
    for (const k of Object.keys(off).filter((o) => off[o])) if (k in x && k !== 'boxes') { (x as unknown as Record<string, unknown>)[k] = null; if (k === 'vessel') x.voyage = null }
    onUse(x, blIs)
  }
  const tick = (k: string) => <input type="checkbox" aria-label={`Use ${k}`} className="accent-[var(--acc)]" checked={!off[k]} onChange={(e) => setOff({ ...off, [k]: !e.target.checked })} />
  return (
    <Modal open wide onClose={onClose} title={`Read from the ${r.from === 'BL' ? 'BL' : 'EDI file'}`} subtitle="Check it, untick what is wrong, then use it. Boxes you typed already stay as they are." footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Do not use</Button><Button disabled={!facts.length && !r.boxes.length} onClick={use}>Use {boxes.length} container{boxes.length === 1 ? '' : 's'}</Button></div>}>
      {!r.boxes.length && <Note tone="amber">No container number was found in this file. Type or paste them in the list.</Note>}
      {r.repeated.length > 0 && <Note tone="amber">Listed more than once in the file, taken once: {r.repeated.join(', ')}.</Note>}
      {r.how === 'scan' && <Note tone="amber">This was a scan. Check every number against the paper.</Note>}
      {facts.length > 0 && <ul className="mb-4 grid gap-x-6 gap-y-2 text-[13.5px] sm:grid-cols-2">{facts.map(([k, l, v]) => <li key={k} className="flex items-start gap-2">{tick(k)}<span className="min-w-0"><span className="block text-[12px] text-mut">{l}</span><span className="break-words text-ink">{v}</span>
        {k === 'bl' && <Select className="mt-1 max-w-[120px]" aria-label="Which BL" value={blIs} onChange={(e) => setBlIs(e.target.value as 'hbl' | 'mbl')}><option value="hbl">HBL</option><option value="mbl">MBL</option></Select>}</span></li>)}</ul>}
      {r.boxes.length > 0 && <Table head={['', 'Container', 'Size', 'Seal', 'Weight kg', 'Packages', '']}>{r.boxes.map((b) => { const bad = isoCheck(b.container_no); return (
        <Tr key={b.container_no}><Td>{tick(b.container_no)}</Td><Td mono>{b.container_no}</Td><Td>{sizeWord(b, sizes) || <span className="text-mut">pick after</span>}</Td><Td>{b.seal_no}</Td><Td right>{b.weight ?? ''}</Td><Td right>{b.packages ?? ''}</Td><Td>{bad && <Chip tone="amber">{bad}</Chip>}</Td></Tr>) })}</Table>}
    </Modal>
  )
}
