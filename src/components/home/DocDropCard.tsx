import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { FileUp, Minus } from 'lucide-react'
import { fileOn, findBookings, judge, readDropped, undoFiled, useDocDrop, type Dropped, type Filed, type Verdict } from '../../lib/docDrop'
import { RULES, sortBooking, typeLabel, type DropType, type Place } from '../../lib/dropSort'
import type { Spot } from '../../lib/dropText'

/** Doc Drop on Home (kr/004; a small square in the corner that opens to a panel, Siddharth 27 Dec, kr/007). Files are read and filed one after the other, so two copies of one paper can never race each other. */
export function DocDropCard() { return useDocDrop() ? <Drop /> : null }

type Step = { s: 'wait' } | { s: 'work'; text: string } | { s: 'ask'; d: Dropped; v: Verdict } | { s: 'lost'; d: Dropped; v: Verdict | null } | { s: 'done'; filed: Filed[]; auto: boolean; undone?: string } | { s: 'bad'; text: string } | { s: 'skipped' }
interface Item { key: number; file: File; step: Step }
const UNDO_MS = 2 * 60 * 1000, MOST = 20
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : 'It did not go through. Try again.')
let nextKey = 1

function Drop() {
  const [items, setItems] = useState<Item[]>([]), [over, setOver] = useState(false), [note, setNote] = useState(''), [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null), line = useRef<Promise<void>>(Promise.resolve())
  const set = useCallback((key: number, step: Step) => setItems((l) => l.map((x) => (x.key === key ? { ...x, step } : x))), [])

  const work = useCallback(async (it: Item) => {
    const say = (text: string) => set(it.key, { s: 'work', text })
    say('Reading…')
    const d = await readDropped(it.file, say)
    if ('error' in d) return set(it.key, { s: 'bad', text: d.error })
    try {
      const v = await judge(d)
      if (v.lost) return set(it.key, { s: 'lost', d, v })
      if (v.ask) return set(it.key, { s: 'ask', d, v })
      const type = v.sorted.sure!, p = v.where.sure[0]!
      say(`Filing on ${p.ref}…`)
      const got = await fileOn(d, type, p, 'auto', `${v.sorted.guesses[0]!.why}; ${p.nos.map((n) => n.no).join(', ')} is on ${p.ref}`, null, say)
      set(it.key, { s: 'done', filed: [got], auto: true })
    } catch (e) { set(it.key, { s: 'bad', text: `Not filed. ${said(e)}` }) }
  }, [set])

  const take = (list: FileList | File[] | null) => {
    const all = [...(list ?? [])]
    if (!all.length) return
    setOpen(true)
    setNote(all.length > MOST ? `Only the first ${MOST} files were taken. Drop the rest after these.` : '')
    const add = all.slice(0, MOST).map((file): Item => ({ key: nextKey++, file, step: { s: 'wait' } }))
    setItems((l) => [...add, ...l])
    for (const it of add) line.current = line.current.then(() => work(it)).catch(() => set(it.key, { s: 'bad', text: 'Not filed. Try again.' }))
  }
  const drop = (key: number) => setItems((l) => l.filter((x) => x.key !== key))
  const idle = items.every((x) => x.step.s !== 'wait' && x.step.s !== 'work'), asking = items.some((x) => x.step.s === 'ask' || x.step.s === 'lost')

  const waiting = items.filter((x) => x.step.s === 'ask' || x.step.s === 'lost').length, square = useRef<HTMLButtonElement>(null)
  const small = () => { setOpen(false); window.setTimeout(() => square.current?.focus(), 0) }
  const onto = {
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true) } }, onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false) },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files) }, style: over ? { outline: '2px dashed var(--accent, var(--acc))', outlineOffset: -6 } : undefined }
  return createPortal(
    <div data-testid="doc-drop" className="fixed bottom-16 right-4 z-[41] max-md:bottom-[calc(8.5rem+env(safe-area-inset-bottom))] max-md:right-3">
      <input ref={input} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png,.docx,.xlsx" data-testid="doc-drop-input" onChange={(e) => { take(e.target.files); e.target.value = '' }} />
      {!open ? (
        <button ref={square} type="button" data-testid="doc-drop-open" title="Drop documents here, or click to open" aria-label={`Doc Drop, open${waiting ? `, ${waiting} waiting for your answer` : ''}`} onClick={() => setOpen(true)} {...onto}
          className={`relative flex h-20 w-20 flex-col items-center justify-center gap-1.5 rounded-card border border-border text-[12px] font-semibold text-text shadow-card hover:border-primary max-md:h-[4.5rem] max-md:w-[4.5rem] max-md:text-[11px] ${over ? 'bg-accent-soft' : 'bg-surface'}`}>
          <FileUp size={22} className="text-text-muted" aria-hidden="true" />{idle ? 'Doc Drop' : 'Reading…'}
          {waiting > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-danger px-1 text-[11px] font-bold text-white" aria-hidden="true">{waiting}</span>}
        </button>
      ) : (
        <section aria-label="Doc Drop" data-testid="doc-drop-panel" {...onto} onKeyDown={(e) => { if (e.key === 'Escape' && e.currentTarget.contains(e.target as Node)) small() }}
          className={`flex max-h-[min(70vh,40rem)] w-[25rem] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-card border border-border shadow-card ${over ? 'bg-accent-soft' : 'bg-surface'}`}>
          <div className="flex items-center gap-3 border-b border-border px-4 py-3">
            <FileUp size={18} className="shrink-0 text-text-muted" aria-hidden="true" /><h2 className="min-w-0 flex-1 text-[14px] font-semibold text-text">Doc Drop</h2>
            <button type="button" className="ops-btn min-h-9" onClick={() => input.current?.click()}>Choose files</button>
            <button type="button" autoFocus aria-label="Make it small" title="Make it small" data-testid="doc-drop-small" onClick={small} className="flex h-9 w-9 items-center justify-center rounded-btn text-text-muted hover:bg-surface-2"><Minus size={16} /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {note && <p className="border-b border-border px-4 py-2 text-[13px] text-text-muted" role="status">{note}</p>}
            {!items.length && <p className="px-4 py-8 text-center text-[13px] text-text-muted"><span className="max-md:hidden">Drop documents here. </span>Each one is filed on its booking by itself; you are asked only when it is not clear.</p>}
            {items.length > 0 && <ul className="divide-y divide-border" aria-live="polite">
              {items.map((it) => <li key={it.key} className="px-4 py-3" data-testid="doc-drop-row"><Row it={it} set={set} close={() => drop(it.key)} /></li>)}
            </ul>}
            {items.length > 1 && idle && !asking && <div className="border-t border-border px-4 py-2 text-right"><button type="button" className="ops-link min-h-8 text-[13px]" onClick={() => setItems([])}>Clear the list</button></div>}
          </div>
        </section>
      )}
    </div>, document.body)
}

