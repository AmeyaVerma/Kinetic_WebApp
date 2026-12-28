import { stopAtBadDate } from '../../lib/badDate'
import { useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useCfsTenant, useRows, fmtDate, inr, todayIso } from '../../lib/cfs/core'
import { Pick } from '../../components/cfs/Pickers'
import { ErrorLine, Input, Lab, Note, Table, Td, Tr } from '../../components/cfs/ui'
import { isSaved } from '../../lib/cfs/tariff'
import type { Slab } from '../../lib/cfs/charges'
import { SlabTable, TariffForm, storageWords } from './TariffForm'
import { dropTariff, type TAddon, type TLine, type Tariff } from './CfsTariffs'

/**
 * Change 7 (Siddharth 21 Dec): the customer's own tariff inside its master. One tariff per CFS (MSWC, DRT), with versions.
 * "Use tariff from" copies another customer's tariff (its rates, free days and storage) onto this customer, as a tariff of its own.
 */
export function CustomerTariff({ customer, canEdit }: { customer: { id: string; name: string }; canEdit: boolean }) {
  const tenant = useCfsTenant()
  const all = useRows<Tariff>('cfs_tariffs', { order: 'customer_name', asc: true, limit: 3000 })
  const lines = useRows<TLine>('cfs_tariff_lines', { limit: 10000 })
  const addons = useRows<TAddon>('cfs_tariff_addons', { limit: 10000 })
  const slabs = useRows<Slab>('cfs_tariff_slabs', { limit: 5000 })
  const [cfs, setCfs] = useState<string>('')
  const [copy, setCopy] = useState(false)
  const [editing, setEditing] = useState<{ t: Tariff; asNew: boolean } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const mine = useMemo(() => all.rows.filter((t) => isSaved(t) && !t.standard_for && (t.customer_id === customer.id || (!t.customer_id && t.customer_name === customer.name))), [all.rows, customer])
  const cfsList = [...new Set(mine.map((t) => t.partner_code))].sort()
  const sel = cfs || cfsList[0] || ''
  const cur = mine.filter((t) => t.partner_code === sel).sort((a, b) => b.version - a.version)
  const active = cur.find((t) => t.status === 'active') ?? cur[0] ?? null
  const reload = () => { all.reload(); lines.reload(); addons.reload(); slabs.reload() }

  const create = async (code: string) => {
    setErr(null)
    const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: customer.id, customer_name: customer.name, partner_code: code, name: `${customer.name} · ${code}`, free_days: null, storage_rate: null, source: 'Created in the customer master' }).select('*').single()
    if (error) { setErr(error.message); return }
    const l = await supabase.from('cfs_tariff_lines').insert(['Factory destuff', 'Dock destuff'].flatMap((d) => ['DPD', 'Non-DPD'].flatMap((jo) => ['20', '40'].map((size) => ({ tenant_id: tenant, tariff_id: data.id, cargo_type: 'General', delivery: d, jo_type: jo, size, rate: null })))))
    if (l.error) { const kept = await dropTariff(data.id); setErr(`The tariff was not created: ${l.error.message}${kept}`); return }
    toast(`Tariff for ${code} made: enter the rates`); reload(); setCfs(code); setEditing({ t: data as Tariff, asNew: false })
  }

  return (
    <>
      <ErrorLine msg={err ?? all.error} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {cfsList.map((c) => <button key={c} type="button" className={`rounded-full px-3 py-1 text-[13px] ${sel === c ? 'bg-hov font-semibold' : 'text-mut'}`} onClick={() => setCfs(c)}>{c}</button>)}
        <span className="ml-auto flex flex-wrap gap-2">
          {canEdit && ['MSWC', 'DRT'].filter((c) => !cfsList.includes(c)).map((c) => <Button key={c} size="sm" variant="secondary" onClick={() => void create(c)}>+ Tariff for {c}</Button>)}
          {canEdit && <Button size="sm" variant="secondary" onClick={() => setCopy(true)}>Use tariff from…</Button>}
        </span>
      </div>
      {!active ? <Note>{customer.name} has no tariff yet. Make one for a CFS, or copy another customer’s with “Use tariff from”.</Note> : (
        <>
          <p className="mb-2 text-[12.5px] text-mut">{active.partner_code} · version {active.version} from {fmtDate(active.start_date)} · free days {active.free_days ?? '-'} · {storageWords(active, slabs.rows)}{active.edited_at ? ` · edited ${fmtDate(active.edited_at)}${active.edited_by_name ? ` by ${active.edited_by_name}` : ''}` : ''}{active.source ? ` · ${active.source}` : ''}</p>
          <div className="grid gap-4">
            <Table head={['Handling', 'Type', 'Size', 'Rate']}>
              {lines.rows.filter((l) => l.tariff_id === active.id).sort((a, b) => (a.delivery + a.jo_type + a.size).localeCompare(b.delivery + b.jo_type + b.size)).map((l) => <Tr key={l.id}><Td>{l.delivery}</Td><Td>{l.jo_type}</Td><Td>{l.size} ft</Td><Td right>{l.rate == null ? <span className="text-mut">not set</span> : inr(l.rate)}</Td></Tr>)}
            </Table>
            <SlabTable t={active} slabs={slabs.rows} />
            <Table head={['Charge', 'Size', 'Rate']} empty="No other charges yet.">
              {addons.rows.filter((a) => a.tariff_id === active.id).map((a) => <Tr key={a.id}><Td>{a.label}</Td><Td>{a.size ? `${a.size} ft` : ''}</Td><Td right>{a.multiplier ? `${a.multiplier}×` : a.rate == null ? <span className="text-mut">not set</span> : a.code === 'size45_pct' ? `${a.rate}%` : inr(a.rate)}</Td></Tr>)}
            </Table>
          </div>
          {canEdit && active.status === 'active' && <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => setEditing({ t: active, asNew: false })}>Edit rates</Button><Button size="sm" variant="secondary" onClick={() => setEditing({ t: active, asNew: true })}>New version</Button></div>}
          {cur.length > 1 && <p className="mt-2 text-[12px] text-mut">Older versions: {cur.filter((t) => t.id !== active.id).map((t) => `v${t.version} from ${fmtDate(t.start_date)}`).join(', ')}. Invoices already made keep their rates.</p>}
        </>
      )}
      {editing && <TariffForm t={editing.t} asNew={editing.asNew} lines={lines.rows.filter((l) => l.tariff_id === editing.t.id)} addons={addons.rows.filter((a) => a.tariff_id === editing.t.id)} slabs={slabs.rows} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
      {copy && <CopyTariff to={customer} all={all.rows.filter((t) => !t.standard_for)} lines={lines.rows} addons={addons.rows} slabs={slabs.rows} mine={mine} onClose={() => setCopy(false)} onDone={(code) => { setCopy(false); reload(); setCfs(code) }} />}
    </>
  )
}

