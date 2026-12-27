import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useCfsTenant, useCfsUi, useRows, fmtDate, todayIso, inr } from '../../lib/cfs/core'
import { AddChargeModal, AddZohoPartyModal, Pick } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Select, Table, Td, Tr, Note } from '../../components/cfs/ui'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { askText } from '../../components/ui/askText'
import { NOT_SAVED, isSaved } from '../../lib/cfs/tariff'

export interface Tariff { id: string; customer_id: string | null; customer_name: string; partner_code: string; name: string; version: number; start_date: string; free_days: number | null; storage_rate: number | null; status: string; source: string | null; notes: string | null }
export interface TLine { id: string; tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface Charge { id: string; code: string; name: string; sac: string; gst_rate: number; mandatory: boolean; active: boolean; sort: number; group_name?: string | null; uom?: string | null; default_rate?: number | null; applies_to?: 'sales' | 'purchase' | 'both' | null; review_status?: string | null; added_by_name?: string | null }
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
  const list = useMemo(() => tariffs.rows.filter((t) => isSaved(t) && (cfs === 'all' || t.partner_code === cfs)), [tariffs.rows, cfs])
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

/** Sets aside a tariff that could not be saved whole, so no invoice ever reads it (tariffs are never deleted, by database rule). "old" alone is not enough: an older version prices older invoices.
    Returns a warning when even that failed. */
export async function dropTariff(id: string): Promise<string> {
  const { data, error } = await supabase.from('cfs_tariffs').update({ status: 'old', source: NOT_SAVED }).eq('id', id).select('id')
  return error || !data?.length ? ' An unfinished tariff was left behind: tell an Admin before invoicing.' : ''
}

export function NewVersion({ t, lines, addons, tenant, onClose, onDone }: { t: Tariff; lines: TLine[]; addons: TAddon[]; tenant: string; onClose: () => void; onDone: () => void }) {
  const defs = useRows<Charge>('cfs_charges', { order: 'sort', asc: true })
  const [extra, setExtra] = useState<{ code: string; label: string; rate: string }[]>([])
  const [pick, setPick] = useState('')
  const [addChg, setAddChg] = useState<string | null>(null)
  const free_ = defs.rows.filter((d) => d.active && d.applies_to !== 'purchase' && !addons.some((a) => a.code === d.code) && d.code !== 'handling' && !extra.some((e) => e.code === d.code))
  const [start, setStart] = useState(todayIso())
  const [free, setFree] = useState(String(t.free_days ?? ''))
  const [stor, setStor] = useState(t.storage_rate == null ? '' : String(t.storage_rate))
  const [lr, setLr] = useState<Record<string, string>>({})
  const [ar, setAr] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { setLr(Object.fromEntries(lines.map((l) => [l.id, l.rate == null ? '' : String(l.rate)]))); setAr(Object.fromEntries(addons.map((a) => [a.id, a.rate == null ? '' : String(a.rate)]))) }, [t.id]) // eslint-disable-line
  const n = (s: string) => (s.trim() === '' ? null : Number(s))
  const save = async () => {
    // a tariff made today has no rates yet, and its rates are entered with New version: that first one may start the same day
    const noRates = !lines.some((l) => l.rate != null) && !addons.some((a) => a.rate != null)
    if (start < t.start_date || (start === t.start_date && !noRates)) { setErr('The new version must start after the current one.'); return }
    const { data: h, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: t.customer_id, customer_name: t.customer_name, partner_code: t.partner_code, name: t.name, version: t.version + 1, start_date: start, free_days: n(free), storage_rate: n(stor), source: `New version of v${t.version}` }).select('id').single()
    if (error) { setErr(error.message); return }
    const a = await supabase.from('cfs_tariff_lines').insert(lines.map((l) => ({ tenant_id: tenant, tariff_id: h.id, cargo_type: l.cargo_type, delivery: l.delivery, jo_type: l.jo_type, size: l.size, item_name: l.item_name, rate: n(lr[l.id] ?? ''), free_days: l.free_days })))
    const b = await supabase.from('cfs_tariff_addons').insert([...addons.map((x) => ({ tenant_id: tenant, tariff_id: h.id, code: x.code, label: x.label, size: x.size, unit: x.unit, rate: n(ar[x.id] ?? ''), multiplier: x.multiplier })), ...extra.map((x) => ({ tenant_id: tenant, tariff_id: h.id, code: x.code, label: x.label, size: null, unit: 'per container', rate: n(x.rate), multiplier: null }))])
    if (a.error || b.error) { const kept = await dropTariff(h.id); setErr(`Nothing was changed: ${(a.error ?? b.error)!.message}${kept}`); return }
    const o = await supabase.from('cfs_tariffs').update({ status: 'old' }).eq('id', t.id)
    if (o.error) { const kept = await dropTariff(h.id); setErr(`Nothing was changed: ${o.error.message}${kept}`); return }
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
      <div className="mt-5 border-t border-line pt-4">
        <b className="mb-2 block text-[13px]">Other charges</b>
        {extra.map((x, i) => <Lab key={x.code} label={x.label}><div className="flex gap-2"><Input inputMode="decimal" value={x.rate} onChange={(e) => setExtra(extra.map((y, j) => (j === i ? { ...y, rate: e.target.value } : y)))} /><Button variant="secondary" size="sm" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>Remove</Button></div></Lab>)}
        <div className="mt-2 flex gap-2"><Pick className="w-full" noun="charge" placeholder="+ Add charge from the charge master…" value={pick} onChange={setPick} opts={free_.map((d) => ({ id: d.code, name: d.name }))} onAdd={(t) => setAddChg(t)} />
          <Button variant="secondary" size="sm" disabled={!pick} onClick={() => { const d = defs.rows.find((x) => x.code === pick); if (d) setExtra([...extra, { code: d.code, label: d.name, rate: '' }]); setPick('') }}>Add</Button></div>
      </div>
      {addChg !== null && <AddChargeModal initial={addChg} onClose={() => setAddChg(null)} onDone={(d) => { setExtra((p) => [...p, { code: d.code, label: d.name, rate: '' }]); defs.reload(); setAddChg(null) }} />}
    </Modal>
  )
}

