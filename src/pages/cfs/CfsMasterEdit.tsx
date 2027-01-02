import { useMemo, useState } from 'react'
import { billDue } from '../../lib/cfs/money'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Modal'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { useIsAdminView } from '../../components/ui/AdminOnlyTag'
import { gstinProblem } from '../../lib/gstin'
import { gstinNote, stateNote } from '../../lib/typedChecks'
import { Hint } from '../../components/ui/Hint'
import { partyProblem } from '../../lib/cfs/checks'
import { Tabs } from '../../components/ui/Tabs'
import { useUrlParam } from '../../lib/useUrlState'
import { PartyBranches, PartyContacts, PartyDocs } from './CfsPartyTabs'
import { MasterImport } from './CfsMasterTools'
import { gstinOffline, lookupGstin } from '../../lib/gstinAutofill'
import { useCfsTenant, useRows, fmtDate } from '../../lib/cfs/core'
import { Area, Card, Chip, ErrorLine, ExportBar, Input, Lab, Note, Select, Table, Td, Tr } from '../../components/cfs/ui'
import { useBackState } from '../../lib/backState'
import { CustomerTariff } from './CustomerTariff'
import { CustomerLedger } from './CfsCustomerLedger'
import { useAccess } from '../../lib/access'

/**
 * Fedrex masters the RKS way (21 Dec 2026): every customer, vendor, CHA / shipper / consignee, shipping line and vessel can be opened and edited,
 * GSTIN fills the state and PAN, new entries added by staff wait for an Admin to look at them (usable meanwhile), an Admin removes an entry
 * (deleted if never used, else switched off) and merges duplicates. Each list downloads to Excel. CFS-only: no ports, currencies or incoterms.
 */
export type MasterTable = 'cfs_customers' | 'cfs_vendors' | 'cfs_parties' | 'cfs_lines' | 'cfs_vessels'
type Row = Record<string, string | number | boolean | null>
type F = { k: string; label: string; kind?: 'text' | 'area' | 'num' | 'select' | 'bool'; opts?: string[]; wide?: boolean; upper?: boolean }