function Row({ it, set, close }: { it: Item; set: (key: number, s: Step) => void; close: () => void }) {
  const x = it.step, name = <span className="block break-words text-[14px] font-semibold text-text">{it.file.name}</span>
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [now, setNow] = useState(() => Date.now()), doneAt = x.s === 'done' ? x.filed[0]!.at : 0
  useEffect(() => { if (!doneAt) return; const t = window.setTimeout(() => setNow(Date.now()), Math.max(0, doneAt + UNDO_MS - Date.now()) + 50); return () => window.clearTimeout(t) }, [doneAt])
  if (x.s === 'wait' || x.s === 'work') return <div>{name}<span className="block text-[13px] text-text-muted" role="status">{x.s === 'wait' ? 'Waiting its turn' : x.text}</span></div>
  if (x.s === 'bad' || x.s === 'skipped') return <Said name={name} close={close}><span className={x.s === 'bad' ? 'font-medium text-er' : 'text-text-muted'} role={x.s === 'bad' ? 'alert' : undefined}>{x.s === 'bad' ? x.text : 'Left out. Nothing was filed.'}</span></Said>
  if (x.s === 'done') {
    const undo = async () => {
      setBusy(true); setErr('')
      const cleared: string[] = [], left: Filed[] = []
      let bad = ''
      for (const f of x.filed) { const r = f.logId ? await undoFiled(f.logId) : { error: 'Take it off on the booking.', emptied: [] }; if (r.error) { left.push(f); bad = `${f.ref}: ${r.error}` } else cleared.push(...r.emptied) }
      setBusy(false)
      if (bad) { setErr(bad); set(it.key, { ...x, filed: left }) } else set(it.key, { ...x, undone: cleared.length ? 'Taken off again. What it had filled on the booking is empty again; containers it added stay.' : 'Taken off again.' })
    }
    return <Said name={name} close={close}>
      {x.undone ? <span className="text-text-muted" role="status">{x.undone}</span> : <>
        {x.filed.map((f) => <span key={f.ref} className="block text-text"><span className="mr-2 inline-block rounded-full border border-border px-2 text-[12px] font-semibold">{x.auto ? 'Auto-filed' : 'Filed'}</span>{f.label} on <Link className="ops-link font-semibold" to={f.to}>{f.ref}</Link>
          {f.notes.map((n) => <span key={n} className="mt-0.5 block text-text-muted">{n}</span>)}</span>)}
        {x.filed.some((f) => f.logId) && now < doneAt + UNDO_MS && <button type="button" className="ops-link min-h-8 font-semibold" disabled={busy} onClick={() => void undo()}>{busy ? 'Taking it off…' : 'Undo'}</button>}
        {err && <span className="block font-medium text-er" role="alert">{err}</span>}
      </>}
    </Said>
  }
  return <Ask name={name} it={it} d={x.d} v={x.v} lost={x.s === 'lost'} set={set} />
}

