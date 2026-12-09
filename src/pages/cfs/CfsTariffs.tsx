import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useCfsTenant, useCfsUi, useRows, fmtDate, todayIso, inr } from '../../lib/cfs/core'
import { Card, Chip, ErrorLine, Input, Lab, Select, Table, Td, Tr, Note } from '../../components/cfs/ui'

export interface Tariff { id: string; customer_id: string | null; customer_name: string; partner_code: string; name: string; version: number; start_date: string; free_days: number | null; storage_rate: number | null; status: string; source: string | null; notes: string | null }
export interface TLine { id: string; tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface TAddon { id: string; tariff_id: string; code: string; label: string; size: string | null; unit: string | null; rate: number | null; multiplier: number | null }

/** Tariffs (money screen: Admin and the Accounts preset). A rate change never edits a tariff: it makes a new version with a start date; old invoices keep the rate they were issued at. */
export function CfsTariffs({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const { cfs } = useCfsUi()
  const tariffs = useRows<Tariff>('cfs_tariffs', { order: 'customer_name', asc: true })
  const lines = useRows<TLine>('cfs_tariff_lines', { limit: 5000 })
  const addons = useRows<TAddon>('cfs_tariff_addons', { limit: 5000 })
  const customers = useRows<{ id: string; name: string }>('cfs_customers', { select: 'id, name', order: 'name', asc: true })
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<Tariff | null>(null)
  const [adding, setAdding] = useState(false)
  const list = useMemo(() => tariffs.rows.filter((t) => cfs === 'all' || t.partner_code === cfs), [tariffs.rows, cfs])
  const sel = tariffs.rows.find((t) => t.id === open) ?? null
  const reload = () => { tariffs.reload(); lines.reload(); addons.reload() }
  return (
    <>
      <div className="mb-4 flex items-center justify-between"><p className="text-[13px] text-mut">One tariff per customer per CFS, with versions and a start date. Storage rate per day is optional per customer; when empty it is typed on the invoice.</p>{canEdit && <Button onClick={() => setAdding(true)}>New tariff</Button>}</div>
      <ErrorLine msg={tariffs.error} />
      <Table head={['Customer', 'CFS', 'Version', 'Start', 'Free days', 'Storage/day', 'Lines', 'Status']} loading={tariffs.loading} empty="No tariffs yet.">
        {list.map((t) => (
          <Tr key={t.id} onClick={() => setOpen(t.id === open ? null : t.id)}>
            <Td bold>{t.customer_name}</Td><Td>{t.partner_code}</Td><Td>v{t.version}</Td><Td>{fmtDate(t.start_date)}</Td><Td>{t.free_days ?? ''}</Td><Td>{t.storage_rate ?? ''}</Td>
            <Td>{lines.rows.filter((l) => l.tariff_id === t.id).length}</Td><Td><Chip tone={t.status === 'active' ? 'green' : 'gray'}>{t.status === 'active' ? 'Active' : 'Old version'}</Chip></Td>
          </Tr>
        ))}
      </Table>
      {sel && (
        <Card className="mt-5" title={`${sel.name} · v${sel.version}`} right={sel.source ?? ''}>
          {sel.notes && <Note tone="amber">{sel.notes}</Note>}
          <div className="grid gap-5 lg:grid-cols-2">
            <div>
              <h3 className="mb-2 text-[13px] font-semibold text-mut">Handling and delivery</h3>
              <Table head={['Cargo', 'Delivery', 'Type', 'Size', 'Rate', 'Free days']}>
                {lines.rows.filter((l) => l.tariff_id === sel.id).sort((a, b) => (a.delivery + a.jo_type + a.size).localeCompare(b.delivery + b.jo_type + b.size)).map((l) => (
                  <Tr key={l.id}><Td>{l.cargo_type}</Td><Td>{l.delivery}</Td><Td>{l.jo_type}</Td><Td>{l.size} ft</Td><Td right>{l.rate == null ? '' : inr(l.rate)}</Td><Td>{l.free_days ?? ''}</Td></Tr>
                ))}
              </Table>
            </div>
            <div>
              <h3 className="mb-2 text-[13px] font-semibold text-mut">Add-ons and rules</h3>
              <Table head={['Charge', 'Size', 'Unit', 'Rate']}>
                {addons.rows.filter((a) => a.tariff_id === sel.id).map((a) => (
                  <Tr key={a.id}><Td>{a.label}</Td><Td>{a.size ? `${a.size} ft` : ''}</Td><Td>{a.unit}</Td><Td right>{a.multiplier ? `${a.multiplier}×` : a.rate == null ? <span className="text-mut">to be set</span> : a.code === 'size45_pct' ? `${a.rate}%` : inr(a.rate)}</Td></Tr>
                ))}
              </Table>
            </div>
          </div>
          {canEdit && sel.status === 'active' && <div className="mt-4"><Button variant="secondary" onClick={() => setEditing(sel)}>New version (change rates)</Button></div>}
        </Card>
      )}
      {editing && <NewVersion t={editing} lines={lines.rows.filter((l) => l.tariff_id === editing.id)} addons={addons.rows.filter((a) => a.tariff_id === editing.id)} tenant={tenant!} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
      {adding && <NewTariff tenant={tenant!} customers={customers.rows} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); reload(); setOpen(id) }} />}
    </>
  )
}