const GST_TREAT = ['Registered business', 'Unregistered business', 'Composition', 'SEZ', 'Overseas', 'Consumer']
const FIRM = ['Private limited', 'Public limited', 'LLP', 'Partnership', 'Proprietorship', 'Government', 'Other']
const STATUS = ['Active', 'Inactive']
const party: F[] = [
  { k: 'name', label: 'Display name', wide: true, upper: true }, { k: 'legal_name', label: 'Legal name (prints on invoices)', wide: true, upper: true }, { k: 'code', label: 'Code' },
  { k: 'gstin', label: 'GSTIN', upper: true }, { k: 'pan', label: 'PAN', upper: true }, { k: 'gst_treatment', label: 'GST treatment', kind: 'select', opts: GST_TREAT },
  { k: 'address', label: 'Address', kind: 'area', wide: true }, { k: 'city', label: 'City' }, { k: 'state', label: 'State' }, { k: 'pincode', label: 'PIN code' },
  { k: 'contact_person', label: 'Contact person' }, { k: 'email', label: 'Email' }, { k: 'phone', label: 'Phone' },
  { k: 'payment_terms', label: 'Credit days', kind: 'num' }, { k: 'firm_type', label: 'Firm type', kind: 'select', opts: FIRM }, { k: 'msme_no', label: 'MSME / Udyam no.' },
]
export const MASTERS: Record<MasterTable, { noun: string; title: string; fields: F[]; cols: { k: string; label: string; right?: boolean }[]; search: string[]; activeKey: 'status' | 'active'; hint?: string }> = {
  cfs_customers: { noun: 'customer', title: 'Customers', activeKey: 'status', search: ['name', 'legal_name', 'gstin', 'pan', 'city', 'code'],
    fields: [...party, { k: 'tds_section', label: 'TDS section they cut' }, { k: 'iec', label: 'IEC', upper: true }, { k: 'notes', label: 'Notes', kind: 'area', wide: true }, { k: 'status', label: 'Status', kind: 'select', opts: STATUS }],
    cols: [{ k: 'name', label: 'Customer' }, { k: 'gstin', label: 'GSTIN' }, { k: 'city', label: 'City' }, { k: 'state', label: 'State' }, { k: 'payment_terms', label: 'Credit days', right: true }, { k: 'status', label: 'Status' }] },
  cfs_vendors: { noun: 'vendor', title: 'Vendors', hint: 'On purchase bills', activeKey: 'status', search: ['name', 'legal_name', 'gstin', 'pan', 'city', 'code'],
    fields: [...party, { k: 'tds_section', label: 'TDS section' }, { k: 'tds_pct', label: 'TDS %', kind: 'num' }, { k: 'bank_name', label: 'Bank' }, { k: 'bank_account', label: 'Account no.' }, { k: 'bank_ifsc', label: 'IFSC', upper: true }, { k: 'notes', label: 'Notes', kind: 'area', wide: true }, { k: 'status', label: 'Status', kind: 'select', opts: STATUS }],
    cols: [{ k: 'name', label: 'Vendor' }, { k: 'gstin', label: 'GSTIN' }, { k: 'tds_section', label: 'TDS' }, { k: 'tds_pct', label: 'TDS %', right: true }, { k: 'city', label: 'City' }, { k: 'status', label: 'Status' }] },
  cfs_parties: { noun: 'CHA, shipper or consignee', title: 'CHA, shipper, consignee', hint: 'Picked on the job order', activeKey: 'active', search: ['name', 'kind', 'address', 'gstin'],
    fields: [{ k: 'kind', label: 'Kind', kind: 'select', opts: ['cha', 'shipper', 'consignee'] }, { k: 'name', label: 'Name', wide: true, upper: true }, { k: 'address', label: 'Address', kind: 'area', wide: true }, { k: 'gstin', label: 'GSTIN', upper: true }, { k: 'pan', label: 'PAN', upper: true }, { k: 'active', label: 'In use', kind: 'bool' }],
    cols: [{ k: 'name', label: 'Name' }, { k: 'kind', label: 'Kind' }, { k: 'gstin', label: 'GSTIN' }, { k: 'address', label: 'Address' }] },
  cfs_lines: { noun: 'shipping line', title: 'Shipping lines', hint: 'Picked on the job order', activeKey: 'active', search: ['name'], fields: [{ k: 'name', label: 'Shipping line', wide: true, upper: true }, { k: 'active', label: 'In use', kind: 'bool' }], cols: [{ k: 'name', label: 'Shipping line' }] },
  cfs_vessels: { noun: 'vessel', title: 'Vessel names', hint: 'Names only; dates are on Vessels and voyages', activeKey: 'active', search: ['name'], fields: [{ k: 'name', label: 'Vessel', wide: true }, { k: 'active', label: 'In use', kind: 'bool' }], cols: [{ k: 'name', label: 'Vessel' }] },
}
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|co|company|the)\b/g, '').replace(/[^a-z0-9]/g, '')