const Said = ({ name, close, children }: { name: React.ReactNode; close: () => void; children: React.ReactNode }) => <div className="flex items-start justify-between gap-3"><div className="min-w-0 text-[13px]">{name}{children}</div>
  <button type="button" className="ops-link min-h-8 shrink-0 text-[13px]" onClick={close}>Hide</button></div>

function Ask({ name, it, d, v, lost, set }: { name: React.ReactNode; it: Item; d: Dropped; v: Verdict | null; lost: boolean; set: (key: number, s: Step) => void }) {
  const [more, setMore] = useState<Place[]>([]), places = [...(v?.where.sure ?? []), ...(v?.where.maybe ?? []), ...more], guesses = v?.sorted.guesses ?? []
  const [type, setType] = useState<DropType | ''>(v?.sorted.sure ?? ''), [picked, setPicked] = useState<string[]>(places.length === 1 && v?.where.sure.length ? [places[0]!.kind + places[0]!.id] : [])
  const [own, setOwn] = useState(false), [no, setNo] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [look, setLook] = useState(false)
  const find = async () => {
    setErr('')
    const key = no.toUpperCase().replace(/[^A-Z0-9]/g, '')
    if (key.length < 5) return setErr('Type the whole booking, BL or container number.')
    try {
      const w = sortBooking([{ no: key, kind: 'name' }, { no: key, kind: 'container' }], await findBookings([key]), null)
      const hits = sortBooking([{ no: key, kind: 'container' }], await findBookings([key]), null), all = [...w.sure, ...w.maybe, ...hits.maybe].filter((p, i, l) => l.findIndex((q) => q.id === p.id) === i && !places.some((q) => q.id === p.id))
      if (!all.length) return setErr(places.some((p) => p.nos.some((n) => n.no === key)) ? 'That booking is already in the list.' : 'No booking of yours has that number.')
      setMore((m) => [...m, ...all]); if (all.length === 1) setPicked((p) => [...p, all[0]!.kind + all[0]!.id]); setNo('')
    } catch (e) { setErr(said(e)) }
  }
  const go = async () => {
    const on = places.filter((p) => picked.includes(p.kind + p.id))
    if (!type || !on.length) return setErr(!type ? 'Pick what it is.' : 'Pick the booking.')
    setErr('')
    const filed: Filed[] = []
    try {
      for (const p of on) { setBusy(`Filing on ${p.ref}…`); filed.push(await fileOn(d, type, p, 'picked', `picked by hand${v?.ask ? `: ${v.ask}` : ''}`, { types: guesses.map((g) => g.type), bookings: places.map((q) => q.ref) }, setBusy)) }
      set(it.key, { s: 'done', filed, auto: false })
    } catch (e) {
      if (filed.length) set(it.key, { s: 'done', filed: filed.map((f, i) => (i ? f : { ...f, notes: [...f.notes, `Not filed on ${on[filed.length]!.ref}: ${said(e)}`] })), auto: false })
      else setErr(`Not filed. ${said(e)}`)
    }
    setBusy('')
  }
  const spots: Mark[] = [...guesses.flatMap((g) => (g.at ? [{ at: g.at, tag: typeLabel(g.type) }] : [])), ...places.flatMap((p) => p.nos.flatMap((n) => (n.at ? [{ at: n.at, tag: p.ref }] : []))), ...(v?.where.strange ?? []).flatMap((n) => (n.at ? [{ at: n.at, tag: 'On no booking' }] : []))]
  const shown = !lost || own, list = type && !guesses.some((g) => g.type === type) ? [...guesses.map((g) => g.type), type] : guesses.map((g) => g.type)
  return (
    <div className="text-[13px]" data-testid="doc-drop-ask">
      {name}
      <p className="mb-2 text-[14px] text-text">{lost ? "I'm not sure where this belongs. Nothing was filed." : v?.ask}</p>
      {shown && <div className="grid gap-3">
        <fieldset className="min-w-0"><legend className="mb-1 font-semibold text-text-muted">What it is</legend>
          {list.map((t) => <label key={t} className="flex min-h-9 cursor-pointer items-center gap-2 text-text"><input type="radio" name={`type-${it.key}`} checked={type === t} onChange={() => setType(t)} />{typeLabel(t)}</label>)}
          <select className="ops-input mt-1 w-full" aria-label="Another kind of document" value="" onChange={(e) => setType(e.target.value as DropType)}><option value="">{list.length ? 'Something else…' : 'Choose…'}</option>{RULES.filter((r) => !list.includes(r.type)).map((r) => <option key={r.type} value={r.type}>{r.label}</option>)}</select>
        </fieldset>
        <fieldset className="min-w-0"><legend className="mb-1 font-semibold text-text-muted">{places.length > 1 ? 'Which booking (you can tick more than one)' : 'Booking'}</legend>
          {places.map((p) => { const k = p.kind + p.id; return <label key={k} className="flex min-h-9 cursor-pointer items-start gap-2 py-1 text-text"><input type="checkbox" className="mt-0.5" checked={picked.includes(k)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, k] : l.filter((q) => q !== k)))} />
            <span className="min-w-0"><b>{p.ref}</b>{p.live ? '' : ' (closed)'}<span className="block text-text-muted">{[p.customer, p.route, p.nos.length ? `has ${p.nos.slice(0, 2).map((n) => n.no).join(', ')}` : ''].filter(Boolean).join(' · ')}</span></span></label> })}
          <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); void find() }}><input className="ops-input min-w-0 flex-1" placeholder="Booking, BL or container no." aria-label="Find a booking by its number" value={no} onChange={(e) => setNo(e.target.value)} /><button type="submit" className="ops-btn">Find</button></form>
        </fieldset>
      </div>}
      {err && <p className="mt-2 font-medium text-er" role="alert">{err}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {shown ? <button type="button" className="ops-btn ops-btn-primary min-h-10" disabled={!!busy} onClick={() => void go()}>{busy || (picked.length > 1 ? `File on ${picked.length} bookings` : 'File it')}</button> : <button type="button" className="ops-btn min-h-10" onClick={() => setOwn(true)}>I will say where</button>}
        <button type="button" className="ops-btn min-h-10" disabled={!!busy} onClick={() => set(it.key, { s: 'skipped' })}>Leave it out</button>
        {(d.kind === 'pdf' || d.kind === 'image') && <button type="button" className="ops-link min-h-10" onClick={() => setLook(true)}>See the document</button>}
      </div>
      {look && <Look d={d} marks={spots} onClose={() => setLook(false)} />}
    </div>
  )
}

