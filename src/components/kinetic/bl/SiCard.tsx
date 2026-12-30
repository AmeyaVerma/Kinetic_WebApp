import { useEffect, useRef, useState, type DragEvent } from 'react'
import { FileUp } from 'lucide-react'
import type { Booking } from '../../../lib/types'
import { supabase } from '../../../lib/supabaseClient'
import { fmtDateTime } from '../../../lib/dates'
import { useDataStore } from '../../../store/useDataStore'
import { wordsAgainst, type SiFilled, type SiItem } from '../../../lib/siRead'
import { ReasonPop } from './parts'
import { SiFillPop } from './SiFillPop'
import { useFeature } from '../../../lib/features'
import type { SiCompare, SiData } from './useSi'
import type { KlBlRow } from './useKlBl'

export const one = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean).join(', ')

/** A text, with what the other side does not have in heavy type. */
export const Words = ({ a, b }: { a: string; b: string }) => <>{a ? wordsAgainst(a, b).map((w, n) => <span key={n}>{n > 0 && ' '}{w.other ? <b className="font-bold text-text underline decoration-2 underline-offset-2">{w.word}</b> : w.word}</span>) : 'Empty'}</>

/** One box that is not the same: what each side says. The buttons stand after it, on the BL maker only. */
export function SiDiff({ i, children }: { i: SiItem; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1.5 py-2.5" data-si={i.key}>
      <div className="min-w-0 flex-1 basis-[260px] text-[13.5px]">
        <p className="font-semibold text-text">{i.name}</p>
        <dl className="mt-0.5 grid grid-cols-[2.2rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-text-2">
          <dt className="font-semibold">SI</dt><dd className="break-words"><Words a={one(i.si)} b={one(i.bl)} /></dd>
          <dt className="font-semibold">BL</dt><dd className="break-words"><Words a={one(i.bl)} b={one(i.si)} /></dd>
        </dl>
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </li>
  )
}

/**
 * "SI from customer", before the steps: put it up by a button or by dropping it, see whose it is and which one counts, and what differs from the BL as it is typed now. "Use the SI" puts one box
 * on the BL, through the same typing as a key press; "Correct as it is" keeps a short word instead. "Fill the BL from the SI" shows all of the customer's details first and puts the ticked ones in
 * with one press; it opens by itself once an SI put up here is read. Nothing here stops an issue.
 */
