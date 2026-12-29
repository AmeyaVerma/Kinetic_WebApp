import { useEffect, useMemo, useState } from 'react'
import { Download, FileDown } from 'lucide-react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useConfig, usePartners } from '../../lib/cfs/core'
import { fedrexCompany, type FedrexCompany, type FxPartner } from '../../lib/cfs/fedrexDoc'
import type { FxAnyDoc } from '../../lib/cfs/pdfDraw'
import type { RksDoc } from '../../lib/pdf/templates/RksDocument'

export type { FxAnyDoc }

/** Company details for Fedrex documents: Settings (cfs_config, cfs_private) and the Fedrex logo from the app's own files. */
export function useFedrexCompany(): { co: FedrexCompany; partner: (code: string | null | undefined) => FxPartner | undefined; loading: boolean; missing: string[] } {
  const cfg = useConfig()
  // SQL 3903: whoever may see invoices gets the bank details an invoice prints; the settings table itself stays with Settings and Bank
  const [bank, setBank] = useState<Record<string, string> | null>(null)
  useEffect(() => { let live = true; void supabase.rpc('cfs_print_bank').then(async ({ data, error }) => {
    const rows = error ? (await supabase.from('cfs_private').select('key, value')).data as { key: string; value: string | null }[] | null : null
    if (live) setBank(error ? Object.fromEntries((rows ?? []).map((x) => [x.key, x.value ?? ''])) : ((data as Record<string, string> | null) ?? {}))
  }); return () => { live = false } }, [])
  const partners = usePartners()
  const co = useMemo(() => fedrexCompany(cfg.map, bank ?? {}, `${window.location.origin}/brand/fedrex.png`), [cfg.map, bank])
  const partner = (code: string | null | undefined) => partners.rows.find((p) => p.code === code)
  const loading = cfg.loading || partners.loading || !bank
  // what an invoice cannot go out without
  const missing = loading ? [] : ([['GSTIN', co.gstin], ['PAN', co.pan], ['bank name', co.bankName], ['bank account', co.bankAccount], ['IFSC', co.bankIfsc]] as [string, string | null][]).filter(([, v]) => !v).map(([k]) => k)
  return { co, partner, loading, missing }
}

const stem = (t: string) => t.replace(/[^A-Za-z0-9._-]+/g, '-')

type Job = { ok: (b: Blob) => void; no: (e: Error) => void }
let worker: Worker | null = null; let noWorker = false; let next = 0
const jobs = new Map<number, Job>()
const drop = (why: string) => { worker?.terminate(); worker = null; noWorker = true; const open = [...jobs.values()]; jobs.clear(); open.forEach((x) => x.no(new Error(why))) }

function inBackground(doc: FxAnyDoc): Promise<Blob> {
  if (!worker) {
    worker = new Worker(new URL('../../lib/cfs/pdf.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
      const x = jobs.get(e.data.id); jobs.delete(e.data.id)
      if (e.data.blob) x?.ok(e.data.blob); else x?.no(new Error(e.data.error))
    }
    worker.onerror = () => drop('worker')
  }
  const id = ++next; const w = worker
  return new Promise((ok, no) => {
    const late = setTimeout(() => drop('slow'), 30_000)
    jobs.set(id, { ok: (b) => { clearTimeout(late); ok(b) }, no: (e) => { clearTimeout(late); no(e) } })
    w.postMessage({ id, doc })
  })
}

/** Draws a Fedrex document (or receipt) as a PDF in the browser: in the background, so the page does not stop; on the page itself when the background is not to be had. */
async function draw(d: FxAnyDoc): Promise<Blob> {
  if (!noWorker && typeof Worker !== 'undefined') { try { return await inBackground(d) } catch { /* drawn on the page below */ } }
  return (await import('../../lib/cfs/pdfDraw')).drawFedrexPdf(d)
}

// The last few drawings, by their whole content: the invoice page and Invoice approvals show the same proforma one after the other, and one drawing takes seconds.
const drawn = new Map<string, Promise<Blob>>()
export function fedrexPdf(d: FxAnyDoc): Promise<Blob> {
  const key = JSON.stringify(d); const have = drawn.get(key)
  if (have) return have
  const p = draw(d); drawn.set(key, p); p.catch(() => drawn.delete(key))
  if (drawn.size > 4) drawn.delete(drawn.keys().next().value as string)
  return p
}

/** View (new tab) and Download for one Fedrex document. `make` builds the document from saved figures when pressed. */
export function FxPdfButtons({ make, name, compact = false, label = 'PDF' }: { make: () => Promise<FxAnyDoc> | FxAnyDoc; name: string; compact?: boolean; label?: string }) {
  const [busy, setBusy] = useState<'view' | 'download' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const run = async (how: 'view' | 'download') => {
    setBusy(how); setErr(null)
    // a tab opened before the await keeps the browser from blocking it
    const win = how === 'view' ? window.open('', '_blank') : null
    try {
      const blob = await fedrexPdf(await make())
      const url = URL.createObjectURL(blob)
      if (win) win.location.href = url
      else { const a = document.createElement('a'); a.href = url; a.download = `${stem(name)}.pdf`; a.click() }
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (e) { win?.close(); setErr(e instanceof Error ? e.message : 'The PDF could not be made.') } finally { setBusy(null) }
  }
  if (compact) return (
    <span className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="text-[12.5px] font-semibold text-accent hover:underline disabled:opacity-50" disabled={!!busy} onClick={() => run('view')}>{busy === 'view' ? '…' : label}</button>
      <button type="button" aria-label={`Download ${name}`} className="text-mut hover:text-txt disabled:opacity-50" disabled={!!busy} onClick={() => run('download')}><Download size={14} /></button>
      {err && <span className="text-[12px] text-red-600">{err}</span>}
    </span>
  )
  return (
    <>
      <Button variant="secondary" onClick={() => run('view')} disabled={!!busy}><FileDown size={15} className="mr-1" />{busy === 'view' ? 'Making…' : `View ${label}`}</Button>
      <Button variant="secondary" onClick={() => run('download')} disabled={!!busy}><Download size={15} className="mr-1" />{busy === 'download' ? 'Making…' : 'Download'}</Button>
      {err && <span className="self-center text-[12.5px] text-red-600">{err}</span>}
    </>
  )
}

/** The document drawn inside the page (RKS shows the invoice as it prints). Re-made when `doc` changes. */
export function FxPdfPreview({ doc, height = 1000 }: { doc: RksDoc | null; height?: number }) {
  const [url, setUrl] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!doc) return
    let live = true; let made: string | null = null
    fedrexPdf(doc).then((b) => { if (!live) return; made = URL.createObjectURL(b); setUrl(made) }).catch((e) => live && setErr(e instanceof Error ? e.message : 'The preview could not be made.'))
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [doc])
  if (err) return <p className="p-4 text-[13px] text-red-600">{err}</p>
  if (!url) return <p className="p-4 text-[13px] text-mut">Making the document…</p>
  return <iframe title="Document preview" src={`${url}#toolbar=0&navpanes=0&view=FitH`} className="keep-width w-full rounded-[10px] border border-line bg-white" style={{ height }} />
}
