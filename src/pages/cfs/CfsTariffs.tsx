import { useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { useCfsTenant, useCfsUi, useRows, fmtDate, inr } from '../../lib/cfs/core'
import { AddZohoPartyModal, Pick } from '../../components/cfs/Pickers'
import { Card, Chip, ErrorLine, ExportBar, Input, Lab, Select, Table, Td, Tr, Note } from '../../components/cfs/ui'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { askText } from '../../components/ui/askText'
import { NOT_SAVED, isSaved } from '../../lib/cfs/tariff'
import type { Slab } from '../../lib/cfs/charges'
import { useUrlParam } from '../../lib/useUrlState'
import { TariffForm } from './TariffForm'
import { SheetHead, TariffHistory, TariffSheet, kindName, savedBy, sheetExport } from './TariffSheet'

export interface Tariff { id: string; customer_id: string | null; customer_name: string; partner_code: string; name: string; version: number; start_date: string; free_days: number | null; storage_rate: number | null; status: string; source: string | null; notes: string | null; storage_from?: 'after_free' | 'day_one'; standard_for?: string | null; edited_at?: string | null; edited_by_name?: string | null }
export interface TLine { id: string; tariff_id: string; cargo_type: string; delivery: string; jo_type: string; size: string; item_name: string; rate: number | null; free_days: number | null }
export interface Charge { id: string; code: string; name: string; sac: string; gst_rate: number; mandatory: boolean; active: boolean; sort: number; group_name?: string | null; uom?: string | null; default_rate?: number | null; default_rate40?: number | null; applies_to?: 'sales' | 'purchase' | 'both' | null; review_status?: string | null; added_by_name?: string | null }
export interface TAddon { id: string; tariff_id: string; code: string; label: string; size: string | null; unit: string | null; rate: number | null; multiplier: number | null }

const groupOf = (t: Tariff) => `${t.standard_for ?? t.customer_id ?? t.customer_name}|${t.partner_code}`
/** Tariffs (money screen: Admin and the Accounts preset). "Edit rates" corrects the running version, "New version" starts new rates on a day (Sandesh, 27 Dec); a saved invoice keeps its own rates either way. */
export function CfsTariffs({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const { cfs } = useCfsUi()
  const tariffs = useRows<Tariff>('cfs_tariffs', { order: 'customer_name', asc: true })
  const lines = useRows<TLine>('cfs_tariff_lines', { limit: 5000 })
  const addons = useRows<TAddon>('cfs_tariff_addons', { limit: 5000 })
  const slabs = useRows<Slab>('cfs_tariff_slabs', { limit: 5000 })
  const customers = useRows<{ id: string; name: string }>('cfs_customers', { select: 'id, name', order: 'name', asc: true })
  const [open, setOpen] = useUrlParam<string>('open', '', () => true); const [q, setQ] = useState(''); const [hist, setHist] = useState(false)
  const [editing, setEditing] = useState<{ t: Tariff; asNew: boolean } | null>(null)
  const [adding, setAdding] = useState(false)
  const [linking, setLinking] = useState<Tariff | null>(null)
  const saved = useMemo(() => tariffs.rows.filter((t) => isSaved(t) && (cfs === 'all' || t.partner_code === cfs)), [tariffs.rows, cfs])
  // one line per customer and CFS: the version in use, or the last one
  const list = useMemo(() => { const m = new Map<string, Tariff>(); for (const t of saved) { const k = groupOf(t); const o = m.get(k); if (!o || (t.status === 'active' && o.status !== 'active') || (t.status === o.status && t.version > o.version)) m.set(k, t) } return [...m.values()].sort((x, y) => x.customer_name.localeCompare(y.customer_name)) }, [saved])
  const asked = tariffs.rows.find((t) => t.id === open)
  const sel = (asked && list.find((t) => groupOf(t) === groupOf(asked))) ?? list.find((t) => !t.standard_for) ?? list[0] ?? null
  const versions = sel ? saved.filter((t) => groupOf(t) === groupOf(sel)).sort((x, y) => y.version - x.version) : []
  const reload = () => { tariffs.reload(); lines.reload(); addons.reload(); slabs.reload() }
  const hit = list.filter((t) => t.customer_name.toLowerCase().includes(q.trim().toLowerCase()))
  const part = (title: string, l: Tariff[]) => l.length > 0 && <><h2 className="px-3 pb-1 pt-2 text-[13px] font-semibold text-mut">{title}</h2>{l.map((t) => (
    <button key={t.id} type="button" className={`lc-port ${t.id === sel?.id ? '!text-acc' : ''}`} aria-current={t.id === sel?.id ? 'true' : undefined} onClick={() => setOpen(t.id)}><span className="min-w-0 break-words">{t.standard_for ? `Storage, ${kindName(t.standard_for)}` : t.customer_name}{!t.standard_for && !t.customer_id && <span className="block text-[12px] font-semibold text-wa">Not linked to a customer</span>}</span><span className="shrink-0 text-[12px] font-normal text-mut">{t.partner_code}</span></button>))}</>
  return (
    <>
      <ErrorLine msg={tariffs.error} />
      {tariffs.loading && !list.length ? <p className="py-6 text-[14px] text-mut" role="status">Loading…</p> : (
        <div className="grid items-start gap-3.5 md:grid-cols-[270px_minmax(0,1fr)]">
          <Card className="max-md:hidden" pad={false}><nav aria-label="Tariffs" className="p-2.5"><Input aria-label="Search customer" placeholder="Search customer" value={q} onChange={(e) => setQ(e.target.value)} />
            {part('Every customer', hit.filter((t) => t.standard_for))}{part('Customers', hit.filter((t) => !t.standard_for))}{!hit.length && <p className="px-3 py-3 text-[14px] text-mut">{q ? 'No customer found.' : 'No tariffs yet.'}</p>}
            {canEdit && <button type="button" className="lc-port !text-acc" onClick={() => setAdding(true)}>+ New tariff</button>}</nav></Card>
          <div className="space-y-2 md:hidden"><Lab label="Tariff"><Select value={sel?.id ?? ''} onChange={(e) => setOpen(e.target.value)}>{list.map((t) => <option key={t.id} value={t.id}>{t.customer_name}, {t.partner_code}</option>)}</Select></Lab>{canEdit && <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>+ New tariff</Button>}</div>
          {sel ? <Card className="min-w-0">
            <SheetHead title={sel.standard_for ? `Storage, every ${kindName(sel.standard_for)} job order` : sel.customer_name} sub={`${sel.partner_code}. Version ${sel.version}, from ${fmtDate(sel.start_date)}. ${sel.free_days ?? 'No'} free days.`} pills={sel.status === 'active' ? null : <Chip>Not in use</Chip>}>
              <ExportBar name={`${sel.customer_name}-${sel.partner_code}-tariff`} headers={['Part', 'Charge', "Rate 20'", "Rate 40'"]} rows={sheetExport(sel, lines.rows, addons.rows, slabs.rows)} />
              <Button size="sm" variant="secondary" onClick={() => setHist(true)}>History</Button>
              {canEdit && sel.status === 'active' && <><Button size="sm" variant="secondary" onClick={() => setEditing({ t: sel, asNew: true })}>New version</Button><Button size="sm" onClick={() => setEditing({ t: sel, asNew: false })}>Edit rates</Button></>}</SheetHead>
            {!sel.standard_for && !sel.customer_id && <Note tone="amber">This tariff is not linked to a customer, so no job order takes its rates by the customer. {canEdit ? <Button size="sm" onClick={() => setLinking(sel)}>Link to a customer</Button> : 'Ask someone who edits tariffs to link it.'}</Note>}
            {sel.notes && <Note tone="amber">{sel.notes}</Note>}
            <TariffSheet t={sel} lines={lines.rows} addons={addons.rows} slabs={slabs.rows} />
            <p className="mt-3 text-[13px] text-mut">{savedBy(sel)}</p>
          </Card> : <Note>No tariffs yet.</Note>}
        </div>)}
      {hist && sel && <TariffHistory all={versions} lines={lines.rows} addons={addons.rows} slabs={slabs.rows} onClose={() => setHist(false)} />}
      {editing && <TariffForm t={editing.t} asNew={editing.asNew} lines={lines.rows.filter((l) => l.tariff_id === editing.t.id)} addons={addons.rows.filter((a) => a.tariff_id === editing.t.id)} slabs={slabs.rows} onClose={() => setEditing(null)} onDone={() => { setEditing(null); reload() }} />}
      {linking && <LinkTariff t={linking} customers={customers.rows} onClose={() => setLinking(null)} onDone={() => { setLinking(null); reload() }} />}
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

/** 31 Dec (Ameya: "ALL CUSTOMER TARRIFS should be linked to a customer"): gives a tariff without a customer (the 10 Dec quotation import) its customer, every version at once. The database refuses a customer that already has a running tariff for the same CFS. */
function LinkTariff({ t, customers, onClose, onDone }: { t: Tariff; customers: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [cust, setCust] = useState('')
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]); const [addCust, setAddCust] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const save = async () => {
    const c = [...customers, ...added].find((x) => x.id === cust)
    if (!c) { setErr('Pick the customer.'); return }
    setBusy(true)
    const { error } = await supabase.rpc('cfs_link_tariff', { p_tariff: t.id, p_customer: c.id })
    setBusy(false)
    if (error) { setErr(error.message); return }
    toast(`${t.customer_name} is now ${c.name}'s ${t.partner_code} tariff`); onDone()
  }
  return (
    <Modal open onClose={onClose} title="Link to a customer" subtitle={`${t.customer_name} · ${t.partner_code}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()}>Link</Button></div>}>
      <ErrorLine msg={err} />
      <Lab label="Customer"><Pick noun="customer" none="Pick…" value={cust} onChange={setCust} opts={[...customers, ...added].map((c) => ({ id: c.id, name: c.name }))} onAdd={(x) => setAddCust(x)} /></Lab>
      <p className="mt-3 text-[13px] text-mut">Job orders of this customer then take these rates. A customer that already has a {t.partner_code} tariff cannot take a second one.</p>
      {addCust !== null && <AddZohoPartyModal table="cfs_customers" initial={addCust} onClose={() => setAddCust(null)} onDone={(id, name) => { setAdded((p) => [...p, { id, name }]); setCust(id); setAddCust(null) }} />}
    </Modal>
  )
}

const KINDS = [{ id: 'DPD', name: 'DPD' }, { id: 'Non-DPD', name: 'Non-DPD' }, { id: 'Enbloc', name: 'En-Block' }]
export function NewTariff({ tenant, customers, onClose, onDone }: { tenant: string; customers: { id: string; name: string }[]; onClose: () => void; onDone: (id: string) => void }) {
  const [cust, setCust] = useState(''); const [kind, setKind] = useState('')
  // 20 Dec: a customer added from the picker is used at once, before the list reloads
  const [added, setAdded] = useState<{ id: string; name: string }[]>([]); const [addCust, setAddCust] = useState<string | null>(null)
  const [cfs, setCfs] = useState('MSWC')
  const [free, setFree] = useState('10')
  const [stor, setStor] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (kind) {
      const label = KINDS.find((k) => k.id === kind)!.name
      const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: null, customer_name: `Every customer, ${label}`, partner_code: cfs, name: `Storage, ${label} · ${cfs}`, standard_for: kind, storage_from: 'day_one', free_days: free.trim() === '' ? null : Number(free), source: 'Created in the app' }).select('id').single()
      if (error) { setErr(/cfs_tariffs_one_standard/.test(error.message) ? `There is a ${cfs} storage table for ${label} already. Open it in the list and press Edit rates.` : error.message); return }
      toast('Storage table created: now enter the slabs with Edit rates'); onDone(data.id); return
    }
    const c = [...customers, ...added].find((x) => x.id === cust)
    if (!c) { setErr('Pick the customer.'); return }
    // one running tariff per customer per CFS: with two, a job order could take the wrong rates
    const same = await supabase.from('cfs_tariffs').select('version').eq('tenant_id', tenant).eq('customer_id', c.id).eq('partner_code', cfs).eq('status', 'active').limit(1)
    if (same.error) { setErr(same.error.message); return }
    if (same.data.length) { setErr(`${c.name} already has a ${cfs} tariff (version ${same.data[0].version}). Open it in the list and press Edit rates.`); return }
    const { data, error } = await supabase.from('cfs_tariffs').insert({ tenant_id: tenant, customer_id: c.id, customer_name: c.name, partner_code: cfs, name: `${c.name} · ${cfs}`, free_days: Number(free) || null, storage_rate: stor.trim() === '' ? null : Number(stor), source: 'Created in the app' }).select('id').single()
    if (error) { setErr(error.message); return }
    const sizes = ['20', '40']
    const l = await supabase.from('cfs_tariff_lines').insert(['Factory destuff', 'Dock destuff'].flatMap((d) => ['DPD', 'Non-DPD'].flatMap((jo) => sizes.map((size) => ({ tenant_id: tenant, tariff_id: data.id, cargo_type: 'General', delivery: d, jo_type: jo, size, rate: null, free_days: Number(free) || null })))))
    if (l.error) { const kept = await dropTariff(data.id); setErr(`The tariff was not created: ${l.error.message}${kept}`); return }
    toast('Tariff created: now enter the rates with Edit rates'); onDone(data.id)
  }
  return (
    <Modal open onClose={onClose} title="New tariff" subtitle="One per customer per CFS" footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Create</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4">
        <Lab label="For"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">One customer</option>{KINDS.map((k) => <option key={k.id} value={k.id}>Storage for every {k.name} job order</option>)}</Select></Lab>
        {!kind && <Lab label="Customer"><Pick noun="customer" none="Pick…" value={cust} onChange={setCust} opts={[...customers, ...added].map((c) => ({ id: c.id, name: c.name }))} onAdd={(t) => setAddCust(t)} /></Lab>}
        <Lab label="CFS"><Select value={cfs} onChange={(e) => setCfs(e.target.value)}><option>MSWC</option><option>DRT</option></Select></Lab>
        <Lab label="Free days"><Input value={free} onChange={(e) => setFree(e.target.value)} /></Lab>
        {!kind && <Lab label="Storage rate per day (optional)"><Input inputMode="decimal" value={stor} onChange={(e) => setStor(e.target.value)} /></Lab>}
      </div>
      {addCust !== null && <AddZohoPartyModal table="cfs_customers" initial={addCust} onClose={() => setAddCust(null)} onDone={(id, name) => { setAdded((p) => [...p, { id, name }]); setCust(id); setAddCust(null) }} />}
    </Modal>
  )
}

/** FJ4: the charge master. Every charge here can go on a tariff version, a sales invoice and a purchase bill; one marked "on every proforma" comes by itself and can be taken off. */
export function CfsChargeMaster({ canEdit }: { canEdit: boolean }) {
  const tenant = useCfsTenant()
  const r = useRows<Charge>('cfs_charges', { order: 'sort', asc: true })
  const [f, setF] = useState({ name: '', sac: '996711', gst: '18' })
  const [err, setErr] = useState<string | null>(null)
  const add = async () => {
    if (!f.name.trim()) { setErr('Type the charge name.'); return }
    const code = 'x_' + f.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)
    const { error } = await supabase.from('cfs_charges').insert({ tenant_id: tenant, code, name: f.name.trim().toUpperCase(), sac: f.sac.trim() || '996711', gst_rate: Number(f.gst), sort: 200 + r.rows.length })
    if (error) { setErr(error.message.includes('duplicate') ? 'That charge already exists.' : error.message); return }
    toast('Charge added'); setErr(null); setF({ ...f, name: '', gst: '18' }); r.reload()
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
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><p className="text-[13px] text-mut">The RKS invoice items for a CFS: used on tariffs, invoices, notes and purchase bills. The GST rate of a line comes from here; only an Admin changes it. No charge is mandatory: one marked “on every proforma” comes by itself and can be taken off. A standard rate is used when the customer’s tariff has none.</p>
        <ExportBar name="fedrex-charges" headers={['Code', 'Charge', 'Group', 'SAC', 'Unit', 'GST %', "Standard rate 20'", "Standard rate 40'", 'Used on', 'On every proforma', 'Status']} rows={r.rows.map((c) => [c.code, c.name, c.group_name ?? '', c.sac, c.uom ?? 'NOS', c.gst_rate, c.default_rate ?? '', c.default_rate40 ?? c.default_rate ?? '', use(c.applies_to), c.mandatory ? 'Yes' : '', c.active ? 'Active' : 'Off'])} /></div>
      <ErrorLine msg={err ?? r.error} />
      <Table head={['Charge', 'Group', 'SAC', 'Unit', 'GST %', 'Standard rate', 'Used on', 'On every proforma', 'Status', '']} loading={r.loading} empty="No charges yet.">
        {r.rows.map((c) => <Tr key={c.id} onClick={canEdit ? () => setEdit(c) : undefined}><Td bold>{c.name}{c.review_status === 'review' ? <> <Chip tone="amber" dot={false}>To review</Chip></> : null}</Td><Td>{c.group_name ?? ''}</Td><Td>{c.sac}</Td><Td>{c.uom ?? 'NOS'}</Td><Td right>{c.gst_rate}</Td><Td right>{[c.default_rate, c.default_rate40].filter((x) => x != null).map((x) => inr(x)).join(' / ')}</Td><Td>{use(c.applies_to)}</Td><Td>{c.mandatory ? <Chip tone="green" dot={false}>Yes</Chip> : ''}</Td><Td><Chip tone={c.active ? 'green' : 'gray'}>{c.active ? 'Active' : 'Off'}</Chip></Td>
          <Td><span className="flex gap-1" onClick={(e) => e.stopPropagation()}>{admin && c.review_status === 'review' && <><Button size="sm" onClick={() => void review(c, 'approve')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => void review(c, 'decline')}>Decline</Button></>}{canEdit && c.code !== 'handling' && <Button size="sm" variant="secondary" onClick={() => toggle(c)}>{c.active ? 'Switch off' : 'Switch on'}</Button>}</span></Td></Tr>)}
      </Table>
      {canEdit && <Card className="mt-5" title="Add a charge"><div className="grid gap-4 sm:grid-cols-3"><Lab label="Charge name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab><Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab><Lab label="GST %"><Select value={f.gst} onChange={(e) => setF({ ...f, gst: e.target.value })}><option value="18">18%</option><option value="5">5%</option></Select></Lab></div><div className="mt-4"><Button onClick={add}>Add charge</Button></div></Card>}
      {edit && <ChargeEditModal c={edit} admin={admin} onClose={() => setEdit(null)} onDone={() => { setEdit(null); r.reload() }} />}
    </>
  )
}

/** Edit one charge: name, group, SAC, unit, default rate, sales or purchase use; GST rate by an Admin only (the server checks too). */
function ChargeEditModal({ c, admin, onClose, onDone }: { c: Charge; admin: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: c.name, group_name: c.group_name ?? '', sac: c.sac, uom: c.uom ?? 'NOS', default_rate: c.default_rate != null ? String(c.default_rate) : '', default_rate40: c.default_rate40 != null ? String(c.default_rate40) : '', always: c.mandatory, applies_to: c.applies_to ?? 'both', gst_rate: String(c.gst_rate) })
  const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!f.name.trim()) { setErr('Type the charge name.'); return }
    if ([f.default_rate, f.default_rate40].some((x) => x.trim() && !(Number(x) >= 0))) { setErr('A standard rate is not a number.'); return }
    if (f.default_rate40.trim() && !f.default_rate.trim()) { setErr("Give the 20' rate too."); return }
    const row: Record<string, unknown> = { name: f.name.trim().toUpperCase(), group_name: f.group_name.trim() || null, sac: f.sac.trim() || '996711', uom: f.uom.trim().toUpperCase() || 'NOS', default_rate: f.default_rate.trim() === '' ? null : Number(f.default_rate), default_rate40: f.default_rate40.trim() === '' ? null : Number(f.default_rate40), mandatory: f.always, applies_to: f.applies_to }
    if (admin && Number(f.gst_rate) !== c.gst_rate) row.gst_rate = Number(f.gst_rate)
    const { error } = await supabase.from('cfs_charges').update(row).eq('id', c.id)
    if (error) setErr(error.message); else { toast('Charge saved'); onDone() }
  }
  return (
    <Modal open onClose={onClose} title={c.name} subtitle={`Code ${c.code}${c.added_by_name ? ` · added by ${c.added_by_name}` : ''}`} footer={<div className="flex gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => save()}>Save</Button></div>}>
      <ErrorLine msg={err} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Lab label="Charge name" wide><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Lab>
        <Lab label="Group"><Input value={f.group_name} placeholder="Handling, Storage, Customs, Surcharge" onChange={(e) => setF({ ...f, group_name: e.target.value })} /></Lab>
        <Lab label="Used on"><Select value={f.applies_to} onChange={(e) => setF({ ...f, applies_to: e.target.value as 'sales' | 'purchase' | 'both' })}><option value="both">Sales and purchase</option><option value="sales">Sales only</option><option value="purchase">Purchase only</option></Select></Lab>
        <Lab label="SAC"><Input value={f.sac} onChange={(e) => setF({ ...f, sac: e.target.value })} /></Lab>
        <Lab label="Unit"><Input value={f.uom} placeholder="NOS, DAY, TEU" onChange={(e) => setF({ ...f, uom: e.target.value })} /></Lab>
        <Lab label="Standard rate, 20' (when the tariff has none)"><Input inputMode="decimal" value={f.default_rate} onChange={(e) => setF({ ...f, default_rate: e.target.value })} /></Lab>
        <Lab label="Standard rate, 40' (blank: same as 20')"><Input inputMode="decimal" value={f.default_rate40} onChange={(e) => setF({ ...f, default_rate40: e.target.value })} /></Lab>
        {!['handling', 'exam_below25', 'exam_above25', 'scan', 'storage_per_day'].includes(c.code) && <Lab label="Comes on every new proforma by itself (it can be taken off)"><Select value={f.always ? 'yes' : 'no'} onChange={(e) => setF({ ...f, always: e.target.value === 'yes' })}><option value="no">No</option><option value="yes">Yes</option></Select></Lab>}
        <Lab label={admin ? 'GST %' : 'GST % (Admin changes this)'}><Select disabled={!admin} value={f.gst_rate} onChange={(e) => setF({ ...f, gst_rate: e.target.value })}><option value="18">18%</option><option value="5">5%</option></Select></Lab>
      </div>
    </Modal>
  )
}
