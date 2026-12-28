import { useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import { Button } from '../../components/ui/Button'
import { DeleteButton } from '../../components/ui/DeleteButton'
import { UploadButton } from '../../components/ui/UploadButton'
import { toast } from '../../components/ui/Toast'
import { askText } from '../../components/ui/askText'
import { openCfsFile, safeName } from '../../components/cfs/FxPaidSidebar'
import { Chip, ErrorLine, Input, Lab, Select, Table, Td, Tr } from '../../components/cfs/ui'
import { fmtDate, useCfsTenant, useRows } from '../../lib/cfs/core'
import { gstinOffline } from '../../lib/gstinAutofill'
import { gstinProblem } from '../../lib/gstin'
import { uploadProblem } from '../../lib/uploadRules'

/** Branches, contacts and documents of a Fedrex customer, vendor, CHA, shipper or consignee, as on the RKS party page (SQL 3902). */
interface P { table: string; id: string; canEdit: boolean }
const useOwn = <T,>(t: string, p: P) => useRows<T>(t, { build: (q) => q.eq('owner_table', p.table).eq('owner_id', p.id), order: 'id', asc: true, deps: [p.id], limit: 500 })

interface Branch { id?: string; name: string; gstin: string; address: string; city: string; state: string; pincode: string; active: boolean }
export function PartyBranches(p: P) {
  const tenant = useCfsTenant(); const r = useOwn<Branch>('cfs_party_branches', p); const [e, setE] = useState<Branch | null>(null); const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof Branch, v: string) => setE((x) => x && ({ ...x, [k]: v, ...(k === 'gstin' && gstinOffline(v) ? { state: x.state || (gstinOffline(v)!.state ?? '') } : {}) }))
  const save = async () => {
    if (!e?.name.trim()) { setErr('Type the branch name.'); return }
    const g = (e.gstin ?? '').trim().toUpperCase(); const bad = g ? gstinProblem(g) : null; if (bad) { setErr(bad); return }
    const n = (s: string | null) => (s ?? '').trim() || null
    const row = { name: e.name.trim(), gstin: g || null, address: n(e.address), city: n(e.city), state: n(e.state), pincode: n(e.pincode), active: e.active }
    const { error } = e.id ? await supabase.from('cfs_party_branches').update(row).eq('id', e.id) : await supabase.from('cfs_party_branches').insert({ ...row, tenant_id: tenant, owner_table: p.table, owner_id: p.id })
    if (error) setErr(error.message); else { setE(null); setErr(null); toast('Branch saved'); r.reload() }
  }
  return (<>
    <ErrorLine msg={err ?? r.error} />
    <Table head={['Branch', 'GSTIN', 'Address', 'State', '']} loading={r.loading} empty="No branches. An invoice uses the main address.">
      {r.rows.map((b) => <Tr key={b.id}><Td bold>{b.name}{!b.active && <> <Chip tone="gray" dot={false}>Off</Chip></>}</Td><Td>{b.gstin}</Td><Td className="whitespace-normal">{[b.address, b.city, b.pincode].filter(Boolean).join(', ')}</Td><Td>{b.state}</Td><Td>{p.canEdit && <button type="button" className="text-[12.5px] font-medium text-acc hover:underline" onClick={() => setE(b)}>Edit</button>}</Td></Tr>)}
    </Table>
    {p.canEdit && !e && <div className="mt-3"><Button size="sm" variant="secondary" onClick={() => setE({ name: '', gstin: '', address: '', city: '', state: '', pincode: '', active: true })}>+ Add branch</Button></div>}
    {e && <div className="mt-4 rounded-[12px] border border-line p-4"><div className="grid gap-3 sm:grid-cols-2">
      <Lab label="Branch name"><Input value={e.name} onChange={(x) => set('name', x.target.value)} placeholder="Bhiwandi" /></Lab><Lab label="GSTIN"><Input value={e.gstin ?? ''} onChange={(x) => set('gstin', x.target.value.toUpperCase().replace(/\s/g, ''))} /></Lab>
      <Lab label="Address" wide><Input value={e.address ?? ''} onChange={(x) => set('address', x.target.value)} /></Lab><Lab label="City"><Input value={e.city ?? ''} onChange={(x) => set('city', x.target.value)} /></Lab><Lab label="PIN code"><Input value={e.pincode ?? ''} onChange={(x) => set('pincode', x.target.value)} /></Lab><Lab label="State"><Input value={e.state ?? ''} onChange={(x) => set('state', x.target.value)} /></Lab>
      <label className="flex items-center gap-2 self-end pb-2 text-[13px]"><input type="checkbox" checked={e.active} onChange={(x) => setE({ ...e, active: x.target.checked })} />In use</label></div>
      <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => void save()}>Save branch</Button><Button size="sm" variant="secondary" onClick={() => { setE(null); setErr(null) }}>Cancel</Button></div></div>}
  </>)
}

