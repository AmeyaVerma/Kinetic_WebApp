import { useState } from 'react'
import { Button } from '../../../components/ui/Button'
import { Modal } from '../../../components/ui/Modal'
import { Chip, Input, Note, Select, Table, Td, Tr } from '../../../components/cfs/ui'
import { fmtDate } from '../../../lib/cfs/core'
import { isoSize, readEdiTable, readEdiText } from '../../../lib/cfs/edi'
import { blSlot, codeOf, doubt, fromBl, fromEdi, pickBl, sizeWord, type JoRead, type OnJob } from '../../../lib/cfs/joRead'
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

type ModalProps = { r: JoRead; sizes: string[]; job: OnJob; onClose: () => void; onUse: (r: JoRead, blIs: 'hbl' | 'mbl') => void }

/** A Customs file may hold a whole vessel (31 BLs for 20 CFSs in Sandesh's sample): one BL is picked, ours are on top; its boxes then go on at once. */
export function ReadPaperModal(p: ModalProps) {
  const [at, setAt] = useState<number | null>(null); const [q, setQ] = useState(''); const { r, job } = p; const { cfs, mine } = job
  if (!r.bls || at !== null) return <OneBl key={at ?? 'one'} {...p} r={r.bls && at !== null ? pickBl(r, r.bls[at]) : r} onBack={r.bls ? () => setAt(null) : undefined} />
  const all = r.bls.map((b, i) => ({ b, i, ours: codeOf(cfs, b.cfs_code) })); const noCode = cfs.filter((c) => !c.edi_code).map((c) => c.code)
  const rank = (x: (typeof all)[number]) => (x.ours && x.ours === mine ? 0 : x.ours ? 1 : 2)
  const shown = all.filter(({ b }) => !q || `${b.bl} ${b.consignee ?? ''} ${b.cfs_code ?? ''} ${b.boxes.map((c) => c.container_no).join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => rank(a) - rank(b) || a.i - b.i)
  const n = all.filter((x) => x.ours).length
  const pick = (i: number) => { const x = pickBl(r, r.bls![i]); if (doubt(x, job)) setAt(i); else p.onUse(x, blSlot(x, job)) }
  return (
    <Modal open wide onClose={p.onClose} title={`${r.bls.length} BLs in this file`} subtitle="One job order is one BL. Pick the BL; only its boxes come in." footer={<Button variant="secondary" onClick={p.onClose}>Do not use</Button>}>
      <Note tone={n ? 'blue' : 'amber'}>{n ? `${n} of them ${n === 1 ? 'goes' : 'go'} to your CFS by the customs code; they are on top.` : 'None of them carries the customs code of one of your CFSs.'}{noCode.length ? ` ${noCode.join(', ')} has no EDI / IGM code in Settings, CFS partners, so its BLs cannot be marked.` : ''}</Note>
      <Input className="my-3 max-w-[320px]" placeholder="BL, consignee, container or CFS code" value={q} onChange={(e) => setQ(e.target.value)} />
      <Table head={['BL', 'Date', 'Consignee', 'CFS', 'Boxes', '']} empty="No BL matches.">{shown.map(({ b, i, ours }) => (
        <Tr key={i}><Td bold>{b.bl}</Td><Td>{fmtDate(b.bl_date)}</Td><Td className="whitespace-normal">{b.consignee}</Td><Td>{ours ? <Chip tone="green">{ours}</Chip> : <span className="text-mut">{b.cfs_code}</span>}</Td><Td right>{b.boxes.length}</Td><Td><Button size="sm" variant={ours ? 'primary' : 'secondary'} onClick={() => pick(i)}>Pick</Button></Td></Tr>))}</Table>
    </Modal>
  )
}

/** Only when the file may be the wrong one: what was found, to be checked and ticked before it is put on the job order. */
function OneBl({ r, sizes, job, onClose, onUse, onBack }: ModalProps & { onBack?: () => void }) {
  const ours = codeOf(job.cfs, r.cfs_code); const why = doubt(r, job)
  const [off, setOff] = useState<Record<string, boolean>>({}); const [blIs, setBlIs] = useState<'hbl' | 'mbl'>(blSlot(r, job))
  const facts = ([['bl', 'BL number', r.bl], ['bl_date', 'BL date', fmtDate(r.bl_date)], ['vessel', 'Vessel and voyage', [r.vessel, r.voyage].filter(Boolean).join(' ')], ['imo', 'Vessel IMO number (the file has no name)', r.vessel ? null : r.imo], ['cfs_code', 'CFS in the file', r.cfs_code ? `${r.cfs_code}${ours ? ` (${ours})` : ''}` : null], ['igm_no', 'IGM', r.igm_no], ['item_no', 'Item number', r.item_no], ['shipper', 'Shipper', r.shipper], ['consignee', 'Consignee', r.consignee], ['pol', 'Port of loading', r.pol], ['cargo', 'Cargo', r.cargo], ['packages', 'Packages', r.packages], ['weight', 'Gross weight, kg', r.weight]] as [string, string, string | number | null][]).filter(([, , v]) => v)
  const boxes = r.boxes.filter((b) => !off[b.container_no])
  const use = () => {
    const x = { ...r, boxes }
    for (const k of Object.keys(off).filter((o) => off[o])) if (k in x && k !== 'boxes') { (x as unknown as Record<string, unknown>)[k] = null; if (k === 'vessel') x.voyage = null }
    onUse(x, blIs)
  }
  const tick = (k: string) => <input type="checkbox" aria-label={`Use ${k}`} className="accent-[var(--acc)]" checked={!off[k]} onChange={(e) => setOff({ ...off, [k]: !e.target.checked })} />
  return (
    <Modal open wide onClose={onClose} title={`Read from the ${r.from === 'BL' ? 'BL' : 'EDI file'}`} subtitle="Check it, untick what is wrong, then use it. Boxes you typed already stay as they are." footer={<div className="flex gap-2">{onBack && <Button variant="secondary" onClick={onBack}>Another BL</Button>}<Button variant="secondary" onClick={onClose}>Do not use</Button><Button disabled={!facts.length && !r.boxes.length} onClick={use}>Use {boxes.length} container{boxes.length === 1 ? '' : 's'}</Button></div>}>
      {why && <Note tone="red">{why} Check before you use it.</Note>}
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
