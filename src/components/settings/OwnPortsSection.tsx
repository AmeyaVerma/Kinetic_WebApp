import { useCallback, useEffect, useState } from 'react'
import { Anchor } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { findPorts } from '../../lib/ports'
import { Card, CardHeader } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Button } from '../ui/Button'
import { Modal } from '../ui/Modal'
import { DateInput } from '../ui/DateInput'
import { AdminOnlyTag } from '../ui/AdminOnlyTag'
import { DialogFocus } from '../kinetic/DialogFocus'
import { loadOwnPorts } from '../kinetic/useOwnPorts'
import { fmtDate } from '../../lib/dates'
import { portShown } from '../../lib/portDisplay'
import { todayIst } from '../../pages/kinetic/klHomeData'
import type { OwnPort } from '../../lib/klOwnPorts'

const label = 'block text-fs-caption font-medium text-text-2'
const box = 'mt-1 w-full rounded-input border border-border bg-surface px-3 py-2 text-fs-body text-text focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent max-md:min-h-[40px]'
const tap = 'max-md:min-h-[40px]'
const span = (p: OwnPort) => (p.to && p.from && p.to < p.from ? 'Taken off before it started' : `${p.from ? `From ${fmtDate(p.from)}` : 'Always'}${p.to ? `${p.from ? '' : ','} until ${fmtDate(p.to)}` : ''}`)

const portsFor = async (typed: string) => (await findPorts(/\(([A-Z0-9]{5})\)\s*$/i.exec(typed)?.[1] ?? typed, 30)).rows.filter((p) => !p.pending)

/**
 * Ports where we are the agent (SQL 3545; owner, 26 Dec: "we will be the agent at nhava sheva and mundra always"). Admins of Kinetic. No agreement, SOA, commission
 * or share for an outside agent at these ports, and none is asked for on a booking. A port is ended with a day and a reason, never deleted.
 */