/** One master list: search, review marks, Excel, open to edit, Admin approve / decline / remove, duplicates and merge (customers and vendors). */
export function MasterList({ table, canEdit }: { table: MasterTable; canEdit: boolean }) {
  const m = MASTERS[table]
  const admin = useIsAdminView()
  const r = useRows<Row>(table, { order: 'name', asc: true, limit: 5000 })
  const [q, setQ] = useBackState(`cfs-master.${table}.q`, ''); const [page, setPage] = useBackState(`cfs-master.${table}.page`, 0); const [only, setOnly] = useBackState<'all' | 'review' | 'off'>(`cfs-master.${table}.only`, 'all')
  // the open entry stays in the address: a reload or a shared link opens the same page
  const [openId, setOpenId] = useUrlParam<string>('open', '', () => true); const [fresh, setFresh] = useState(false); const [load, setLoad] = useState(false)
  const open = fresh ? ({} as Row) : r.rows.find((x) => x.id === openId) ?? null
  const [dupes, setDupes] = useState(false); const [err, setErr] = useState<string | null>(null)
  const isOn = (x: Row) => (m.activeKey === 'status' ? x.status !== 'Inactive' : x.active !== false)
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase()
    return r.rows.filter((x) => (only === 'review' ? x.review_status === 'review' : only === 'off' ? !isOn(x) : true) && (!s || m.search.some((k) => String(x[k] ?? '').toLowerCase().includes(s))))
  }, [r.rows, q, only]) // eslint-disable-line react-hooks/exhaustive-deps
  const toReview = r.rows.filter((x) => x.review_status === 'review').length
  const per = 50
  const review = async (x: Row, d: 'approve' | 'decline') => {
    const why = d === 'decline' ? await askText(`Reason for declining ${x.name}`) : null
    if (d === 'decline' && !why) return
    const { data, error } = await supabase.rpc('cfs_master_review', { p_table: table, p_id: x.id, p_decision: d, p_reason: why })
    if (error) setErr(error.message); else { toast(data === 'approved' ? 'Approved' : data === 'deleted' ? 'Declined and removed (it was not used anywhere)' : 'Declined and switched off (it is already used)'); r.reload() }
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="w-full max-w-sm"><Input placeholder={`Search ${m.title.toLowerCase()}`} value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} /></div>
        <Select className="!w-auto" value={only} onChange={(e) => { setOnly(e.target.value as 'all' | 'review' | 'off'); setPage(0) }}><option value="all">All</option><option value="review">Added, to review ({toReview})</option><option value="off">Switched off</option></Select>
        <span className="text-[13px] text-mut">{rows.length} of {r.rows.length}</span>
        <span className="ml-auto flex items-center gap-2">
          {(table === 'cfs_customers' || table === 'cfs_vendors') && admin && <Button size="sm" variant="secondary" onClick={() => setDupes(true)}>Find duplicates</Button>}
          {canEdit && <Button size="sm" variant="secondary" onClick={() => setLoad(true)}>Load from Excel</Button>}
          {canEdit && <Button size="sm" onClick={() => setFresh(true)}>+ New {m.noun}</Button>}
          <ExportBar name={`fedrex-${m.title.toLowerCase().replace(/[^a-z]+/g, '-')}`} headers={m.fields.map((f) => f.label)} rows={rows.map((x) => m.fields.map((f) => (typeof x[f.k] === 'boolean' ? (x[f.k] ? 'Yes' : 'No') : (x[f.k] as string | number | null))))} />
        </span>
      </div>
      <ErrorLine msg={err ?? r.error} />
      {toReview > 0 && admin && only !== 'review' && <Note tone="amber">{toReview} {m.title.toLowerCase()} were added by staff and are waiting for you to look at them. They can be used meanwhile.</Note>}
      <Table head={[...m.cols.map((c) => c.label), '']} loading={r.loading} empty="Nothing here yet.">
        {rows.slice(page * per, page * per + per).map((x) => (
          <Tr key={String(x.id)} onClick={() => setOpenId(String(x.id))}>
            {m.cols.map((c, i) => <Td key={c.k} right={c.right} bold={i === 0}>{c.k === 'status' ? <Chip tone={x.status === 'Inactive' ? 'gray' : 'green'}>{String(x.status ?? 'Active')}</Chip> : String(x[c.k] ?? '')}{i === 0 && x.review_status === 'review' ? <> <Chip tone="amber" dot={false}>To review</Chip></> : null}{i === 0 && m.activeKey === 'active' && x.active === false ? <> <Chip tone="gray" dot={false}>Off</Chip></> : null}{i === 0 && x.zoho_id && String(x.zoho_id).startsWith('ERP-') ? <span className="ml-1 text-[11.5px] text-mut">Added in ERP</span> : null}</Td>)}
            <Td>{admin && x.review_status === 'review' && <span className="flex gap-1" onClick={(e) => e.stopPropagation()}><Button size="sm" onClick={() => void review(x, 'approve')}>Approve</Button><Button size="sm" variant="secondary" onClick={() => void review(x, 'decline')}>Decline</Button></span>}</Td>
          </Tr>
        ))}
      </Table>
      {rows.length > per && <div className="mt-3 flex items-center justify-end gap-2 text-[13px]"><Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><span className="text-mut">Page {page + 1} of {Math.ceil(rows.length / per)}</span><Button variant="secondary" size="sm" disabled={(page + 1) * per >= rows.length} onClick={() => setPage(page + 1)}>Next</Button></div>}
      {open && <MasterEditModal key={String(open.id ?? 'new')} table={table} row={open} canEdit={canEdit} all={r.rows} onClose={() => { setFresh(false); setOpenId('') }} onDone={(id) => { setFresh(false); setOpenId(fresh && id ? id : ''); r.reload() }} />}
      {load && <MasterImport table={table} title={m.title} fields={m.fields} rows={r.rows as unknown as { id: string; name: string }[]} onClose={() => { setLoad(false); r.reload() }} onDone={() => { setLoad(false); r.reload() }} />}
      {dupes && <DupesModal table={table} rows={r.rows} onClose={() => setDupes(false)} onDone={() => r.reload()} />}
    </>
  )
}