export function NewTariff({ tenant, customers, onClose, onDone }: { tenant: string; customers: { id: string; name: string }[]; onClose: () => void; onDone: (id: string) => void }) {
  const [cust, setCust] = useState('')
  // 20 Dec: a customer added from the picker is used at once, before the list reloads
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]); const [addCust, setAddCust] = useState<string | null>(null)
  const [cfs, setCfs] = useState('MSWC')
  const [free, setFree] = useState('10')
  const [stor, setStor] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    const c = [...customers, ...added].find((x) => x.id === cust)
    if (!c) { setErr('Pick the customer.'); return }
    // one running tariff per customer per CFS: with two, a job order could take the wrong rates
    const same = await supabase.from('cfs_tariffs').select('version').eq('tenant_id', tenant).eq('customer_id', c.id).eq('partner_code', cfs).eq('status', 'active').limit(1)
    if (same.error) { setErr(same.error.message); return }
    if (same.data.length) { setErr(`${c.name} already has a ${cfs} tariff (version ${same.data[0].version}). Open it in the list and press New version.`); return }
    const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: c.id, customer_name: c.name, partner_code: cfs, name: `${c.name} · ${cfs}`, free_days: Number(free) || null, storage_rate: stor.trim() === '' ? null : Number(stor), source: 'Created in the app' }).select('id').single()
    if (error) { setErr(error.message); return }
    const sizes = ['20', '40']
    const l = await supabase.from('cfs_tariff_lines').insert(['Factory destuff', 'Dock destuff'].flatMap((d) => ['DPD', 'Non-DPD'].flatMap((jo) => sizes.map((size) => ({ tenant_id: tenant, tariff_id: data.id, cargo_type: 'General', delivery: d, jo_type: jo, size, rate: null, free_days: Number(free) || null })))))
    if (l.error) { const kept = await dropTariff(data.id); setErr(`The tariff was not created: ${l.error.message}${kept}`); return }
    toast('Tariff created: now enter the rates with New version'); onDone(data.id)
  }
  return (
    <Modal open onClose={onClose} title="New tariff" subtitle="One per customer per CFS" footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Create</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4">
        <Lab label="Customer"><Pick noun="customer" none="Pick…" value={cust} onChange={setCust} opts={[...customers, ...added].map((c) => ({ id: c.id, name: c.name }))} onAdd={(t) => setAddCust(t)} /></Lab>
        <Lab label="CFS"><Select value={cfs} onChange={(e) => setCfs(e.target.value)}><option>MSWC</option><option>DRT</option></Select></Lab>
        <Lab label="Free days"><Input value={free} onChange={(e) => setFree(e.target.value)} /></Lab>
        <Lab label="Storage rate per day (optional)"><Input inputMode="decimal" value={stor} onChange={(e) => setStor(e.target.value)} /></Lab>
      </div>
      {addCust !== null && <AddZohoPartyModal table="cfs_customers" initial={addCust} onClose={() => setAddCust(null)} onDone={(id, name) => { setAdded((p) => [...p, { id, name }]); setCust(id); setAddCust(null) }} />}
    </Modal>
  )
}

