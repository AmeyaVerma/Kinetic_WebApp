import { useState } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Select, TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { fillContainerSlots } from '../../lib/containerSlots'
import { readStatement } from '../../lib/spreadsheet'
import { IMPORT_SPECS, checkImport, importTemplateCsv, type ImportKind, type ImportRow } from '../../lib/excelImport'
import { useDataStore } from '../../store/useDataStore'
import { useAccess } from '../../lib/access'
import { BackLink } from '../../components/ui/BackLink'

/**
 * E1.12: import from Excel (.xlsx or .csv): containers, invoice lines and parties. Choose the kind (and the booking), pick the file, read the PREVIEW, and only then
 * press Import. Rows with a problem are never written; the good rows are. Everything goes through the same tables and database rules as typing it in by hand.
 */
export function ImportPage() {
  const access = useAccess()
  const { createParty, parties } = useDataStore()
  const [kind, setKind] = useState<ImportKind>('containers')
  const [bookingRef, setBookingRef] = useState('')
  const [table, setTable] = useState<string[][] | null>(null)
  const [preview, setPreview] = useState<{ headerProblems: string[]; rows: ImportRow[] } | null>(null)
  const [bookingId, setBookingId] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const spec = IMPORT_SPECS[kind]
  const allowed = kind === 'parties' ? access.can('master.parties.import.use') : kind === 'lines' ? access.can('rb.invoicing.use') || access.can('kb.invoicing.use') || access.can('kf.invoicing.use') : access.can('rb.container.use') || access.can('kb.container.use') || access.can('kf.container.use')

  const template = () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([importTemplateCsv(kind)], { type: 'text/csv' })); a.download = `import-${kind}-template.csv`; a.click(); URL.revokeObjectURL(a.href)
  }
  const runPreview = async (t: string[][]) => {
    setMsg(''); setBookingId(null)
    const existing: { containers?: Set<string>; gstins?: Set<string>; legalNames?: Set<string> } = {}
    if (spec.needsBooking) {
      const ref = bookingRef.trim()
      if (!ref) { setMsg('Type the booking number first.'); setPreview(null); return }
      const { data: b } = await supabase.from('ff_shipments').select('id, lc_closed').eq('ref', ref).is('deleted_at', null).maybeSingle()
      if (!b) { setMsg(`Booking ${ref} was not found.`); setPreview(null); return }
      if ((b as { lc_closed: boolean | null }).lc_closed) { setMsg(`Booking ${ref} is closed and cannot be changed.`); setPreview(null); return }
      setBookingId((b as { id: string }).id)
      if (kind === 'containers') {
        const { data: c } = await supabase.from('ff_containers').select('container_no').eq('ff_shipment_id', (b as { id: string }).id)
        existing.containers = new Set(((c as { container_no: string | null }[]) ?? []).map((x) => (x.container_no ?? '').toUpperCase()).filter(Boolean))
      }
    }
    if (kind === 'parties') {
      existing.gstins = new Set(parties.map((p) => String((p as { gstin?: string | null }).gstin ?? '').toUpperCase()).filter(Boolean))
      existing.legalNames = new Set(parties.map((p) => p.legalName.toLowerCase()))
    }
    setPreview(checkImport(kind, t, existing))
  }
  const pick = async (f: File | null) => {
    if (!f) return
    setMsg(''); setPreview(null)
    try { const t = await readStatement(f); setTable(t); await runPreview(t) } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not read the file.') }
  }
  const good = preview?.rows.filter((r) => r.problems.length === 0) ?? []

  const commit = async () => {
    if (!preview || good.length === 0) return
    if (!window.confirm(`Import ${good.length} row${good.length === 1 ? '' : 's'}? Rows with problems (${preview.rows.length - good.length}) are skipped.`)) return
    setBusy(true); setMsg('')
    let done = 0; const fails: string[] = []
    for (const r of good) {
      const v = r.values
      let error: string | null = null
      if (kind === 'containers') {
        const net = v.net_weight_kg ? Number(v.net_weight_kg) : null
        // a booked blank slot takes the number first; only beyond the slots is a new row added
        const res = bookingId ? await fillContainerSlots(bookingId, [{ no: v.container_no, extra: { packages: v.packages || null, net_weight_kg: net } }]) : { error: 'Pick the booking first.' }
        error = res.error
      } else if (kind === 'lines') {
        const res = await supabase.from('ff_rate_lines').insert({ ff_shipment_id: bookingId, item_name: v.item_name, sac_hsn: v.sac_hsn || null, quantity: Number(v.quantity) || 1, unit: v.unit || 'NOS', currency: (v.currency || 'INR').toUpperCase(), sell_rate: Number(v.sell_rate) })
        error = res.error?.message ?? null
      } else {
        const res = await createParty({ legalName: v.legal_name, displayName: v.legal_name, partyType: (v.party_type || 'Local') as 'Local', gstin: v.gstin || null, pan: v.pan || null, email: v.email || null, city: v.city || null, country: v.country || null } as unknown as Parameters<typeof createParty>[0])
        error = res.error
      }
      if (error) fails.push(`Line ${r.line}: ${error}`); else done++
    }
    setBusy(false)
    setMsg(`${done} row${done === 1 ? '' : 's'} imported.${fails.length ? ` ${fails.length} failed: ${fails.slice(0, 3).join(' | ')}` : ''}`)
    if (done > 0) { setPreview(null); setTable(null) }
  }

  return (
    <div className="space-y-5">
      <HeroTitle><BackLink to="/master/parties" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Master data</BackLink>
      <h1 className="text-2xl font-bold">Import from Excel</h1></HeroTitle>
      <Card className="space-y-4 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-[11px] font-semibold text-muted">What to import
            <Select className="mt-0.5" value={kind} onChange={(e) => { setKind(e.target.value as ImportKind); setPreview(null); setTable(null); setMsg('') }}>
              {(Object.keys(IMPORT_SPECS) as ImportKind[]).map((k) => <option key={k} value={k}>{IMPORT_SPECS[k].label}</option>)}
            </Select>
          </label>
          {spec.needsBooking && <label className="text-[11px] font-semibold text-muted">Booking number<TextInput className="mt-0.5" value={bookingRef} onChange={(e) => { setBookingRef(e.target.value); setPreview(null) }} placeholder="Booking number" /></label>}
          <Button size="sm" variant="secondary" onClick={template}>Download the template</Button>
        </div>
        <p className="text-xs text-muted">Columns: {spec.columns.join(', ')}. Required: {spec.required.join(', ')}.</p>
        {allowed
          ? <input type="file" accept=".xlsx,.csv" aria-label="Choose the Excel or CSV file" onChange={(e) => void pick(e.target.files?.[0] ?? null)} className="block text-xs" />
          : <p className="text-sm text-muted">You do not have the tick to import this kind of file.</p>}
        {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-heading" role="status">{msg}</p>}
        {preview && (
          <div className="space-y-2" data-testid="import-preview">
            {preview.headerProblems.map((p) => <p key={p} className="text-xs text-red-600">{p}</p>)}
            <p className="text-sm text-heading">{good.length} of {preview.rows.length} rows are ready. {preview.rows.length - good.length > 0 ? `${preview.rows.length - good.length} have problems and will be skipped.` : ''}</p>
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-left text-xs"><thead><tr className="border-b border-line text-muted"><th className="py-1 pr-2">Line</th>{spec.columns.map((c) => <th key={c} className="pr-2">{c}</th>)}<th>Result</th></tr></thead>
                <tbody>{preview.rows.map((r) => (
                  <tr key={r.line} className={`border-b border-line ${r.problems.length ? 'bg-red-50' : ''}`}><td className="py-1 pr-2">{r.line}</td>{spec.columns.map((c) => <td key={c} className="pr-2">{r.values[c] ?? ''}</td>)}<td className={r.problems.length ? 'text-red-600' : 'text-primary'}>{r.problems.length ? r.problems.join(' ') : 'Ready'}</td></tr>
                ))}</tbody></table>
            </div>
            <Button size="sm" disabled={busy || good.length === 0 || preview.headerProblems.length > 0} className="disabled:opacity-50" onClick={() => void commit()}>Import {good.length} row{good.length === 1 ? '' : 's'}</Button>
            {table && <button className="ml-3 text-xs text-muted hover:underline" onClick={() => { setPreview(null); setTable(null) }}>Cancel</button>}
          </div>
        )}
      </Card>
    </div>
  )
}