export function OwnPortsSection() {
  const [rows, setRows] = useState<OwnPort[] | null>(null)
  const [ports, setPorts] = useState<{ id: string; name: string; code: string | null }[]>([])
  const [typed, setTyped] = useState('')
  const [from, setFrom] = useState(todayIst())
  const [always, setAlways] = useState(false)
  const [end, setEnd] = useState<OwnPort | null>(null)
  const [on, setOn] = useState(todayIst())
  const [why, setWhy] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [bad, setBad] = useState<string | null>(null)
  const load = useCallback(async () => { const r = await loadOwnPorts(); if (!r.error) setRows(r.rows) }, [])
  useEffect(() => { void load() }, [load])
  // the list under the box: the ports that fit what is typed. A name picked from it ("Mundra (INMUN)") is looked up by its code
  useEffect(() => {
    let live = true
    const t = setTimeout(() => { void portsFor(typed).then((r) => { if (live) setPorts(r) }) }, 200)
    return () => { live = false; clearTimeout(t) }
  }, [typed])
  if (!rows) return null
  const shown = (p: { name: string; code: string | null }) => (p.code ? `${p.name} (${p.code})` : p.name)
  const add = async () => {
    setMsg(null)
    const t = typed.trim().toLowerCase(), port = t ? (await portsFor(typed)).find((p) => [shown(p), p.name, p.code ?? ''].some((v) => !!t && v.toLowerCase() === t)) : undefined
    if (!port) { setMsg({ ok: false, text: t ? 'That port is not in the port master. Pick it from the list, or add it in Master data first.' : 'Choose the port first.' }); return }
    if (!always && !from) { setMsg({ ok: false, text: 'Type the first day, or tick Always.' }); return }
    setBusy(true)
    const { error } = await supabase.rpc('kl_own_port_add', { p_port: port.id, p_from: always ? null : from })
    setBusy(false)
    if (error) { setMsg({ ok: false, text: error.message }); return }
    setMsg({ ok: true, text: `${port.name} is on the list. No outside agent is asked for there ${always ? 'any more' : `from ${fmtDate(from)}`}.` }); setTyped(''); await load()
  }
  const finish = async () => {
    if (!end) return
    setBad(null); setBusy(true)
    const { error } = await supabase.rpc('kl_own_port_end', { p_id: end.id, p_on: on || null, p_reason: why })
    setBusy(false)
    if (error) { setBad(error.message); return }
    setMsg({ ok: true, text: `${end.name}: the last day is ${fmtDate(on)}. An outside agent can be chosen after it.` }); setEnd(null); await load()
  }
  return (
    <Card data-testid="own-ports">
      <CardHeader title={<span className="flex items-center gap-2"><Anchor size={16} aria-hidden="true" className="text-accent" /> Ports where we are the agent</span>} tag={<AdminOnlyTag />} />
      <div className="space-y-4 px-5 pb-5">
        <p className="text-fs-body text-text-2">Kinetic itself is the agent at these ports. No outside agent is asked for there, and none gets an agreement, a commission, a share or an SOA line. The agent’s share of the local charges there is ours. It goes by the booking date.</p>
        <ul className="divide-y divide-border rounded-card border border-border">
          {rows.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1 max-md:basis-full">
                <p className="text-fs-body font-semibold text-text">{portShown(p.name)}{p.code ? <span className="font-normal text-text-2"> ({p.code})</span> : null}</p>
                <p className="text-fs-caption text-text-2">{span(p)} · added by {p.added_by ?? 'an Admin'}, {fmtDate(p.added_at)}{p.ended_at ? ` · ended by ${p.ended_by ?? 'an Admin'}, ${fmtDate(p.ended_at)}: ${p.reason}` : ''}</p>
              </div>
              <Chip variant={p.live ? 'delivered' : 'arrived'}>{p.live ? 'We are the agent' : p.from && p.from > todayIst() && !p.to ? 'Not started yet' : 'Ended'}</Chip>
              {!p.ended_at && <Button size="sm" variant="ghost" className={tap} aria-label={`End ${p.name}`} onClick={() => { setEnd(p); setOn(todayIst()); setWhy(''); setBad(null) }}>End</Button>}
            </li>
          ))}
        </ul>
        <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto_auto]">
          <label className={label}>Add a port<input className={box} list="own-ports-master" value={typed} placeholder="Type a name or code from the port master" onChange={(e) => { setTyped(e.target.value); setMsg(null) }} /></label>
          <datalist id="own-ports-master">{ports.map((p) => <option key={p.id} value={shown(p)} />)}</datalist>
          <label className={label}>First day<div className="mt-1"><DateInput value={always ? '' : from} disabled={always} onChange={setFrom} aria-label="First day we are the agent there" /></div></label>
          <label className="flex min-h-[40px] items-center gap-2 text-fs-body text-text"><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> Always</label>
          <Button variant="secondary" className={tap} disabled={busy} onClick={() => void add()}>Add port</Button>
        </div>
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-fs-body ${msg.ok ? 'text-text' : 'text-danger'}`}>{msg.text}</p>}
      </div>
      {end && (
        <Modal open onClose={() => setEnd(null)} title={`End ${end.name}`} subtitle="After this day an outside agent can be the agent there again. Earlier bookings keep us."
          footer={<div className="flex w-full flex-wrap items-center justify-end gap-2">{bad && <p role="alert" className="mr-auto text-fs-body text-danger">{bad}</p>}<Button variant="ghost" className={tap} onClick={() => setEnd(null)}>Cancel</Button><Button className={tap} disabled={busy || !why.trim() || !on} onClick={() => void finish()}>End it</Button></div>}>
          <DialogFocus />
          <div className="space-y-3">
            <label className={label}>Last day we are the agent there<DateInput value={on} onChange={setOn} aria-label="Last day we are the agent there" /></label>
            <label className={label}>Reason<input className={box} value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          </div>
        </Modal>
      )}
    </Card>
  )
}