interface Contact { id?: string; name: string; role: string; phone: string; email: string; active: boolean }
export function PartyContacts(p: P) {
  const tenant = useCfsTenant(); const r = useOwn<Contact>('cfs_party_contacts', p); const [e, setE] = useState<Contact | null>(null); const [err, setErr] = useState<string | null>(null)
  const save = async () => {
    if (!e?.name.trim()) { setErr('Type the name.'); return }
    const mail = (e.email ?? '').trim(); if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) { setErr('That is not an email address.'); return }
    const row = { name: e.name.trim(), role: (e.role ?? '').trim() || null, phone: (e.phone ?? '').trim() || null, email: mail || null, active: e.active }
    const { error } = e.id ? await supabase.from('cfs_party_contacts').update(row).eq('id', e.id) : await supabase.from('cfs_party_contacts').insert({ ...row, tenant_id: tenant, owner_table: p.table, owner_id: p.id })
    if (error) setErr(error.message); else { setE(null); setErr(null); toast('Contact saved'); r.reload() }
  }
  return (<>
    <ErrorLine msg={err ?? r.error} />
    <Table head={['Name', 'Role', 'Phone', 'Email', '']} loading={r.loading} empty="No contacts yet.">
      {r.rows.map((c) => <Tr key={c.id}><Td bold>{c.name}{!c.active && <> <Chip tone="gray" dot={false}>Off</Chip></>}</Td><Td>{c.role}</Td><Td>{c.phone}</Td><Td>{c.email}</Td><Td>{p.canEdit && <button type="button" className="text-[12.5px] font-medium text-acc hover:underline" onClick={() => setE(c)}>Edit</button>}</Td></Tr>)}
    </Table>
    {p.canEdit && !e && <div className="mt-3"><Button size="sm" variant="secondary" onClick={() => setE({ name: '', role: '', phone: '', email: '', active: true })}>+ Add contact</Button></div>}
    {e && <div className="mt-4 rounded-[12px] border border-line p-4"><div className="grid gap-3 sm:grid-cols-2">{([['name', 'Name'], ['role', 'Role (accounts, documents, gate)'], ['phone', 'Phone'], ['email', 'Email']] as const).map(([k, l]) => <Lab key={k} label={l}><Input value={e[k] ?? ''} onChange={(x) => setE({ ...e, [k]: x.target.value })} /></Lab>)}
      <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={e.active} onChange={(x) => setE({ ...e, active: x.target.checked })} />In use</label></div>
      <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => void save()}>Save contact</Button><Button size="sm" variant="secondary" onClick={() => { setE(null); setErr(null) }}>Cancel</Button></div></div>}
  </>)
}

const DOC_KINDS = ['GST certificate', 'PAN card', 'IEC', 'Cancelled cheque', 'MSME certificate', 'KYC', 'Agreement or tariff', 'CHA licence', 'Other']
export function PartyDocs(p: P) {
  const tenant = useCfsTenant(); const me = useAuthStore((s) => s.profile?.name ?? null)
  const r = useOwn<{ id: string; kind: string; file_name: string; storage_path: string; by_name: string | null; at: string; removed_at: string | null }>('cfs_party_docs', p)
  const [kind, setKind] = useState(DOC_KINDS[0]); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const add = async (f: File) => {
    const bad = uploadProblem(f); if (bad) { setErr(bad); return }
    setBusy(true); setErr(null)
    const path = `${tenant}/parties/${p.id}/${Date.now()}-${safeName(f.name)}`
    const up = await supabase.storage.from('cfs-files').upload(path, f, { contentType: f.type, upsert: false })
    const { error } = up.error ? up : await supabase.from('cfs_party_docs').insert({ tenant_id: tenant, owner_table: p.table, owner_id: p.id, kind, file_name: f.name, storage_path: path, size_bytes: f.size, by_name: me })
    setBusy(false); if (error) setErr(error.message); else { toast('Document added'); r.reload() }
  }
  const remove = async (id: string, name: string) => {
    if (!(await askText(`Reason for removing ${name}`))) return
    const { error } = await supabase.from('cfs_party_docs').update({ removed_at: new Date().toISOString(), removed_by_name: me }).eq('id', id)
    if (error) return error.message
    r.reload()
  }
  return (<>
    <ErrorLine msg={err ?? r.error} />
    <Table head={['Document', 'File', 'Added', '']} loading={r.loading} empty="No documents yet.">
      {r.rows.filter((d) => !d.removed_at).map((d) => <Tr key={d.id}><Td bold>{d.kind}</Td><Td><button type="button" className="text-acc hover:underline" onClick={() => void openCfsFile(d.storage_path)}>{d.file_name}</button></Td><Td>{fmtDate(d.at)}{d.by_name ? ` by ${d.by_name}` : ''}</Td><Td>{p.canEdit && <DeleteButton asks={false} verb="Remove" what={d.file_name} onConfirm={() => remove(d.id, d.file_name)} />}</Td></Tr>)}
    </Table>
    {p.canEdit && <div className="mt-3 flex flex-wrap items-center gap-2"><Select aria-label="Kind of document" className="!w-auto" value={kind} onChange={(e) => setKind(e.target.value)}>{DOC_KINDS.map((k) => <option key={k}>{k}</option>)}</Select><UploadButton variant="secondary" busy={busy} onFile={(f: File) => void add(f)}>Add file</UploadButton></div>}
  </>)
}
