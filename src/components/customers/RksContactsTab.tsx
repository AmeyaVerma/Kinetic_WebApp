import { useEffect, useState } from 'react'
import { Plus, Star, Trash2 } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { Select, TextInput } from '../ui/Field'

interface Ct { id: string; name: string; designation: string | null; email: string | null; contact_number: string | null; department?: string | null; is_primary?: boolean }
const DEPTS = ['Commercial', 'Operations', 'Finance', 'Documentation']

/**
 * #126 (RKS): a customer's contacts, kept in party_authorized_persons (the same people the Parties master lists), with a phone
 * and one primary contact. Before SQL 0895 the department and the primary flag are not stored, and the tab says so.
 */
export function RksContactsTab({ partyId, canEdit }: { partyId: string; canEdit: boolean }) {
  const [rows, setRows] = useState<Ct[] | null>(null)
  const [full, setFull] = useState(true)
  const [f, setF] = useState({ name: '', designation: '', email: '', phone: '', department: 'Operations' })
  const [err, setErr] = useState('')

  const load = async () => {
    const a = await supabase.from('party_authorized_persons').select('id, name, designation, email, contact_number, department, is_primary').eq('party_id', partyId).order('created_at')
    if (!a.error) { setFull(true); setRows((a.data as Ct[]) ?? []); return }
    const b = await supabase.from('party_authorized_persons').select('id, name, designation, email, contact_number').eq('party_id', partyId).order('created_at')
    setFull(false); setRows((b.data as Ct[]) ?? [])
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [partyId])

  const primaryCount = (rows ?? []).filter((r) => r.is_primary).length
  const emailOk = !f.email || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)
  const phoneOk = !f.phone || /^[+\d][\d\s()-]{5,}$/.test(f.phone)
  const ready = f.name.trim() && (f.email || f.phone) && emailOk && phoneOk

  const add = async () => {
    setErr('')
    const tenant = (await supabase.from('parties').select('tenant_id').eq('id', partyId).maybeSingle()).data as { tenant_id: string } | null
    const row: Record<string, unknown> = { party_id: partyId, tenant_id: tenant?.tenant_id, name: f.name.trim(), designation: f.designation.trim() || null, email: f.email.trim() || null, contact_number: f.phone.trim() || null }
    if (full) { row.department = f.department; row.is_primary = (rows ?? []).length === 0 }
    const { error } = await supabase.from('party_authorized_persons').insert(row)
    if (error) { setErr(error.message); return }
    setF({ name: '', designation: '', email: '', phone: '', department: f.department })
    void load()
  }
  const makePrimary = async (id: string) => {
    setErr('')
    const { error } = await supabase.rpc('set_primary_contact', { p_contact: id })
    if (error) setErr(error.message); else void load()
  }
  const remove = async (id: string) => {
    setErr('')
    const { error } = await supabase.from('party_authorized_persons').delete().eq('id', id)
    if (error) setErr(error.message); else void load()
  }

  if (rows === null) return <p className="text-xs text-text-muted">Loading…</p>
  return (
    <div className="space-y-3">
      {!full && <p className="rounded-btn border border-border bg-chip-customs-bg px-3 py-2 text-xs text-warning">The department and the primary contact save once the database update (SQL 0895) is applied. Name, email, phone and designation save now.</p>}
      {full && rows.length > 0 && primaryCount === 0 && <p className="text-xs text-warning">No primary contact yet. Mark one with the star.</p>}
      {rows.length === 0 && <p className="text-xs text-text-muted">No contacts yet.</p>}
      <div className="space-y-1.5">
        {rows.map((ct) => (
          <div key={ct.id} className="flex flex-wrap items-center gap-2 rounded-btn border border-border bg-surface px-3 py-2 text-xs">
            {full && (
              <button type="button" disabled={!canEdit || ct.is_primary} onClick={() => void makePrimary(ct.id)} aria-label={ct.is_primary ? 'Primary contact' : 'Make primary contact'} title={ct.is_primary ? 'Primary contact' : 'Make primary'}
                className={`p-0.5 ${ct.is_primary ? 'text-accent' : 'text-text-muted hover:text-accent'} disabled:cursor-default`}>
                <Star size={14} fill={ct.is_primary ? 'currentColor' : 'none'} />
              </button>
            )}
            <span className="font-medium text-text">{ct.name}</span>
            {ct.designation && <span className="text-text-muted">{ct.designation}</span>}
            {ct.department && <span className="rounded-badge bg-surface-head px-2 py-0.5 text-[10px] font-semibold text-text">{ct.department}</span>}
            {ct.is_primary && <span className="rounded-badge bg-accent-tint px-2 py-0.5 text-[10px] font-semibold text-accent">Primary</span>}
            <span className="ml-auto flex flex-wrap gap-3 text-text-2">
              {ct.email && <a className="text-link hover:underline" href={`mailto:${ct.email}`}>{ct.email}</a>}
              {ct.contact_number && <a className="text-link hover:underline" href={`tel:${ct.contact_number.replace(/\s/g, '')}`}>{ct.contact_number}</a>}
            </span>
            {canEdit && <button type="button" aria-label="Remove contact" className="p-1 text-text-muted hover:text-danger" onClick={() => void remove(ct.id)}><Trash2 size={13} /></button>}
          </div>
        ))}
      </div>
      {canEdit && (
        <div className="grid grid-cols-1 gap-2 rounded-btn border border-border bg-surface p-3 sm:grid-cols-3 lg:grid-cols-6">
          <div><p className="mb-1 text-[11px] text-text-2">Name</p><TextInput value={f.name} onChange={(e) => setF((x) => ({ ...x, name: e.target.value }))} /></div>
          <div><p className="mb-1 text-[11px] text-text-2">Designation</p><TextInput value={f.designation} onChange={(e) => setF((x) => ({ ...x, designation: e.target.value }))} /></div>
          <div><p className="mb-1 text-[11px] text-text-2">Email</p><TextInput type="email" value={f.email} onChange={(e) => setF((x) => ({ ...x, email: e.target.value }))} />{!emailOk && <p className="mt-0.5 text-[11px] text-danger">Check the email.</p>}</div>
          <div><p className="mb-1 text-[11px] text-text-2">Phone</p><TextInput type="tel" value={f.phone} placeholder="+91 98xxx xxxxx" onChange={(e) => setF((x) => ({ ...x, phone: e.target.value }))} />{!phoneOk && <p className="mt-0.5 text-[11px] text-danger">Digits, spaces and + only.</p>}</div>
          <div><p className="mb-1 text-[11px] text-text-2">Department</p><Select value={f.department} disabled={!full} onChange={(e) => setF((x) => ({ ...x, department: e.target.value }))}>{DEPTS.map((d) => <option key={d}>{d}</option>)}</Select></div>
          <div className="flex items-end"><Button size="sm" variant="secondary" disabled={!ready} className="disabled:opacity-50" onClick={() => void add()}><Plus size={13} /> Add contact</Button></div>
        </div>
      )}
      {err && <p className="text-xs text-danger">{err}</p>}
      {canEdit && <p className="text-[11px] text-text-muted">The first contact added becomes the primary one. A contact needs an email or a phone.</p>}
    </div>
  )
}