/** Open, edit, remove one entry. Customers show their invoices and what they owe; vendors their bills. */
export function MasterEditModal({ table, row, canEdit, all, onClose, onDone }: { table: MasterTable; row: Row; canEdit: boolean; all: Row[]; onClose: () => void; onDone: (id?: string, name?: string) => void }) {
  const m = MASTERS[table]
  const admin = useIsAdminView()
  const tenant = useCfsTenant()
  const isNew = !row.id
  const [f, setF] = useState<Row>(() => ({ ...(isNew ? (m.activeKey === 'status' ? { status: 'Active' } : { active: true }) : {}), ...(isNew && table === 'cfs_parties' ? { kind: 'cha' } : {}), ...row }))
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const [page, setTab] = useUrlParam<string>('page', 'details'); const tab = isNew ? 'details' : page
  const close = () => { setTab('details'); onClose() }
  const [looking, setLooking] = useState(false)
  const access = useAccess()
  const ro = !canEdit
  const dup = useMemo(() => {
    const n = norm(f.name); const g = String(f.gstin ?? '').trim().toUpperCase()
    return all.find((x) => x.id !== row.id && ((n && norm(x.name) === n) || (g && String(x.gstin ?? '').toUpperCase() === g)))
  }, [f.name, f.gstin, all, row.id])
  const setGstin = (v: string) => {
    const g = v.toUpperCase().replace(/\s/g, '')
    const o = g.length === 15 ? gstinOffline(g) : null
    setF((p) => ({ ...p, gstin: g, ...(o ? { pan: p.pan || o.pan, state: p.state || o.state } : {}) }))
  }
  // the GST portal's own name and address, when the lookup is connected; otherwise the number itself gives state and PAN
  const look = async () => {
    setErr(null); const g = String(f.gstin ?? '').trim(); const bad = gstinProblem(g); if (!g || bad) { setErr(bad ?? 'Type the GSTIN first.'); return }
    setLooking(true); const d = await lookupGstin(g); setLooking(false)
    if (!d) { toast('The GST lookup is not connected. State and PAN were taken from the number.'); return }
    setF((p) => ({ ...p, name: p.name || d.trade_name || d.legal_name, legal_name: p.legal_name || d.legal_name, address: p.address || d.address, city: p.city || d.city, state: p.state || d.state, pincode: p.pincode || d.postal_code })); toast('Filled from the GST number')
  }
  const save = async () => {
    setErr(null)
    if (!String(f.name ?? '').trim()) { setErr('Type the name.'); return }
    const g = String(f.gstin ?? '').trim()
    const gBad = g && (isNew || g !== row.gstin) ? gstinProblem(g, String(f.pan ?? '')) : null
    if (gBad) { setErr(gBad); return }
    const pBad = partyProblem(f, row); if (pBad) { setErr(pBad); return }
    if (dup && (isNew || norm(f.name) !== norm(row.name) || g.toUpperCase() !== String(row.gstin ?? '').trim().toUpperCase()) && (await askText(`${String(dup.name)}${dup.gstin ? ` (GSTIN ${dup.gstin})` : ''} is already in the list. ${isNew ? 'Add a second one' : 'Save this one'} anyway?`, { confirmOnly: true, okLabel: isNew ? 'Add a second one' : 'Save anyway' })) === null) return
    const out: Row = {}
    for (const fl of m.fields) {
      const v = f[fl.k]
      out[fl.k] = fl.kind === 'num' ? (v === '' || v == null ? null : Number(v)) : fl.kind === 'bool' ? !!v : typeof v === 'string' ? (v.trim() === '' ? null : fl.upper ? v.trim().toUpperCase() : v.trim()) : v ?? null
    }
    setBusy(true)
    let res
    if (isNew) {
      const t = tenant
      const extra: Row = (table === 'cfs_customers' || table === 'cfs_vendors') ? { zoho_id: `ERP-${Date.now().toString(36).toUpperCase()}` } : {}
      res = await supabase.from(table).insert({ ...out, ...extra, tenant_id: t as string }).select('id').single()
    } else res = await supabase.from(table).update(out).eq('id', row.id as string).select('id').single()
    setBusy(false)
    if (res.error) { setErr(/row-level security|permission denied/i.test(res.error.message) ? 'You have not been given permission to change this master. Ask an Admin.' : res.error.message.includes('duplicate') ? 'An entry with this name is already there.' : res.error.message); return }
    toast(isNew ? `${m.noun[0].toUpperCase()}${m.noun.slice(1)} added` : 'Saved'); onDone((res.data as { id: string }).id, String(out.name))
  }
  const remove = async () => {
    const { data: uses } = await supabase.rpc('cfs_master_uses', { p_table: table, p_id: row.id })
    const why = await askText(Number(uses) > 0 ? `${row.name} is used on ${uses} record(s), so it will be switched off, not deleted. Reason:` : `${row.name} is not used anywhere and will be deleted. Reason:`)
    if (!why) return
    const { data, error } = await supabase.rpc('cfs_master_remove', { p_table: table, p_id: row.id, p_reason: why })
    if (error) setErr(error.message); else { toast(data === 'deleted' ? 'Deleted' : 'Switched off'); onDone() }
  }
  const field = (fl: F) => {
    const v = f[fl.k]
    const set = (x: string | number | boolean | null) => setF({ ...f, [fl.k]: x })
    if (fl.kind === 'bool') return <label key={fl.k} className="flex items-center gap-2 text-[13px]"><input type="checkbox" disabled={ro} checked={v !== false} onChange={(e) => set(e.target.checked)} />{fl.label}</label>
    const input = fl.kind === 'area' ? <Area rows={2} disabled={ro} value={String(v ?? '')} onChange={(e) => set(e.target.value)} />
      : fl.kind === 'select' ? <Select disabled={ro} value={String(v ?? '')} onChange={(e) => set(e.target.value)}><option value="">-</option>{fl.opts!.map((o) => <option key={o} value={o}>{o}</option>)}</Select>
      : <Input disabled={ro} inputMode={fl.kind === 'num' ? 'decimal' : undefined} value={String(v ?? '')} onChange={(e) => (fl.k === 'gstin' ? setGstin(e.target.value) : set(e.target.value))} />
    return <Lab key={fl.k} label={fl.label} wide={fl.wide}>{input}{fl.k === 'gstin' && !ro && table !== 'cfs_parties' && <button type="button" className="mt-1 text-[12px] font-medium text-acc hover:underline" disabled={looking} onClick={() => void look()}>{looking ? 'Looking up…' : 'Fill from GSTIN'}</button>}{fl.k === 'gstin' && <Hint text={gstinNote(v) ?? stateNote(v, f.state)} />}</Lab>
  }
  const money = table === 'cfs_customers' || table === 'cfs_vendors'
  return (
    <Modal open wide={!isNew} onClose={close} title={isNew ? `New ${m.noun}` : String(row.name ?? '')} subtitle={isNew ? (admin ? 'Saved at once.' : 'Usable at once; an Admin looks at new entries afterwards.') : [row.added_by_name ? `Added by ${row.added_by_name}${row.added_at ? ` on ${fmtDate(String(row.added_at))}` : ''}` : null, row.zoho_id && String(row.zoho_id).startsWith('ERP-') ? 'Added in ERP' : row.zoho_id ? 'From Zoho' : null].filter(Boolean).join(' · ') || undefined}
      footer={<div className="flex w-full items-center gap-2">{!isNew && admin && <Button variant="secondary" onClick={() => void remove()}>Remove</Button>}<span className="ml-auto" /><Button variant="secondary" onClick={close}>Close</Button>{canEdit && tab === 'details' && <Button onClick={() => save()} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>}</div>}>
      {!isNew && (money || table === 'cfs_parties') && <div className="mb-4"><Tabs active={tab} onChange={setTab} tabs={[{ key: 'details', label: 'Details' }, { key: 'branches', label: 'Branches' }, { key: 'contacts', label: 'Contacts' }, { key: 'documents', label: 'Documents' }, ...(money && access.can(table === 'cfs_customers' ? 'cfs.invoices.view' : 'cfs.bills.view') ? [{ key: 'money', label: table === 'cfs_customers' ? 'Ledger' : 'Bills and payments' }] : []), ...(table === 'cfs_customers' && access.can('cfs.tariffs.view') ? [{ key: 'tariff', label: 'Tariff' }] : [])]} /></div>}
      <ErrorLine msg={err} />
      {tab === 'branches' && !isNew && <PartyBranches table={table} id={String(row.id)} canEdit={canEdit} />}
      {tab === 'contacts' && !isNew && <PartyContacts table={table} id={String(row.id)} canEdit={canEdit} />}
      {tab === 'documents' && !isNew && <PartyDocs table={table} id={String(row.id)} canEdit={canEdit} />}
      {tab === 'details' && <>
        {dup && <Note tone="amber">This looks like {String(dup.name)}{dup.gstin ? ` (GSTIN ${dup.gstin})` : ''}, already in the list. Check before saving a second one.</Note>}
        <div className="grid gap-4 sm:grid-cols-2">{m.fields.map(field)}</div>
      </>}
      {tab === 'money' && !isNew && (table === 'cfs_customers' ? <CustomerLedger id={String(row.id)} name={String(row.name ?? '')} gstin={(row.gstin as string | null) ?? null} /> : <VendorMoney id={String(row.id)} />)}
      {tab === 'tariff' && !isNew && <CustomerTariff customer={{ id: String(row.id), name: String(row.name ?? '') }} canEdit={access.can('cfs.tariffs.use')} />}
    </Modal>
  )
}