/** FJ4: the charge master. Every charge here can go on a tariff version, a sales invoice and a purchase bill; the three mandatory ones are added to every invoice. */
export function CfsChargeMaster({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const r = useRows<Charge>('cfs_charges', { order: 'sort', asc: true })
  const [f, setF] = useState({ name: '', sac: '996711', gst: '18' })
  const [err, setErr] = useState<string | null>(null)
  const add = async () => {
    if (!f.name.trim()) { setErr('Type the charge name.'); return }
    const code = 'x_' + f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
    const { error } = await supabase.from('cfs_charges').insert({ tenant_id: tenant, code, name: f.name.trim().toUpperCase(), sac: f.sac.trim() || '996711', gst_rate: Number(f.gst) || 0, sort: 200 + r.rows.length })
    if (error) { setErr(error.message.includes('duplicate') ? 'That charge already exists.' : error.message); return }
    toast('Charge added'); setErr(null); setF({ ...f, name: '' }); r.reload()
  }
  const toggle = async (c: Charge) => { const { error } = await supabase.from('cfs_charges').update({ active: !c.active }).eq('id', c.id); if (error) setErr(error.message); else r.reload() }
  const admin = useIsAdminView()
  const [edit, setEdit] = useState<Charge | null>(null)
  const review = async (c: Charge, d: 'approve' | 'decline') => {
    const why = d === 'decline' ? await askText(`Reason for declining ${c.name}`) : null
    if (d === 'decline' && !why) return
    const { error } = await supabase.rpc('cfs_master_review', { p_table: 'cfs_charges', p_id: c.id, p_decision: d, p_reason: why })
    if (error) setErr(error.message); else { toast(d === 'approve' ? 'Approved' : 'Declined'); r.reload() }
  }
  const use = (a?: string | null) => (a === 'sales' ? 'Sales' : a === 'purchase' ? 'Purchase' : 'Both')
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-[13px] text-mut">The RKS invoice items for a CFS: used on tariffs, invoices, notes and purchase bills. The GST rate of a line comes from here; only an Admin changes it. Weighment, Risk recovery and Fuel and congestion surcharge are mandatory on every sales invoice.</p>
        <ExportBar name="fedrex-charges" headers={['Code', 'Charge', 'Group', 'SAC', 'Unit', 'GST %', 'Default rate', 'Used on', 'Mandatory', 'Status']} rows={r.rows.map((c) => [c.code, c.name, c.group_name ?? '', c.sac, c.uom ?? 'NOS', c.gst_rate, c.default_rate ?? '', use(c.applies_to), c.mandatory ? 'Yes' : '', c.active ? 'Active' : 'Off'])} /></div>
      <ErrorLine msg={err ?? r.error} />
      <Table head={['Charge', 'Group', 'SAC', 'Unit', 'GST %', 'Default rate', 'Used on', 'Mandatory', 'Status', '']} loading={r.loading} empty="No charges yet.">
        {r.rows.map((c) => <Tr key={c.id} onClick={canEdit ? () => setEdit(c) : undefined}><Td bold>{c.name}{c.review_status === 'review' ? <> <Chip tone="amber" dot={false}>To review</Chip></> : null}</Td><Td>{c.group_name ?? ''}</Td><Td>{c.sac}</Td><Td>{c.uom ?? 'NOS'}</Td><Td right>{c.gst_rate}</Td><Td right>{c.default_rate != null ? inr(c.default_rate) : ''}</Td><Td>{use(c.applies_to)}</Td><Td>{c.mandatory ? <Chip tone="amber" dot={false}>Mandatory</Chip> : ''}</Td><Td><Chip tone={c.active ? 'green' : 'gray'}>{c.active ? 'Active' : 'Off'}</Chip></Td>
          <Td><span className="flex gap-1" onClick={(e) => e.stopPropagation()}>{admin && c.review_status === 'review' && <><Button size="sm" onClick={() => void review(c, 'approve')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => void review(c, 'decline')}>Decline</Button></>}{canEdit && !c.mandatory && c.code !== 'handling' && <Button size="sm" variant="secondary" onClick={() => toggle(c)}>{c.active ? 'Switch off' : 'Switch on'}</Button>}</span></Td></Tr>)}
      </Table>
      {canEdit && <Card className="mt-5" title="Add a charge"><div className="grid gap-4 sm:grid-cols-3"><Lab label="Charge name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab><Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab><Lab label="GST %"><Input inputMode="decimal" value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })} /></Lab></div><div className="mt-4"><Button onClick={add}>Add charge</Button></div></Card>}
      {edit && <ChargeEditModal c={edit} admin={admin} onClose={() => setEdit(null)} onDone={() => { setEdit(null); r.reload() }} />}
    </>
  )
}

/** Edit one charge: name, group, SAC, unit, default rate, sales or purchase use; GST rate by an Admin only (the server checks too). */
function ChargeEditModal({ c, admin, onClose, onDone }: { c: Charge; admin: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: c.name, group_name: c.group_name ?? '', sac: c.sac, uom: c.uom ?? 'NOS', default_rate: c.default_rate != null ? String(c.default_rate) : '', applies_to: c.applies_to ?? 'both', gst_rate: String(c.gst_rate) })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setErr('Type the charge name.'); return }
    const row: Record<string, unknown> = { name: f.name.trim().toUpperCase(), group_name: f.group_name.trim() || null, sac: f.sac.trim() || '996711', uom: f.uom.trim().toUpperCase() || 'NOS', default_rate: f.default_rate === '' ? null : Number(f.default_rate), applies_to: f.applies_to }
    if (admin && Number(f.gst_rate) !== c.gst_rate) row.gst_rate = Number(f.gst_rate) || 0
    const { error } = await supabase.from('cfs_charges').update(row).eq('id', c.id)
    if (error) setErr(error.message); else { toast('Charge saved'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title={c.name} subtitle={`Code ${c.code}${c.added_by_name ? ` · added by ${c.added_by_name}` : ''}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Charge name" wide><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab>
        <Lab label="Group"><Input value={f.group_name} placeholder="Handling, Storage, Customs, Surcharge" onChange={(e) => setF({ ...f, group_name: e.target.value })} /></Lab>
        <Lab label="Used on"><Select value={f.applies_to} onChange={(e) => setF({ ...f, applies_to: e.target.value as 'sales' | 'purchase' | 'both' })}><option value="both">Sales and purchase</option><option value="sales">Sales only</option><option value="purchase">Purchase only</option></Select></Lab>
        <Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab>
        <Lab label="Unit"><Input value={f.uom} placeholder="NOS, DAY, TEU" onChange={(e) => setF({ ...f, uom: e.target.value })} /></Lab>
        <Lab label="Default rate (when no tariff has one)"><Input inputMode="decimal" value={f.default_rate} onChange={(e) => setF({ ...f, default_rate: e.target.value })} /></Lab>
        <Lab label={admin ? 'GST %' : 'GST % (Admin changes this)'}><Input inputMode="decimal" disabled={!admin} value={f.gst_rate} onChange={(e) => setF({ ...f, gst_rate: e.target.value })} /></Lab>
      </div>
    </Modal>
  )
}
