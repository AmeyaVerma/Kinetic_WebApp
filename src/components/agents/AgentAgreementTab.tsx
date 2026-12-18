import { useCallback, useEffect, useState } from 'react'
import { Eye, Pencil, Plus, Trash2 } from 'lucide-react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { Loading } from '../ui/Loading'
import { supabase } from '../../lib/supabaseClient'
import { fmtDate, fmtDateTime } from '../../lib/dates'
import { DateBox } from '../ui/DateInput'

interface AgreementFile { id: string; file_name: string; storage_path: string; version: number; valid_from: string | null; valid_to: string | null; uploaded_by_name: string | null; uploaded_at: string }
interface Charge { id: string; section: string; charge: string; size: string; direction: string; unit: string; currency: string; rate: number; valid_from: string; valid_to: string | null; clause: string | null }
interface Hist { id: string; op: string; old_row: Charge | null; new_row: Charge | null; reason: string | null; requested_by: string | null; approved_by: string | null; decided_at: string }
type Draft = { section: string; charge: string; size: string; direction: string; unit: string; currency: string; rate: string; valid_from: string; valid_to: string; clause: string }

const EMPTY: Draft = { section: 'General', charge: '', size: 'Any', direction: 'Both', unit: 'Per container', currency: 'USD', rate: '', valid_from: '', valid_to: '', clause: '' }

/**
 * The agent's agreement (the signed file, with the dates it is valid) and its agreed-charges table (Phase 8, B6/C16). An Admin can ask to
 * add, change or remove a line, but the change is made only when a SECOND Admin approves it in Approvals; every change is kept in the history.
 */