export function SiCard({ booking, row, houses, si, cmp, canWrite, me, onUse, fill, onFill, onView, settings }: {
  booking: Booking; row: KlBlRow; /** the live House BLs of the booking */ houses: KlBlRow[]; si: SiData; cmp: SiCompare | null; canWrite: boolean; me: string
  /** puts one box on the BL; answers how to take it back */ onUse: (i: SiItem) => (() => void) | null; /** what the whole SI would put in */ fill: (skip: ReadonlySet<string>) => SiFilled | null; /** puts it in; answers how to take it back */ onFill: (f: SiFilled) => () => void; /** opens the SI where the preview is */ onView: () => void; settings: string
}) {
  const pick = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [say, setSay] = useState<{ text: string; undo?: () => void } | null>(null)
  const [mark, setMark] = useState<SiItem | null>(null), [all, setAll] = useState(false), [ask, setAsk] = useState<File | null>(null), [pop, setPop] = useState<'' | 'wait' | 'open'>('')
  const upload = useDataStore((s) => s.uploadDocumentFile), keepRules = useFeature('file_rules')
  const draft = row.status === 'Draft', f = si.file, may = canWrite && draft
  // an SI put up here: as soon as it is read, what it would put on the BL is shown
  useEffect(() => { if (pop === 'wait' && cmp && !si.reading) setPop(fill(new Set())?.rows.length ? 'open' : '') }, [pop, cmp, si.reading, fill])
  if (!si.on || row.role !== 'House' || (!f && !may)) return null

  const put = async (file: File, only: string | null) => {
    setAsk(null); setErr(''); setSay(null); setBusy('Saving the SI…')
    const e = await upload(booking.id, 'SI', me, file)
    if (e.error) { setBusy(''); setErr(e.error); return }
    const list = await si.reload()
    if (only) { const mine = list?.files.find((x) => x.source === 'staff'); const { error } = mine ? await supabase.rpc('kl_si_belongs', { p_file: mine.id, p_bl: only }) : { error: { message: 'It is saved for all BLs of the booking.' } }; if (error) setErr(error.message); await si.reload() }
    setBusy(''); setPop('wait'); setSay({ text: `${file.name} is saved with the booking's documents${keepRules && si.file ? '. The older one stays there too' : ''}.` })
  }
  const take = async (file: File | undefined) => {
    if (pick.current) pick.current.value = ''
    if (!file) return
    setErr(''); setSay(null); setBusy('Looking at the file…')
    const { siProblem } = await import('../../../lib/siFile'), p = await siProblem(file)
    setBusy('')
    if (p) { setErr(p); return }
    if (houses.length > 1) setAsk(file); else await put(file, null)
  }
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); if (!busy) void take(e.dataTransfer.files[0]) }
  const hover = { onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(true) }, onDragLeave: () => setOver(false), onDrop: drop }
  const use = (i: SiItem) => { const undo = onUse(i); setSay({ text: `${i.name} is taken from the SI.`, undo: undo ?? undefined }) }
  const chooser = <input ref={pick} type="file" accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void take(e.target.files?.[0])} data-testid="si-file" />
  const btn = (label: string, main = false) => <button type="button" className={`blm-btn ${main ? 'is-main' : ''}`} disabled={!!busy} onClick={() => pick.current?.click()}>{label}</button>
  const said = <>
    <p role="status" className="empty:hidden text-[13.5px] text-text-2">{busy || si.reading || (say && <span className="flex flex-wrap items-center gap-x-3">{say.text}{say.undo && <button type="button" className="blm-link" onClick={() => { say.undo?.(); setSay({ text: 'Taken back.' }) }}>Undo</button>}</span>)}</p>
    {err && <p role="alert" className="text-[13.5px] text-danger">{err}</p>}
  </>
  const whose = ask && (
    <div role="group" aria-label="Which BL is this SI for" className="flex flex-wrap items-center gap-2 text-[13.5px] text-text">
      <span className="min-w-0 basis-full">Which BL is <b className="font-semibold">{ask.name}</b> for?</span>
      <button type="button" className="blm-btn is-main" autoFocus onClick={() => void put(ask, row.id)}>This BL</button><button type="button" className="blm-btn" onClick={() => void put(ask, null)}>All BLs of the booking</button><button type="button" className="blm-btn" onClick={() => setAsk(null)}>Cancel</button>
    </div>)

  if (!f) return (
    <section aria-label="SI from customer" data-testid="si-card" className={`blm-card blm-drop ${over ? 'is-over' : ''}`} {...hover}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1"><h2 className="text-[15px] font-semibold text-text">SI from customer</h2><p className="text-[13px] text-text-muted">Drop it here and its details go on this BL; our clauses stay. PDF, photo, Word or Excel, up to 15 MB.</p></div>
        {chooser}{btn('Choose file')}
      </div>
      <div className="mt-2 space-y-2 empty:hidden">{said}{whose}</div>
    </section>
  )

  const can = may ? fill(new Set())?.rows.length ?? 0 : 0
  const s = cmp?.sum, open = s?.open ?? [], shown = all ? open : open.slice(0, 4)
  return (
    <section aria-label="SI from customer" data-testid="si-card" className={`blm-card blm-drop ${over ? 'is-over' : ''}`} {...(may ? hover : {})}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-[260px]">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-text"><FileUp size={16} aria-hidden="true" className="shrink-0 text-accent" />SI from customer</h2>
          <p className="break-words text-[13px] text-text-muted">{f.name} · {f.source === 'customer' ? `sent by ${f.by} on the portal` : f.by}{f.at ? `, ${fmtDateTime(f.at)}` : ''}{si.older > 0 ? ` · newest of ${si.older + 1}` : ''}</p>
        </div>
        {houses.length > 1 && (may
          ? <label className="flex items-center gap-2 text-[13px] text-text-2">For<select className="blm-in !w-auto !py-1.5" style={{ fontFamily: 'inherit' }} value={f.bl_id ? 'one' : 'all'} onChange={async (e) => { const { error } = await supabase.rpc('kl_si_belongs', { p_file: f.id, p_bl: e.target.value === 'one' ? row.id : null }); setErr(error?.message ?? ''); await si.reload() }}><option value="all">All BLs</option><option value="one">This BL</option></select></label>
          : <p className="text-[13px] text-text-2">{f.bl_id ? 'For this BL' : 'For all BLs'}</p>)}
        <div className="flex flex-wrap gap-2">{can > 0 && <button type="button" className="blm-btn is-main" disabled={!!busy || !!si.reading} onClick={() => setPop('open')}>Fill the BL from the SI</button>}<button type="button" className="blm-btn" onClick={onView}>See the SI</button>{may && <>{chooser}{btn('Newer SI')}</>}</div>
      </div>
      <div className="mt-2 space-y-2 empty:hidden">{said}{whose}{si.err && <p role="alert" className="text-[13.5px] text-danger">{si.err} <button type="button" className="blm-link" onClick={si.again}>Try again</button></p>}</div>
      {s && (
        <div className="mt-3 border-t border-border pt-3 text-[13.5px]" data-testid="si-says">
          <p className={`font-semibold ${open.length ? 'blm-warn' : 'text-text'}`}>{open.length ? `${open.length} difference${open.length === 1 ? '' : 's'} with this BL` : !s.same.length && !s.settled.length ? 'The SI could not be read. Compare it by eye.' : s.settled.length ? 'Nothing else differs' : s.unread.length ? 'Nothing differs from this BL in what could be read' : 'Nothing differs from this BL'}</p>
          {open.length > 0 && <ul className="mt-1 divide-y divide-border">{shown.map((i) => <SiDiff key={i.key} i={i}>{may && <>
            {i.use && <button type="button" className="blm-btn" aria-label={`Use the SI: ${i.name}`} onClick={() => use(i)}>Use the SI</button>}
            {i.booking && <a className="blm-btn" href={settings}>Change on the booking</a>}
            <button type="button" className="blm-btn" aria-label={`Correct as it is: ${i.name}`} onClick={() => setMark(i)}>Correct as it is</button></>}</SiDiff>)}</ul>}
          {open.length > 4 && <button type="button" className="blm-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${open.length}`}</button>}
          {s.settled.map((i) => { const m = cmp!.markOf(i)!; return <p key={i.key} className="mt-1 text-text-2"><b className="font-semibold text-text">{i.name}</b> is correct as it is: {m.word} ({m.by ?? 'Staff'}, {fmtDateTime(m.at)})</p> })}
          {s.unread.length > 0 && (s.same.length > 0 || open.length > 0) && <p className="mt-1 text-text-2">Could not be read, please look: {s.unread.map((i) => i.name).join(', ')}.</p>}
          {s.same.length > 0 && <p className="mt-1 text-text-muted">Same: {s.same.map((i) => i.name).join(', ')}.</p>}
        </div>
      )}
      {pop === 'open' && may && <SiFillPop name={f.name} fill={fill} left={[...open, ...(s?.unread ?? [])]} onClose={() => setPop('')} onPut={(x) => { const undo = onFill(x); setPop(''); setSay({ text: `Taken from the SI: ${x.rows.map((i) => i.name).join(', ')}. Our clauses are as they were.`, undo }) }} />}
      {mark && <ReasonPop title={`${mark.name} is correct as it is`} note={`SI: ${one(mark.si) || 'empty'}. BL: ${one(mark.bl) || 'empty'}. It is asked again if either of them changes.`} button="Correct as it is" word="Why" placeholder="For example: customer confirmed by phone" onClose={() => setMark(null)}
        run={async (word) => { const { error } = await supabase.rpc('kl_si_mark', { p_bl: row.id, p_box: mark.key, p_si: mark.si, p_bl_text: mark.bl, p_word: word }); if (!error) await si.reload(); return error?.message ?? null }} />}
    </section>
  )
}
