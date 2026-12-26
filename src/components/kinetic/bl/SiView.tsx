import { useEffect, useState, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'
import { PdfPages } from '../../ui/PdfPages'
import { Loading } from '../../ui/Loading'
import type { SiBlock } from '../../../lib/siFile'
import { siBlob, type SiFile } from './useSi'

/**
 * The customer's SI, seen in the page: a PDF as its pages, a scan or photo as a picture, a Word form and an Excel sheet as their text and tables. With its own scroll and its own zoom, so it
 * can stand beside our BL. What a file holds is only ever shown as text or as a picture: nothing in it can run.
 */
type Got = { k: 'pdf'; blob: Blob } | { k: 'image'; url: string } | { k: 'blocks'; blocks: SiBlock[]; pics: boolean } | { k: 'bad' }
const STEPS = [1, 1.35, 1.8, 2.5]

export function SiView({ file, lead, className = 'flex-1' }: { file: Pick<SiFile, 'path' | 'name'>; /** what stands at the left of the bar */ lead?: ReactNode; className?: string }) {
  const [got, setGot] = useState<Got | null>(null), [zoom, setZoom] = useState(0)
  useEffect(() => {
    let live = true, url = ''
    setGot(null); setZoom(0)
    void (async () => {
      const blob = await siBlob(file.path), { sniff, readWord, readExcel, holdsPictures } = await import('../../../lib/siFile')
      const real = blob && await sniff(blob)
      let g: Got = { k: 'bad' }
      if (blob && real) try {
        if (real.kind === 'pdf') g = { k: 'pdf', blob: new Blob([blob], { type: real.mime }) }
        else if (real.kind === 'image') g = { k: 'image', url: '' }
        else g = { k: 'blocks', blocks: real.kind === 'word' ? await readWord(blob, true) : await readExcel(blob), pics: await holdsPictures(blob) }
      } catch { g = { k: 'bad' } }
      if (!live) return
      if (g.k === 'image' && blob && real) { url = URL.createObjectURL(new Blob([blob], { type: real.mime })); g = { k: 'image', url } }
      setGot(g)
    })()
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [file.path])
  if (got?.k === 'pdf') return <PdfPages blob={got.blob} name={file.name} className={className} lead={lead} />
  const tool = 'flex h-11 w-11 items-center justify-center rounded-btn text-text hover:bg-accent-tint disabled:opacity-35', z = STEPS[zoom]
  return (
    <div className={`flex min-h-0 flex-col ${className}`} data-testid="si-view" data-kind={got?.k ?? 'opening'}>
      <div className="flex min-h-11 items-center justify-between gap-2 border-b border-border px-2">
        {lead ?? <p className="min-w-0 truncate pl-2 text-fs-caption text-text-muted">{file.name}</p>}
        <div className="flex shrink-0 items-center">
          <button type="button" className={tool} aria-label="Smaller SI" disabled={zoom === 0 || !got || got.k === 'bad'} onClick={() => setZoom(zoom - 1)}><Minus size={17} aria-hidden="true" /></button>
          <button type="button" className={tool} aria-label="Bigger SI" disabled={zoom === STEPS.length - 1 || !got || got.k === 'bad'} onClick={() => setZoom(zoom + 1)}><Plus size={17} aria-hidden="true" /></button>
        </div>
      </div>
      <div tabIndex={0} role="region" aria-label="The SI from the customer" className="min-h-0 flex-1 overflow-auto bg-surface-head p-2">
        {!got ? <div className="py-16"><Loading /></div>
          : got.k === 'bad' ? <p role="alert" className="px-6 py-10 text-center text-fs-body text-text">The SI could not be opened.</p>
            : got.k === 'image' ? <img src={got.url} alt={`The SI from the customer, ${file.name}`} className="mx-auto block max-w-none bg-white shadow-card" style={{ width: `${z * 100}%` }} />
              : <>{got.pics && <p className="px-2 pb-2 text-fs-caption text-text">This file also holds a picture, which is not shown here. Open the file from Documents to see it.</p>}<Blocks blocks={got.blocks} zoom={z} /></>}
      </div>
    </div>
  )
}

/** White as the paper it stands for, in light and in dark. */
function Blocks({ blocks, zoom }: { blocks: SiBlock[]; zoom: number }) {
  return (
    <div className="blm-sheet mx-auto w-max min-w-full max-w-none bg-white p-5 text-[#111827] shadow-card" style={{ fontSize: 13 * zoom, lineHeight: 1.45 }}>
      {blocks.map((b, i) => b.t === 'p' ? (b.text.trim() ? <p key={i} className="max-w-[80ch] whitespace-pre-wrap py-0.5">{b.text}</p> : <div key={i} className="h-3" />)
        : <div key={i} className="py-1.5">{b.name && blocks.length > 1 && <p className="pb-1 font-semibold">{b.name}</p>}
          <table className="border-collapse"><tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} className={`max-w-[46ch] whitespace-pre-wrap px-2 py-1 align-top ${b.rows.length > 1 ? 'border border-[#D1D5DB]' : ''}`}>{c}</td>)}</tr>)}</tbody></table></div>)}
    </div>
  )
}