function NewVersion({ t, lines, addons, tenant, onClose, onDone }: { t: Tariff; lines: TLine[]; addons: TAddon[]; tenant: string; onClose: () => void; onDone: () => void }) {
  const [start, setStart] = useState(todayIso())
  const [free, setFree] = useState(String(t.free_days ?? ''))
  const [stor, setStor] = useState(t.storage_rate == null ? '' : String(t.storage_rate))
  const [lr, setLr] = useState<Record<string, string>>({})
  const [ar, setAr] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setLr(Object.fromEntries(lines.map((l) => [l.id, l.rate == null ? '' : String(l.rate)]))); setAr(Object.fromEntries(addons.map((a) => [a.id, a.rate == null ? '' : String(a.rate)]))) }, [t.id]) // eslint-disable-line
  const n = (s: string) => (s.trim() === '' ? null : Number(s))
  const save = async () => {
    if (start <= t.start_date) { setErr('The new version must start after the current one.'); return }
    const { data: h, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: t.customer_id, customer_name: t.customer_name, partner_code: t.partner_code, name: t.name, version: t.version + 1, start_date: start, free_days: n(free), storage_rate: n(stor), source: `New version of v${t.version}` }).select('id').single()
    if (error) { setErr(error.message); return }
    const a = await supabase.from('cfs_tariff_lines').insert(lines.map((l) => ({ tenant_id: tenant, tariff_id: h.id, cargo_type: l.cargo_type, delivery: l.delivery, jo_type: l.jo_type, size: l.size, item_name: l.item_name, rate: n(lr[l.id] ?? ''), free_days: l.free_days })))
    const b = await supabase.from('cfs_tariff_addons').insert(addons.map((x) => ({ tenant_id: tenant, tariff_id: h.id, code: x.code, label: x.label, size: x.size, unit: x.unit, rate: n(ar[x.id] ?? ''), multiplier: x.multiplier })))
    if (a.error || b.error) { setErr((a.error ?? b.error)!.message); return }
    await supabase.from('cfs_tariffs').update({ status: 'old' }).eq('id', t.id)
    toast(`Version ${t.version + 1} saved`); onDone()
  }
  return (
    <Modal open onClose={onClose} title={`New version of ${t.customer_name}`} subtitle={`${t.partner_code} CFS. The old version stays for invoices already issued.`} wide footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save new version</Button></div>}>
      <ErrorLine msg={err} />
      <div className="mb-4 grid gap-4 sm:grid-cols-2"><Lab label="Starts on"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Lab><Lab label="Free days"><Input value={free} onChange={(e) => setFree(e.target.value)} /></Lab><Lab label="Storage rate per day (optional)"><Input inputMode="decimal" value={stor} onChange={(e) => setStor(e.target.value)} /></Lab></div>
      <div className="grid gap-2 sm:grid-cols-2">
        {lines.map((l) => <Lab key={l.id} label={`${l.delivery} · ${l.jo_type} · ${l.size} ft`}><Input inputMode="decimal" value={lr[l.id] ?? ''} onChange={(e) => setLr({ ...lr, [l.id]: e.target.value })} /></Lab>)}
        {addons.filter((a) => !a.multiplier).map((a) => <Lab key={a.id} label={`${a.label}${a.size ? ` · ${a.size} ft` : ''}`}><Input inputMode="decimal" value={ar[a.id] ?? ''} onChange={(e) => setAr({ ...ar, [a.id]: e.target.value })} /></Lab>)}
      </div>
    </Modal>
  )
}

function NewTariff({ tenant, customers, onClose, onDone }: { tenant: string; customers: { id: string; name: string }[]; onClose: () => void; onDone: (id: string) => void }) {
  const [cust, setCust] = useState('')
  const [cfs, setCfs] = useState('MSWC')
  const [free, setFree] = useState('10')
  const [stor, setStor] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    const c = customers.find((x) => x.id === cust)
    if (!c) { setErr('Pick the customer.'); return }
    const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: c.id, customer_name: c.name, partner_code: cfs, name: `${c.name} · ${cfs}`, free_days: Number(free) || null, storage_rate: stor.trim() === '' ? null : Number(stor), source: 'Created in the app' }).select('id').single()
    if (error) { setErr(error.message); return }
    const sizes = ['20', '40']
    await supabase.from('cfs_tariff_lines').insert(['Factory destuff', 'Dock destuff'].flatMap((d) => ['DPD', 'Non-DPD'].flatMap((jo) => sizes.map((size) => ({ tenant_id: tenant, tariff_id: data.id, cargo_type: 'General', delivery: d, jo_type: jo, size, rate: null, free_days: Number(free) || null })))))
    toast('Tariff created: now enter the rates with New version'); onDone(data.id)
  }
  return (
    <Modal open onClose={onClose} title="New tariff" subtitle="One per customer per CFS" footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Create</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4">
        <Lab label="Customer"><Select value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Pick…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Lab>
        <Lab label="CFS"><Select value={cfs} onChange={(e) => setCfs(e.target.value)}><option>MSWC</option><option>DRT</option></Select></Lab>
        <Lab label="Free days"><Input value={free} onChange={(e) => setFree(e.target.value)} /></Lab>
        <Lab label="Storage rate per day (optional)"><Input inputMode="decimal" value={stor} onChange={(e) => setStor(e.target.value)} /></Lab>
      </div>
    </Modal>
  )
}
