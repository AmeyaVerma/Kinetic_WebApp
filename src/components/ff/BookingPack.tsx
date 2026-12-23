import { useState } from 'react'
import { Package } from 'lucide-react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { fileTitle, slotLabel, type DocFile } from '../../lib/ffDocs'
import { logExport } from '../../lib/exportLog'

/** Slots that show our buy rates. They stay out of the pack for everyone except Admin, who may untick any file before download. */
const BUY_SLOTS = new Set(['LINE_FREIGHT_INV', 'LINE_LOCAL_INV'])
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').trim()
const extOf = (n: string) => (n.split('.').pop() ?? '').toLowerCase()

/**
 * A11 (10 Dec spec): "Booking pack". One zip of every document, or one merged PDF. Order is the Documents tab's; each file is named
 * "<booking no> - <document type>". The merged PDF takes PDFs and pictures; Excel and Word go only into the zip and the pack lists them.
 * Files are read with the person's own session, so a person gets only what they may already open; buy-rate invoices are left out unless
 * the person is Admin, and the pack says what was left out. Built in the browser with free libraries (JSZip, pdf-lib), no paid service.
 */
export function BookingPack({ files, order, bookingRef, bookingType, isAdmin }: { files: DocFile[]; order: string[]; bookingRef: string; bookingType: string | null; isAdmin: boolean }) {
  const [open, setOpen] = useState(false)
  const [off, setOff] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')

  const all = order.flatMap((slot) => files.filter((f) => f.slot === slot && f.status !== 'Superseded').sort((a, b) => a.version - b.version)) // every file of a document, first uploaded first
  const leftOut = all.filter((f) => !isAdmin && BUY_SLOTS.has(f.slot))
  const offered = all.filter((f) => isAdmin || !BUY_SLOTS.has(f.slot))
  const picked = offered.filter((f) => !off[f.id])
  // "DO", or "DO 1", "DO 2" when the document holds several files
  const labelOf = (f: DocFile) => { const same = all.filter((x) => x.slot === f.slot); return `${slotLabel(f.slot, bookingType)}${same.length > 1 ? ` ${same.indexOf(f) + 1}` : ''}` }
  const nameOf = (f: DocFile) => `${safe(bookingRef)} - ${safe(labelOf(f))}.${extOf(f.file_name) || 'pdf'}`

  const fetchAll = async () => {
    const got: { f: DocFile; blob: Blob }[] = []
    const failed: string[] = []
    for (const f of picked) {
      const { data, error } = await supabase.storage.from('ff-doc-files').download(f.storage_path)
      if (error || !data) failed.push(labelOf(f)); else got.push({ f, blob: data })
    }
    return { got, failed }
  }
  const finish = (blob: Blob, name: string, extra: string[]) => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    setNote(extra.join(' '))
  }
  const zip = async () => {
    setBusy('zip'); setNote('')
    try {
      const { got, failed } = await fetchAll()
      const { default: JSZip } = await import('jszip')
      const z = new JSZip()
      const used = new Set<string>()
      for (const { f, blob } of got) { let n = nameOf(f); while (used.has(n)) n = n.replace(/(\.[^.]+)$/, ' (2)$1'); used.add(n); z.file(n, blob) }
      const out = await z.generateAsync({ type: 'blob' })
      logExport('pdf', `${bookingRef} booking pack (zip)`)
      finish(out, `${safe(bookingRef)} - Booking pack.zip`, [`Zip made with ${got.length} file${got.length === 1 ? '' : 's'}.`, failed.length ? `Could not read: ${failed.join(', ')}.` : '', leftOut.length ? `Left out (they show buy rates): ${leftOut.map(labelOf).join(', ')}.` : ''].filter(Boolean))
    } catch (e) { setNote(e instanceof Error ? e.message : 'The pack could not be made.') } finally { setBusy('') }
  }
  const merged = async () => {
    setBusy('pdf'); setNote('')
    try {
      const { got, failed } = await fetchAll()
      const { PDFDocument } = await import('pdf-lib')
      const out = await PDFDocument.create()
      const zipOnly: string[] = []
      let n = 0
      for (const { f, blob } of got) {
        const ext = extOf(f.file_name); const label = labelOf(f)
        try {
          const buf = await blob.arrayBuffer()
          if (ext === 'pdf') { const src = await PDFDocument.load(buf, { ignoreEncryption: true }); (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p)); n++ }
          else if (ext === 'jpg' || ext === 'jpeg' || ext === 'png') {
            const img = ext === 'png' ? await out.embedPng(buf) : await out.embedJpg(buf)
            const page = out.addPage([595, 842]); const sc = Math.min(555 / img.width, 802 / img.height, 1)
            page.drawImage(img, { x: (595 - img.width * sc) / 2, y: (842 - img.height * sc) / 2, width: img.width * sc, height: img.height * sc }); n++
          } else zipOnly.push(label)
        } catch { failed.push(label) }
      }
      if (n === 0) { setNote('No PDF or picture to merge. Use the zip.'); return }
      const bytes = await out.save()
      logExport('pdf', `${bookingRef} booking pack`)
      finish(new Blob([bytes as BlobPart], { type: 'application/pdf' }), `${safe(bookingRef)} - Booking pack.pdf`, [`Merged PDF made from ${n} file${n === 1 ? '' : 's'}.`, zipOnly.length ? `Only in the zip (not PDF or picture): ${zipOnly.join(', ')}.` : '', failed.length ? `Could not read: ${failed.join(', ')}.` : '', leftOut.length ? `Left out (they show buy rates): ${leftOut.map(labelOf).join(', ')}.` : ''].filter(Boolean))
    } catch (e) { setNote(e instanceof Error ? e.message : 'The pack could not be made.') } finally { setBusy('') }
  }

  return (
    <div>
      <Button size="sm" variant="secondary" onClick={() => setOpen((v) => !v)} data-testid="booking-pack"><Package size={13} /> Booking pack</Button>
      {open && (
        <div className="mt-2 rounded-card border border-line bg-surface p-4">
          <p className="text-sm font-semibold text-heading">Booking pack: {offered.length} file{offered.length === 1 ? '' : 's'}</p>
          <p className="mt-0.5 text-xs text-muted">In the order of the Documents tab, named "{bookingRef} - document type". The merged PDF holds PDFs and pictures only; Excel and Word go in the zip. Untick any file to leave it out{isAdmin ? ', for example line invoices that show buy rates' : ', for example an older copy'}.</p>
          {offered.length === 0 ? <p className="mt-3 text-sm text-muted">No documents uploaded yet.</p> : (
            <ul className="mt-3 divide-y divide-line text-sm">
              {offered.map((f) => (
                <li key={f.id} className="flex items-center gap-3 py-1.5">
                  <input type="checkbox" className="accent-primary" checked={!off[f.id]} onChange={(e) => setOff((o) => ({ ...o, [f.id]: !e.target.checked }))} aria-label={`Include ${labelOf(f)}`} />
                  <span className="text-heading">{labelOf(f)}</span>
                  <span className="truncate text-xs text-muted" title={nameOf(f)}>{fileTitle(f)}</span>
                  {isAdmin && BUY_SLOTS.has(f.slot) && <span className="rounded bg-[#FEF3C7] px-1.5 text-[11px] text-[#92400E]">shows buy rates</span>}
                  {!['pdf', 'jpg', 'jpeg', 'png'].includes(extOf(f.file_name)) && <span className="text-[11px] text-muted">zip only</span>}
                </li>
              ))}
            </ul>
          )}
          {leftOut.length > 0 && <p className="mt-2 text-xs text-muted">Left out for you because they show buy rates: {leftOut.map(labelOf).join(', ')}.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" disabled={picked.length === 0 || !!busy} onClick={() => void zip()}>{busy === 'zip' ? 'Making the zip…' : 'Download zip'}</Button>
            <Button size="sm" variant="secondary" disabled={picked.length === 0 || !!busy} onClick={() => void merged()}>{busy === 'pdf' ? 'Merging…' : 'Download merged PDF'}</Button>
          </div>
          {note && <p className="mt-2 text-xs text-body">{note}</p>}
        </div>
      )}
    </div>
  )
}