function VendorMoney({ id }: { id: string }) {
  const bills = useRows<{ id: string; bill_no: string; bill_date: string; status: string; total: number; net_payable?: number | null; paid_amount: number }>('cfs_bills', {
    select: 'id, bill_no, bill_date, status, total, net_payable, paid_amount', build: (q) => q.eq('vendor_id', id), deps: [id], limit: 2000 })
  const m = (n: number) => Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2 })
  const live = bills.rows.filter((i) => i.status !== 'cancelled' && i.status !== 'rejected')
  if (bills.error) return <ErrorLine msg={bills.error} />
  return (
    <Card title={`To pay ₹ ${m(live.reduce((s, i) => s + billDue(i), 0))}`} right={`${live.length} bills`} pad={false}>
      <Table head={['Bill', 'Date', 'Total', 'Paid', 'Due']} loading={bills.loading} empty="None yet.">
        {bills.rows.map((i) => <Tr key={i.id}><Td bold>{i.bill_no}</Td><Td>{fmtDate(i.bill_date)}</Td><Td right>{m(i.total)}</Td><Td right>{m(i.paid_amount)}</Td><Td right>{m(billDue(i))}</Td></Tr>)}
      </Table>
    </Card>
  )
}

/** Duplicates by name (without Pvt, Ltd and the like) or by GSTIN; an Admin keeps one and merges the other into it (RKS party merge). */
function DupesModal({ table, rows, onClose, onDone }: { table: MasterTable; rows: Row[]; onClose: () => void; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const groups = useMemo(() => {
    const m = new Map<string, Row[]>()
    rows.filter((x) => x.status !== 'Inactive').forEach((x) => {
      const keys = [`n:${norm(x.name)}`, ...(x.gstin ? [`g:${String(x.gstin).toUpperCase()}`] : [])]
      keys.forEach((k) => { if (k.length > 3) m.set(k, [...(m.get(k) ?? []), x]) })
    })
    const seen = new Set<string>()
    return [...m.values()].filter((g) => g.length > 1).filter((g) => { const k = g.map((x) => x.id).sort().join(','); if (seen.has(k)) return false; seen.add(k); return true })
  }, [rows])
  const merge = async (keep: Row, drop: Row) => {
    const ok = await askText(`Merge "${drop.name}" into "${keep.name}"? Everything on ${drop.name} moves to ${keep.name} and ${drop.name} is switched off. Type MERGE to go ahead.`)
    if (ok?.trim().toUpperCase() !== 'MERGE') return
    const { data, error } = await supabase.rpc('cfs_master_merge', { p_table: table, p_keep: keep.id, p_drop: drop.id })
    if (error) setErr(error.message); else { toast(`Merged: ${data} record(s) moved`); onDone() }
  }
  return (
    <Modal open onClose={onClose} title="Possible duplicates" subtitle="Same name (ignoring Pvt, Ltd and the like) or the same GSTIN. Keep one and merge the other into it." footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <ErrorLine msg={err} />
      {!groups.length && <p className="text-[13px] text-mut">No duplicates found.</p>}
      <div className="space-y-3">{groups.slice(0, 60).map((g, i) => (
        <Card key={i} pad={false}><Table head={['Name', 'GSTIN', 'City', '']}>{g.map((x) => <Tr key={String(x.id)}><Td bold>{String(x.name)}</Td><Td>{String(x.gstin ?? '')}</Td><Td>{String(x.city ?? '')}</Td>
          <Td><span className="flex flex-wrap gap-1">{g.filter((o) => o.id !== x.id).map((o) => <Button key={String(o.id)} size="sm" variant="secondary" onClick={() => void merge(x, o)}>Keep this, merge {String(o.name).slice(0, 18)}</Button>)}</span></Td></Tr>)}</Table></Card>
      ))}</div>
    </Modal>
  )
}

/** Shipping lines and vessels hold no GSTIN; asking for one made both lists fail and show 0 here. */
const NO_GSTIN = new Set<MasterTable>(['cfs_lines', 'cfs_vessels'])

/** Masters hub (RKS masters page): a count per master, what waits for review and one search across them. */
export function MastersHub({ onOpen }: { onOpen: (tab: string, id?: string) => void }) {
  const lists = (Object.keys(MASTERS) as MasterTable[]).map((t) => ({ t, r: useRows<Row>(t, { select: NO_GSTIN.has(t) ? 'id, name, review_status' : 'id, name, review_status, gstin', limit: 5000 }) })) // eslint-disable-line react-hooks/rules-of-hooks
  const charges = useRows<Row>('cfs_charges', { select: 'id, name, review_status', limit: 1000 })
  const [q, setQ] = useBackState('cfs-masters-hub.q', '')
  const tabOf: Record<MasterTable, string> = { cfs_customers: 'customers', cfs_vendors: 'vendors', cfs_parties: 'parties', cfs_lines: 'lines', cfs_vessels: 'vessels' }
  const hits = useMemo(() => {
    const s = q.trim().toLowerCase(); if (s.length < 2) return []
    return [...lists.flatMap(({ t, r }) => r.rows.filter((x) => String(x.name ?? '').toLowerCase().includes(s) || String(x.gstin ?? '').toLowerCase().includes(s)).map((x) => ({ x, tab: tabOf[t], what: MASTERS[t].noun }))),
      ...charges.rows.filter((x) => String(x.name ?? '').toLowerCase().includes(s)).map((x) => ({ x, tab: 'charges', what: 'charge' }))].slice(0, 30)
  }, [q, lists.map((l) => l.r.rows.length).join(','), charges.rows]) // eslint-disable-line react-hooks/exhaustive-deps
  const voy = useRows<Row>('cfs_voyages', { select: 'id', limit: 5000 })
  const tar = useRows<Row>('cfs_tariffs', { select: 'id, customer_id, status', limit: 5000 })
  const look = useRows<Row>('cfs_lookups', { select: 'id', limit: 2000 })
  const card = (k: string): HubCard | null => {
    const l = lists.find((x) => tabOf[x.t] === k)
    if (l) return { key: k, title: MASTERS[l.t].title, n: l.r.rows.length, rev: l.r.rows.filter((x) => x.review_status === 'review').length, note: l.t === 'cfs_customers' ? `${new Set(tar.rows.filter((t) => t.status === 'active' && t.customer_id).map((t) => t.customer_id)).size} with a tariff · ${l.r.rows.filter((x) => !x.gstin).length} without GSTIN` : MASTERS[l.t].hint }
    if (k === 'charges') return { key: k, title: 'Charge list', n: charges.rows.length, rev: charges.rows.filter((x) => x.review_status === 'review').length, note: 'Items on invoices, tariffs and bills, with GST' }
    if (k === 'tariffs') return { key: k, title: 'Our tariff', n: tar.rows.filter((t) => t.status === 'active').length, rev: 0, note: 'What we charge each customer' }
    if (k === 'buying') return { key: k, title: 'CFS rates', n: 0, rev: 0, note: 'What MSWC and DRT charge us' }
    if (k === 'missing') return { key: k, title: 'Missing rates', n: 0, rev: 0, note: 'Charges an invoice would find no price for' }
    if (k === 'voyages') return { key: k, title: 'Vessels and voyages', n: voy.rows.length, rev: 0, note: 'ETA, ETB and IGM per vessel-voyage', path: '/cfs/vessels' }
    if (k === 'lists') return { key: k, title: 'Lists', n: look.rows.length, rev: 0, note: 'Container sizes and types, cargo, delivery types, empty depots, terminals' }
    if (k === 'items') return { key: k, title: 'Zoho items', n: 0, rev: 0, note: 'Items read from Zoho' }
    if (k === 'sync') return { key: k, title: 'Sync log', n: 0, rev: 0, note: 'Zoho refreshes' }
    return null
  }
  return (
    <>
      <div className="mb-4 max-w-md"><Input placeholder="Search every master (name or GSTIN)" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {hits.length > 0 && <Card className="mb-4" pad={false}><Table head={['Name', 'Master']}>{hits.map((h, i) => <Tr key={i} onClick={() => onOpen(h.tab, h.tab === 'charges' ? undefined : String(h.x.id))}><Td bold>{String(h.x.name)}</Td><Td>{h.what}</Td></Tr>)}</Table></Card>}
      {/* Change 7 (21 Dec): the RKS masters page: lists in folding groups, each list opens with its count; a customer opens with its tariff */}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {GROUPS.map((g) => <HubGroup key={g.label} label={g.label} items={g.items.map((k) => card(k)).filter((c): c is HubCard => !!c)} onOpen={onOpen} />)}
      </div>
    </>
  )
}

const GROUPS: { label: string; items: string[] }[] = [
  { label: 'Customers and vendors', items: ['customers', 'vendors'] },
  { label: 'CHA, shipper and consignee', items: ['parties'] },
  { label: 'Shipping', items: ['lines', 'vessels', 'voyages'] },
  { label: 'Billing and tariffs', items: ['tariffs', 'buying', 'missing', 'charges', 'items'] },
  { label: 'Lists and sync', items: ['lists', 'sync'] },
]
interface HubCard { key: string; title: string; n: number; rev: number; note?: string; path?: string }
/** One folding group, like the RKS masters page: the header counts its lists and entries; open, each list shows its count and opens on a click. */
function HubGroup({ label, items, onOpen }: { label: string; items: HubCard[]; onOpen: (tab: string) => void }) {
  const [open, setOpen] = useState(true)
  const total = items.reduce((a, c) => a + c.n, 0); const rev = items.reduce((a, c) => a + c.rev, 0)
  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-hov">
        <span><span className="block text-[14.5px] font-semibold text-ink">{label}<span className="ml-2 text-[12px] font-normal text-mut">{items.length} {items.length === 1 ? 'list' : 'lists'}{total ? ` · ${total.toLocaleString('en-IN')} entries` : ''}</span>{rev > 0 && <span className="ml-2"><Chip tone="amber" dot={false}>{rev} to review</Chip></span>}</span><span className="block text-[12px] text-mut">{items.map((c) => c.title).join(', ')}</span></span>
        <ChevronRight size={16} className={`shrink-0 text-mut transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && <ul className="border-t border-line">{items.map((c) => (
        <li key={c.key} className="border-b border-line last:border-0">
          {c.path ? <Link to={c.path} className="flex items-center justify-between px-4 py-2.5 hover:bg-hov"><HubRow c={c} /></Link>
            : <button type="button" onClick={() => onOpen(c.key)} className="flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-hov"><HubRow c={c} /></button>}
        </li>))}</ul>}
    </div>
  )
}
const HubRow = ({ c }: { c: HubCard }) => (<><span><span className="text-[13.5px] font-medium text-ink">{c.title}{c.n > 0 && <span className="ml-1.5 text-[12px] text-mut">({c.n.toLocaleString('en-IN')})</span>}</span>{c.rev > 0 && <span className="ml-2"><Chip tone="amber" dot={false}>{c.rev} to review</Chip></span>}{c.note && <span className="block text-[12px] text-mut">{c.note}</span>}</span><ChevronRight size={14} className="text-mut" /></>)
