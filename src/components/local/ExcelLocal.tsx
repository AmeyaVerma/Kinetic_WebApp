import { useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Modal } from '../ui/Modal'
import { DialogFocus } from '../ui/DialogFocus'
import { DateInput } from '../ui/DateInput'
import { toastOk } from '../ui/Toast'
import { useCompanyKind, BRAND } from '../../lib/company'
import { downloadBlob, readWorkbook, writeWorkbook } from '../../lib/xlsxBook'
import { logExport } from '../../lib/exportLog'
import { fmtDate } from '../../lib/dates'
import { Act, Say } from './bits'
import { useLcLists } from './RateEdit'
import { loadSheet, readBook, saveMany, toBook, todayIst, type Dir, type ImportRead, type LcPort } from '../../lib/localCharges'

/** Standard rates out to Excel and back. A file is first shown as the changes it would make; nothing is saved before "Save these changes". */
export function ExcelLocal({ ports, onClose, onSaved }: { ports: LcPort[]; onClose: () => void; onSaved: () => void }) {
  const lists = useLcLists(); const kind = useCompanyKind()
  const file = useRef<HTMLInputElement>(null)
  const [read, setRead] = useState<ImportRead | null>(null); const [name, setName] = useState(''); const [from, setFrom] = useState(todayIst()); const [bad, setBad] = useState('')
  const last = useRef<File | null>(null)
  const sheets = (day?: string) => Promise.all(ports.flatMap((p) => (['Export', 'Import'] as Dir[]).map((d) => loadSheet(p.id, d, null, day))))
  const down = async () => {
    setBad('')
    try { const all = await sheets(); downloadBlob(await writeWorkbook(toBook(all, ports, lists.types)), `Local charges ${BRAND[kind].short} ${fmtDate(todayIst()).replace(/\//g, '-')}.xlsx`); logExport('xlsx', 'Local charges, standard rates') } catch (e) { setBad((e as Error).message) }
  }
  const look = async (f: File, day: string) => {
    setBad(''); setRead(null); last.current = f; setName(f.name)
    try { const [book, all] = await Promise.all([readWorkbook(f), sheets(day)]); setRead(readBook(book, ports, lists.types, all, lists.currencies, lists.items, kind === 'rks')) }
    catch (e) { setBad(/not an xlsx|zip/i.test((e as Error).message) ? 'This is not an Excel file (.xlsx).' : (e as Error).message) }
  }
  const save = async () => { if (!read) return; setBad(''); try { const n = await saveMany(read.saves(from)); toastOk(`${n} charge${n === 1 ? '' : 's'} saved from ${fmtDate(from)}.`); onSaved() } catch (e) { setBad((e as Error).message); throw e } }
  return (
    <Modal open wide onClose={onClose} title="Excel" subtitle="Standard rates of all our ports in one sheet"
      footer={<><Act onClick={onClose}>Close</Act>{read && <Act main id="lc-import-save" disabled={!read.changes.length || !from} why={from ? 'The file changes nothing' : 'Choose the start date'} onClick={save}>Save these changes</Act>}</>}>
      <div className="lc-dialog space-y-4"><DialogFocus />
        <div className="flex flex-wrap gap-2"><Act id="lc-excel-down" onClick={down}>Download Excel</Act><Act onClick={() => file.current?.click()}>Upload Excel</Act>
          <input ref={file} type="file" accept=".xlsx" tabIndex={-1} className="hidden" aria-label="Excel file with local charges" data-testid="lc-excel-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void look(f, from) }} /></div>
        <p className="text-[14px] text-text-muted">Fill the downloaded sheet and upload it. An empty box in the file leaves that rate as it is.</p>
        {bad && <Say bad>{bad}</Say>}
        {read && <>
          <div className="flex flex-wrap items-end gap-3"><div className="text-[13px] text-text-muted"><span className="mb-1 block">The new rates start on</span><DateInput value={from} onChange={(d) => { setFrom(d); if (d && last.current) void look(last.current, d) }} aria-label="The new rates start on" /></div>
            <p role="status" className="pb-2 text-[14px] text-text" data-testid="lc-import-sum"><b>{name}</b>: {read.changes.length} rate{read.changes.length === 1 ? '' : 's'} to change, {read.same} the same{read.problems.length ? `, ${read.problems.length} left out` : ''}. Nothing is saved yet.</p></div>
          {read.problems.length > 0 && <ul className="list-disc space-y-1 rounded-btn border border-danger/40 py-2 pl-7 pr-3 text-[14px] text-text" data-testid="lc-import-bad">{read.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {read.changes.some((c) => c.far) && <p role="status" data-testid="lc-import-far" className="rounded-btn border border-border bg-was px-3 py-2 text-[14px] text-[color:var(--note-amber)]">{read.changes.filter((c) => c.far).length} new rate{read.changes.filter((c) => c.far).length === 1 ? ' is' : 's are'} far from the old one (marked below). Check before you save.</p>}
          {read.changes.length > 0 && <div className="overflow-x-auto"><table className="lc-table" data-testid="lc-import"><thead><tr><th scope="col">Port</th><th scope="col">Charge</th><th scope="col">For</th><th scope="col" className="r">Now</th><th scope="col" className="r">New</th></tr></thead>
            <tbody>{read.changes.map((c, i) => <tr key={i}><td>{c.port}, {c.dir.toLowerCase()}</td><td className="font-semibold">{c.charge}{c.isNew && <span className="ml-2 text-[12px] font-semibold text-inf">New</span>}</td><td>{c.what}</td><td className="r text-text-muted">{c.was || 'No rate'}</td><td className="r font-semibold"><ArrowRight size={13} className="mr-1 inline text-text-muted" aria-hidden="true" />{c.now}{c.far && <span className="ml-2 rounded-badge bg-was px-2 py-px text-[12px] font-semibold text-[color:var(--note-amber)]">Check</span>}</td></tr>)}</tbody></table></div>}
        </>}
      </div>
    </Modal>
  )
}
