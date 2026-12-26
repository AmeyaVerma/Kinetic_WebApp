import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { FREE_CLOCKS, type FreeClock } from '../../lib/klFreeDays'
import { bkDate, todayIst } from '../rks-booking/ui'
import { Card, CardHeader } from '../ui/Card'
import { Button } from '../ui/Button'
import { DateInput } from '../ui/DateInput'

interface Std { clock: FreeClock; group: string | null; label: string | null; port: string | null; days: number | null; from: string; by: string | null }
interface Data { rows: Std[]; groups: { key: string; label: string }[]; ports: string[] }
const SAID: Record<FreeClock, string> = { p: 'Exports, our own containers. After these days our container detention starts.', o: 'Exports, at the port of loading, until the container is loaded.', t: 'From the day of discharge until the empty is back.' }

/** The company's standard free days by container type and origin port: the one place they are kept (SQL 3571). Everyone reads them, an Admin changes them with a from-date. */
export function KlFreeStandards({ admin }: { admin: boolean }) {
  const [d, setD] = useState<Data | null>(null), [err, setErr] = useState('')
  const [open, setOpen] = useState(false), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false)
  const today = todayIst()
  const [clock, setClock] = useState<FreeClock>('t'), [group, setGroup] = useState(''), [port, setPort] = useState(''), [days, setDays] = useState(''), [from, setFrom] = useState(today)
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('kl_free_standards'); if (error) setErr(`The standards could not be read: ${error.message}`); else setD(data as Data | null) }, [])
  useEffect(() => { void load() }, [load])
  const shown = useMemo(() => FREE_CLOCKS.map((c) => {
    const rows = (d?.rows ?? []).filter((r) => r.clock === c.key), key = (r: Std) => `${r.group ?? ''}|${r.port ?? ''}`
    const now = rows.filter((r) => r.from <= today).filter((r, i, all) => all.findIndex((x) => key(x) === key(r)) === i && r.days !== null)
    const later = rows.filter((r) => r.from > today)
    const have = new Set(now.map((r) => r.group)), none = have.has(null) ? [] : (d?.groups ?? []).filter((g) => !have.has(g.key)).map((g) => g.label)
    return { ...c, now, later, none }
  }), [d, today])
  const close = () => { setOpen(false); setErr('') }
  const wasOpen = useRef(false) // closing gives the focus back to the button
  useEffect(() => { if (wasOpen.current && !open) document.getElementById('kl-std-change')?.focus(); wasOpen.current = open }, [open])
  const save = async () => {
    if (clock !== 'p' && !group) { setErr('Choose the container type.'); return }
    if (clock === 'o' && !port.trim()) { setErr('Type the origin port.'); return }
    if (!/^\d{1,3}$/.test(days.trim()) || +days > 120) { setErr('Free days are a whole number from 0 to 120.'); return }
    if (!from) { setErr('Give the date it starts.'); return }
    setBusy(true); setErr('')
    const { error } = await supabase.rpc('kl_free_standard_save', { p_clock: clock, p_group: group || null, p_port: clock === 'o' ? port : null, p_days: +days, p_from: from })
    setBusy(false)
    if (error) { setErr(error.message); return }
    setMsg(`Saved. Bookings dated from ${bkDate(from, true)} take it; earlier bookings keep theirs.`); setDays(''); void load(); close()
  }
  const sel = 'bk-input !h-10 mt-1 block', lab = 'text-[12px] font-medium text-text-2'
  return (
    <Card>
      <CardHeader title="Standard free days" action={admin && !open ? <Button id="kl-std-change" size="sm" variant="secondary" className="max-md:min-h-10" onClick={() => { setMsg(''); setOpen(true) }}>Change a standard</Button> : undefined} />
      <p className="-mt-1 px-5 text-[12.5px] text-text-muted">A new booking takes these by its container types and port of loading, and each number can be typed over on the booking. Calendar days, the first day included.</p>
      {d === null && !err && <p className="px-5 py-4 text-[13px] text-text-muted">Loading…</p>}
      {d && <dl className="grid gap-x-8 gap-y-4 px-5 pb-5 pt-3 md:grid-cols-3" data-testid="kl-standards">
        {shown.map((c) => (
          <div key={c.key} className="min-w-0">
            <dt className="text-[13px] font-semibold text-text">{c.label}</dt>
            <dd className="text-[12px] text-text-muted">{SAID[c.key]}</dd>
            {c.now.map((r) => <dd key={`${r.group}${r.port}`} className="mt-1 flex justify-between gap-3 border-b border-border py-1 text-[13px]"><span className="text-text-2">{[r.label ?? 'Every container type', r.port].filter(Boolean).join(', ')}</span><b className="font-semibold tabular-nums text-text">{r.days}</b></dd>)}
            {c.later.map((r) => <dd key={`l${r.group}${r.port}${r.from}`} className="mt-1 text-[12px] text-text-2">From {bkDate(r.from, true)}: {[r.label ?? 'every container type', r.port].filter(Boolean).join(', ')} {r.days ?? 'none'}</dd>)}
            {c.none.length > 0 && <dd className="mt-2 text-[12px] text-text-muted">Not set: {c.none.join(', ')}.{c.key === 'o' ? ' Ports not listed are not set either.' : ''}</dd>}
          </div>
        ))}
      </dl>}
      {open && (
        <form className="border-t border-border px-5 py-4" onSubmit={(e) => { e.preventDefault(); void save() }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }}>
          <div className="flex flex-wrap items-end gap-3">
            <label className={lab}>Which free days<select autoFocus className={sel} value={clock} onChange={(e) => setClock(e.target.value as FreeClock)}>{FREE_CLOCKS.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
            <label className={lab}>Container type<select className={sel} value={group} onChange={(e) => setGroup(e.target.value)}><option value="">{clock === 'p' ? 'Every container type' : 'Choose'}</option>{(d?.groups ?? []).map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select></label>
            {clock === 'o' && <label className={lab}>Origin port<input className={`${sel} !w-48`} list="kl-std-ports" value={port} onChange={(e) => setPort(e.target.value)} /><datalist id="kl-std-ports">{(d?.ports ?? []).map((p) => <option key={p} value={p} />)}</datalist></label>}
            <label className={lab}>Free days<input className={`${sel} !w-24`} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} aria-invalid={!!err || undefined} aria-describedby={err ? 'kl-std-err' : undefined} /></label>
            <label className={lab}>From<DateInput aria-label="From" className="mt-1 w-40" min={today} value={from} onChange={setFrom} /></label>
            <Button type="submit" disabled={busy} className="max-md:min-h-10">{busy ? 'Saving…' : 'Save'}</Button>
            <Button type="button" variant="ghost" className="max-md:min-h-10" onClick={close}>Cancel</Button>
          </div>
        </form>
      )}
      {err && <p id="kl-std-err" role="alert" className="px-5 pb-4 text-[13px] font-medium text-danger">{err}</p>}
      <p role="status" className={msg ? 'px-5 pb-4 text-[13px] text-ok' : 'sr-only'}>{msg}</p>
    </Card>
  )
}
