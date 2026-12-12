import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import type { SheetSpec } from '../../lib/dsrDownload'

/**
 * "Page for screenshot": the report on its own, with no side rail or top bar, laid out to fit the page width (columns share the width and wrap),
 * using the filters and sort that are applied. Print opens the browser's print box (A4 landscape). It shows exactly what the downloads hold,
 * so no money or internal column can appear here that is not already in the report.
 */
export function ScreenView({ spec, onClose }: { spec: SheetSpec; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev }
  }, [onClose])
  const n = spec.cols.length
  const font = n > 16 ? 8 : n > 12 ? 9 : n > 8 ? 10 : 11
  const kinds = spec.rowKinds ?? []
  return createPortal(
    <div className="screen-view fixed inset-0 z-[300] overflow-auto bg-white p-5 text-[#111]" data-testid="screen-view">
      <style>{`@page { size: A4 landscape; margin: 8mm }
@media print { #root { display: none !important } .screen-view { position: static !important; overflow: visible !important; padding: 0 !important } .sv-bar { display: none !important } }`}</style>
      <div className="sv-bar mb-3 flex items-center justify-end gap-2">
        <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 rounded-btn bg-primary px-3 py-1.5 text-sm font-medium text-primary-ink"><Printer size={14} aria-hidden="true" /> Print</button>
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1.5 rounded-btn border border-line px-3 py-1.5 text-sm"><X size={14} aria-hidden="true" /> Close</button>
      </div>
      {(spec.heading ?? []).map((h, i) => <p key={i} className={i === 0 ? 'text-lg font-bold' : 'text-xs text-[#555]'}>{h}</p>)}
      {spec.subtitle?.map((h, i) => <p key={`s${i}`} className="text-xs text-[#555]">{h}</p>)}
      <table className="mt-3 w-full border-collapse" style={{ tableLayout: 'fixed', fontSize: font }}>
        {!spec.repeatHead && <thead>
          <tr>{spec.cols.map((c, i) => <th key={i} className="border border-[#bbb] bg-[#eef2f1] px-1 py-1 text-left align-bottom font-semibold" style={{ wordBreak: 'break-word' }}>{c.label}</th>)}</tr>
        </thead>}
        <tbody>
          {spec.rows.map((r, ri) => kinds[ri] === 'band'
            ? <tr key={ri}><td colSpan={n} className={`border border-[#bbb] px-1.5 py-1 font-semibold text-white ${spec.theme ? 'text-center' : ''}`} style={{ background: `#${spec.theme?.band ?? '0f766e'}` }}>{r[0]}</td></tr>
            : kinds[ri] === 'head'
            ? <tr key={ri}>{spec.cols.map((c, i) => <th key={i} className="border border-[#bbb] px-1 py-1 text-center align-bottom font-semibold text-white" style={{ background: `#${spec.theme?.head ?? '0f766e'}`, wordBreak: 'break-word' }}>{c.label}</th>)}</tr>
            : <tr key={ri} className={kinds[ri] === 'total' ? 'font-semibold' : ''} style={{ background: kinds[ri] === 'total' ? '#f3f4f6' : undefined }}>
                {r.map((v, ci) => <td key={ci} className="border border-[#ddd] px-1 py-0.5 align-top" style={{ wordBreak: 'break-word' }}>{v}</td>)}
              </tr>)}
          {spec.rows.length === 0 && <tr><td colSpan={n} className="px-2 py-6 text-center text-[#777]">Nothing matches the filters.</td></tr>}
        </tbody>
      </table>
    </div>,
    document.body,
  )
}
