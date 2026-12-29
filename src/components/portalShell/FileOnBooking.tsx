import { useCallback, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { PortalFile } from '../../lib/portalFiles'
import { REQUEST_FILE_BUCKET } from './portalApi'
import { findBookings, judge, readDropped, useDocDrop } from '../../lib/docDrop'
import { sortBooking, typeLabel, type Place } from '../../lib/dropSort'
import { Row, type Item, type Step } from '../home/DocDropCard'

/**
 * Portal requests: a paper the customer or agent sent is filed on the booking the request is about, without downloading and uploading it again. It is read
 * and filed by Doc Drop's own doors (lib/docDrop.ts), so the kind of paper, the checks and Undo are the same, and only people who have Doc Drop see it.
 * The person always says yes first. A paper that carries another booking's number shows both bookings.
 */
let nextKey = 1
const tight = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '')

export function FileOnBooking({ files, refNo }: { files: PortalFile[]; refNo: string }) {
  const may = useDocDrop()
  const [items, setItems] = useState<(Item & { path: string })[]>([])
  const set = useCallback((key: number, step: Step) => setItems((l) => l.map((x) => (x.key === key ? { ...x, step } : x))), [])
  if (!may || !files.length) return null

  const start = async (f: PortalFile) => {
    const key = nextKey++
    setItems((l) => [...l.filter((x) => x.path !== f.path), { key, path: f.path, file: new File([], f.name), step: { s: 'work', text: 'Reading…' } }])
    const bad = (text: string) => set(key, { s: 'bad', text })
    try {
      const { data, error } = await supabase.storage.from(REQUEST_FILE_BUCKET).download(f.path)
      if (error || !data) return bad('Not filed. The file could not be opened just now. Try again.')
      const file = new File([data], f.name, { type: data.type })
      const d = await readDropped(file, (text) => set(key, { s: 'work', text }))
      if ('error' in d) return bad(d.error)
      const no = tight(refNo), at = sortBooking([{ no, kind: 'name' }], await findBookings([no]), null), here: Place | undefined = [...at.sure, ...at.maybe].find((p) => tight(p.ref) === no)
      if (!here) return bad(`Not filed. ${refNo} is not among the bookings you may open.`)
      const v = await judge(d), others = [...v.where.sure, ...v.where.maybe].filter((p) => p.id !== here.id && [...p.hows].some((h) => h !== 'container')), type = v.sorted.sure
      const ask = others.length ? `The number of ${others[0].ref} is printed on this paper, and the request is about ${here.ref}. Which one is it for?`
        : !here.live ? `${here.ref} is closed or cancelled. File it there?`
          : v.ask && type && v.where.sure[0]?.id === here.id ? v.ask
            : type ? `File it on ${here.ref} as ${typeLabel(type)}?` : `What is this document? It goes on ${here.ref}.`
      set(key, { s: 'ask', d, v: { sorted: v.sorted, lost: false, ask, where: { ...v.where, sure: others.length ? [] : [here], maybe: others.length ? [here, ...others] : [], ask } } })
    } catch (e) { bad(`Not filed. ${e instanceof Error && e.message ? e.message : 'Try again.'}`) }
  }
  return (
    <div className="mt-2 space-y-2" data-testid="file-on-booking">
      {files.map((f) => {
        const it = items.find((x) => x.path === f.path), hide = () => setItems((l) => l.filter((x) => x.path !== f.path))
        return it ? <div key={f.path} className="rounded-btn border border-border bg-surface px-3 py-2"><Row it={it} set={(k, s) => (s.s === 'skipped' ? hide() : set(k, s))} close={hide} /></div>
          : <button key={f.path} type="button" className="block min-h-8 text-left text-[13px] font-semibold text-link hover:underline" onClick={() => void start(f)}>File {files.length > 1 ? f.name : 'it'} on {refNo}</button>
      })}
    </div>
  )
}