export function AgentAgreementTab({ agentId, canEdit, isAdmin }: { agentId: string; canEdit: boolean; isAdmin: boolean }) {
  const [files, setFiles] = useState<AgreementFile[] | null>(null)
  const [charges, setCharges] = useState<Charge[]>([])
  const [hist, setHist] = useState<Hist[]>([])
  const [pending, setPending] = useState<{ summary: string; requested_by: string } | null>(null)
  const [dates, setDates] = useState<Record<string, { from: string; to: string }>>({})
  const [form, setForm] = useState<{ id: string | null; d: Draft; op: 'INSERT' | 'UPDATE' | 'DELETE' } | null>(null)
  const [why, setWhy] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const [f, c, h, p] = await Promise.all([
      supabase.from('agent_doc_files').select('id, file_name, storage_path, version, valid_from, valid_to, uploaded_by_name, uploaded_at').eq('agent_id', agentId).eq('slot', 'AGREEMENT').is('deleted_at', null).order('version', { ascending: false }),
      supabase.from('agent_agreed_charges').select('*').eq('agent_id', agentId).order('section').order('charge'),
      supabase.from('agent_charge_history').select('*').eq('agent_id', agentId).order('decided_at', { ascending: false }).limit(30),
      supabase.from('approvals').select('summary, requested_by').eq('entity_type', 'agent_charges').eq('entity_id', agentId).eq('status', 'Pending').maybeSingle(),
    ])
    const fl = (f.data as AgreementFile[]) ?? []
    setFiles(fl)
    setDates(Object.fromEntries(fl.map((x) => [x.id, { from: x.valid_from ?? '', to: x.valid_to ?? '' }])))
    setCharges((c.data as Charge[]) ?? [])
    setHist((h.data as Hist[]) ?? [])
    setPending((p.data as { summary: string; requested_by: string } | null) ?? null)
  }, [agentId])
  useEffect(() => { void load() }, [load])

  const view = async (f: AgreementFile) => {
    const { data } = await supabase.storage.from('ff-doc-files').createSignedUrl(f.storage_path, 120)
    if (data) window.open(data.signedUrl, '_blank'); else setMsg('Could not open that file.')
  }
  const saveDates = async (id: string) => {
    const x = dates[id]
    const { error } = await supabase.rpc('set_agent_agreement_dates', { p_id: id, p_from: x.from || null, p_to: x.to || null })
    setMsg(error ? error.message : 'Dates saved.')
    await load()
  }

  const open = (c: Charge | null, op: 'INSERT' | 'UPDATE' | 'DELETE') => {
    setMsg(''); setWhy('')
    setForm({ id: c?.id ?? null, op, d: c ? { section: c.section, charge: c.charge, size: c.size, direction: c.direction, unit: c.unit, currency: c.currency, rate: String(c.rate), valid_from: c.valid_from, valid_to: c.valid_to ?? '', clause: c.clause ?? '' } : EMPTY })
  }
  const send = async () => {
    if (!form) return
    setBusy(true); setMsg('')
    const row = form.op === 'DELETE' ? null : { ...form.d, rate: Number(form.d.rate), currency: form.d.currency.toUpperCase().trim() }
    const { error } = await supabase.rpc('request_agent_charge_change', { p_agent: agentId, p_op: form.op, p_charge: form.id, p_row: row, p_reason: why })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setForm(null)
    setMsg('Sent. A second Admin has to approve it in Approvals before the table changes.')
    await load()
  }
  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => form && setForm({ ...form, d: { ...form.d, [k]: e.target.value } })

  if (!files) return <Loading />
  return (
    <div className="space-y-4">
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}

      <Card className="space-y-2 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Agreement file</p>
        {files.length === 0 && <p className="text-sm text-muted">No agreement uploaded yet. Upload the signed agreement in the Documents tab (slot “Agency agreement”), then set the dates here.</p>}
        {files.map((f) => (
          <div key={f.id} className="flex flex-wrap items-center gap-3 text-[13px]">
            <span className="font-mono text-[11px] text-muted">v{f.version}</span>
            <span className="min-w-0 flex-1 truncate text-heading">{f.file_name}</span>
            <span className="text-[11px] text-muted">{f.uploaded_by_name ?? '—'} · {fmtDateTime(f.uploaded_at)}</span>
            <label className="text-[11px] text-muted">Valid from <DateBox disabled={!canEdit} className="ml-1 rounded-input border border-line bg-surface px-2 py-1 text-xs" value={dates[f.id]?.from ?? ''} onChange={(e) => setDates({ ...dates, [f.id]: { ...(dates[f.id] ?? { from: '', to: '' }), from: e.target.value } })} /></label>
            <label className="text-[11px] text-muted">to <DateBox disabled={!canEdit} className="ml-1 rounded-input border border-line bg-surface px-2 py-1 text-xs" value={dates[f.id]?.to ?? ''} onChange={(e) => setDates({ ...dates, [f.id]: { ...(dates[f.id] ?? { from: '', to: '' }), to: e.target.value } })} /></label>
            {canEdit && <Button size="sm" variant="secondary" disabled={!dates[f.id]?.from} onClick={() => void saveDates(f.id)}>Save dates</Button>}
            <Button size="sm" variant="ghost" onClick={() => void view(f)}><Eye size={13} /> View</Button>
          </div>
        ))}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">Agreed charges ({charges.length})</p>
          {isAdmin && <Button size="sm" disabled={!!pending} className="disabled:opacity-50" onClick={() => open(null, 'INSERT')}><Plus size={13} /> Add a charge</Button>}
        </div>
        {pending && <p className="border-b border-line bg-was px-4 py-2 text-xs text-[#92400E]">Waiting for a second Admin: {pending.summary} (asked by {pending.requested_by}). No other change can be asked until it is decided.</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] text-left text-sm">
            <thead><tr className="border-b border-line text-[11px] uppercase tracking-wide text-muted">
              {['Section', 'Charge', 'Size', 'Direction', 'Unit', 'Cur.', 'Rate', 'Valid from', 'Valid to', 'Clause'].map((h) => <th key={h} className="px-3 py-2.5 font-medium">{h}</th>)}<th />
            </tr></thead>
            <tbody>
              {charges.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-0 text-[13px]">
                  <td className="px-3 py-2">{c.section}</td><td className="px-3 py-2 font-medium text-heading">{c.charge}</td><td className="px-3 py-2">{c.size}</td>
                  <td className="px-3 py-2">{c.direction}</td><td className="px-3 py-2">{c.unit}</td><td className="px-3 py-2">{c.currency}</td>
                  <td className="px-3 py-2 font-mono">{Number(c.rate).toFixed(2)}</td><td className="px-3 py-2">{fmtDate(c.valid_from)}</td><td className="px-3 py-2">{c.valid_to ? fmtDate(c.valid_to) : '—'}</td>
                  <td className="px-3 py-2 text-xs text-muted">{c.clause ?? ''}</td>
                  <td className="px-3 py-2 text-right">{isAdmin && !pending && <><button type="button" className="mr-2 text-muted hover:text-heading" title="Ask to change" onClick={() => open(c, 'UPDATE')}><Pencil size={13} /></button><button type="button" className="text-muted hover:text-accent-coral" title="Ask to remove" onClick={() => open(c, 'DELETE')}><Trash2 size={13} /></button></>}</td>
                </tr>
              ))}
              {charges.length === 0 && <tr><td colSpan={11} className="px-4 py-6 text-center text-sm text-muted">No agreed charges yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {!isAdmin && <p className="px-4 py-2 text-[11px] text-muted">Only an Admin can ask to change the agreed charges, and a second Admin has to approve it.</p>}
      </Card>

      {form && (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-heading">{form.op === 'INSERT' ? 'Add a charge' : form.op === 'UPDATE' ? 'Change this charge' : `Remove “${form.d.charge}”`}</p>
          {form.op !== 'DELETE' && (
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              <label className="text-[11px] text-muted">Section<TextInput className="mt-0.5" value={form.d.section} onChange={set('section')} /></label>
              <label className="text-[11px] text-muted">Charge *<TextInput className="mt-0.5" value={form.d.charge} onChange={set('charge')} /></label>
              <label className="text-[11px] text-muted">Size<select className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-2 text-sm" value={form.d.size} onChange={set('size')}>{['Any', '20', '40', 'LCL'].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="text-[11px] text-muted">Direction<select className="mt-0.5 w-full rounded-input border border-line bg-surface px-2.5 py-2 text-sm" value={form.d.direction} onChange={set('direction')}>{['Both', 'Import', 'Export'].map((x) => <option key={x}>{x}</option>)}</select></label>
              <label className="text-[11px] text-muted">Unit<TextInput className="mt-0.5" value={form.d.unit} onChange={set('unit')} /></label>
              <label className="text-[11px] text-muted">Currency *<TextInput className="mt-0.5" value={form.d.currency} onChange={set('currency')} /></label>
              <label className="text-[11px] text-muted">Rate *<TextInput className="mt-0.5" type="number" value={form.d.rate} onChange={set('rate')} /></label>
              <label className="text-[11px] text-muted">Valid from *<DateBox className="mt-0.5 w-full rounded-input border border-border bg-surface px-2 py-1.5 text-sm" value={form.d.valid_from} onChange={set('valid_from')} /></label>
              <label className="text-[11px] text-muted">Valid to<DateBox className="mt-0.5 w-full rounded-input border border-border bg-surface px-2 py-1.5 text-sm" value={form.d.valid_to} onChange={set('valid_to')} /></label>
              <label className="col-span-2 text-[11px] text-muted">Clause<TextInput className="mt-0.5" value={form.d.clause} onChange={set('clause')} /></label>
            </div>
          )}
          <label className="block text-[11px] text-muted">Reason for the change *<TextInput className="mt-0.5" value={why} onChange={(e) => setWhy(e.target.value)} /></label>
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={busy || !why.trim() || (form.op !== 'DELETE' && (!form.d.charge.trim() || !form.d.rate || !form.d.valid_from))} className="disabled:opacity-50" onClick={() => void send()}>{busy ? 'Sending…' : 'Send for a second Admin'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
          </div>
        </Card>
      )}

      {hist.length > 0 && (
        <Card className="space-y-1.5 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">History of changes</p>
          {hist.map((h) => (
            <p key={h.id} className="text-[12px] text-body">
              {fmtDateTime(h.decided_at)} · {h.op === 'INSERT' ? 'Added' : h.op === 'UPDATE' ? 'Changed' : 'Removed'} <b>{(h.new_row ?? h.old_row)?.charge}</b>
              {h.op === 'UPDATE' && h.old_row && h.new_row ? ` (rate ${Number(h.old_row.rate).toFixed(2)} → ${Number(h.new_row.rate).toFixed(2)})` : ''} · asked by {h.requested_by ?? '—'}, approved by {h.approved_by ?? '—'}{h.reason ? ` · ${h.reason}` : ''}
            </p>
          ))}
        </Card>
      )}
    </div>
  )
}