interface Mark { at: Spot; tag: string }
/** The page with the places the question is about marked on it. */
function Look({ d, marks, onClose }: { d: Dropped; marks: Mark[]; onClose: () => void }) {
  const [page, setPage] = useState(marks[0]?.at.page ?? 1), [img, setImg] = useState<{ url: string; k: number; h: number; w: number; pages: number } | null>(null), [err, setErr] = useState(''), box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    setImg(null)
    void (async () => {
      try {
        const { pageCanvas } = await import('../../lib/blReader'), r = await pageCanvas({ buf: await d.file.arrayBuffer(), isPdf: d.kind === 'pdf', type: d.mime }, page, 1400)
        if (live) setImg({ url: r.canvas.toDataURL('image/jpeg', 0.85), k: r.canvas.width / (d.method === 'ocr' ? 595 : r.wide), w: r.canvas.width, h: r.canvas.height, pages: r.pages })
      } catch { if (live) setErr('The page could not be drawn.') }
    })()
    return () => { live = false }
  }, [d, page])
  useEffect(() => { box.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k) }, [onClose])
  const here = marks.filter((m) => m.at.page === page)
  return createPortal(
    <div className="fixed inset-0 z-[90] flex flex-col bg-black/60 p-3 sm:p-6" onClick={onClose}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={d.file.name} className="mx-auto flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-card bg-surface outline-none" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-[13px] text-text"><b className="min-w-0 break-words">{d.file.name}</b>
          <span className="flex items-center gap-2">{!!img && img.pages > 1 && <><button type="button" className="ops-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {img.pages}</span><button type="button" className="ops-btn" disabled={page >= img.pages} onClick={() => setPage(page + 1)}>Next</button></>}<button type="button" className="ops-btn" onClick={onClose}>Close</button></span></div>
        <div className="overflow-auto bg-white">
          {err ? <p className="p-6 text-[13px]" role="alert">{err}</p> : !img ? <span className="shimmer block h-96" /> : <div className="relative">
            <img src={img.url} alt={`Page ${page} of ${d.file.name}`} className="block w-full" />
            {here.map((m, i) => <span key={i} data-testid="doc-drop-mark" className="absolute rounded-sm" style={{ left: `${((m.at.x * img.k - 6) / img.w) * 100}%`, top: `${((img.h - (m.at.y + 11) * img.k) / img.h) * 100}%`, width: `${((m.at.w * img.k + 12) / img.w) * 100}%`, height: `${((16 * img.k) / img.h) * 100}%`, background: 'rgba(255,196,0,.35)', outline: '2px solid #d99000' }}>
              <span className="absolute left-full top-0 ml-1 whitespace-nowrap rounded-sm px-1 text-[11px] font-semibold" style={{ background: '#d99000', color: '#fff' }}>{m.tag}</span></span>)}
          </div>}
        </div>
      </div>
    </div>, document.body)
}