/** "Use tariff from": pick the customer to copy from and which CFS; this customer gets the same rates as a tariff of its own (a new version if it already has one). */
function CopyTariff({ to, all, lines, addons, slabs, mine, onClose, onDone }: { to: { id: string; name: string }; all: Tariff[]; lines: TLine[]; addons: TAddon[]; slabs: Slab[]; mine: Tariff[]; onClose: () => void; onDone: (cfs: string) => void }) {
  const tenant = useCfsTenant()
  const sources = useMemo(() => all.filter((t) => t.status === 'active' && t.customer_id !== to.id), [all, to.id])
  const [src, setSrc] = useState('')
  const [start, setStart] = useState(todayIso())
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const s = sources.find((t) => t.id === src)
  const prev = s ? mine.filter((t) => t.partner_code === s.partner_code).sort((a, b) => b.version - a.version)[0] : undefined
  const go = async () => {
    if (stopAtBadDate()) return
    if (!s) { setErr('Pick the tariff to copy.'); return }
    if (prev && start <= prev.start_date) { setErr(`${to.name} already has a ${s.partner_code} tariff from ${fmtDate(prev.start_date)}. The copy must start after that.`); return }
    setBusy(true); setErr(null)
    const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: to.id, customer_name: to.name, partner_code: s.partner_code, name: `${to.name} · ${s.partner_code}`, version: (prev?.version ?? 0) + 1, start_date: start, free_days: s.free_days, storage_rate: s.storage_rate, storage_from: s.storage_from, source: `Copied from ${s.customer_name} v${s.version}`, notes: s.notes }).select('id').single()
    if (error) { setErr(error.message); setBusy(false); return }
    const a = await supabase.from('cfs_tariff_lines').insert(lines.filter((l) => l.tariff_id === s.id).map((l) => ({ tenant_id: tenant, tariff_id: data.id, cargo_type: l.cargo_type, delivery: l.delivery, jo_type: l.jo_type, size: l.size, item_name: l.item_name, rate: l.rate, free_days: l.free_days })))
    const ad = addons.filter((x) => x.tariff_id === s.id)
    const b = ad.length ? await supabase.from('cfs_tariff_addons').insert(ad.map((x) => ({ tenant_id: tenant, tariff_id: data.id, code: x.code, label: x.label, size: x.size, unit: x.unit, rate: x.rate, multiplier: x.multiplier }))) : { error: null }
    const sl = slabs.filter((x) => x.tariff_id === s.id)
    const c = sl.length ? await supabase.from('cfs_tariff_slabs').insert(sl.map((x) => ({ tenant_id: tenant, tariff_id: data.id, day_from: x.day_from, day_to: x.day_to, rate20: x.rate20, rate40: x.rate40 }))) : { error: null }
    if (a.error || b.error || c.error) { const kept = await dropTariff(data.id); setErr(`Nothing was changed: ${(a.error ?? b.error ?? c.error)!.message}${kept}`); setBusy(false); return }
    if (prev) {
      const o = await supabase.from('cfs_tariffs').update({ status: 'old' }).eq('id', prev.id)
      if (o.error) { const kept = await dropTariff(data.id); setErr(`Nothing was changed: ${o.error.message}${kept}`); setBusy(false); return }
    }
    setBusy(false); toast(`${to.name} now uses ${s.customer_name}’s ${s.partner_code} rates`); onDone(s.partner_code)
  }
  return (
    <Modal open onClose={onClose} title={`Use tariff from another customer`} subtitle={`The rates are copied onto ${to.name} as its own tariff. Later changes to either one do not touch the other.`}
      footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void go()} disabled={busy || !s}>{busy ? 'Copying…' : 'Copy tariff'}</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4">
        <Lab label="Use tariff from"><Pick noun="tariff" placeholder="Pick a customer’s tariff…" value={src} onChange={setSrc} opts={sources.map((t) => ({ id: t.id, name: `${t.customer_name} · ${t.partner_code}`, sub: `v${t.version} from ${fmtDate(t.start_date)}` }))} /></Lab>
        <Lab label="Starts on"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Lab>
        {s && <p className="text-[12.5px] text-mut">{lines.filter((l) => l.tariff_id === s.id).length} handling rates and {addons.filter((a) => a.tariff_id === s.id).length} other charges · free days {s.free_days ?? '-'}{prev ? ` · ${to.name}’s current ${s.partner_code} tariff (v${prev.version}) is kept for invoices already made` : ''}.</p>}
      </div>
    </Modal>
  )
}
