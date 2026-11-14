import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Upload } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { Select } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { downloadCsv } from '../../lib/csv'
import { SPECS, checkRows, parseCsv, templateCsv, type Entity, type RowResult } from '../../lib/importCheck'

/**
 * Import dry run (REQ-036, Phase 8). Download a template, fill it, check it here:
 * rows accepted, rows rejected and why, and counts. NOTHING IS WRITTEN. Importing
 * itself is switched on once the real files are signed off.
 */
export function ImportCheckPage() {
  const [entity, setEntity] = useState<Entity>('parties')
  const [fileName, setFileName] = useState('')
  const [report, setReport] = useState<{ results: RowResult[]; headerProblems: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [testRows, setTestRows] = useState<{ kind: string; id: string; label: string }[]>([])
  useEffect(() => {
    void (async () => {
      const { data } = await supabase.rpc('list_test_data')
      setTestRows((data as { kind: string; id: string; label: string }[]) ?? [])
    })()
  }, [])

  const downloadTemplate = () => {
    const blob = new Blob([templateCsv(entity)], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${entity}-template.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const check = async (file: File) => {
    setBusy(true)
    setFileName(file.name)
    const table = parseCsv(await file.text())
    const existing: Parameters<typeof checkRows>[2] = {}
    if (entity === 'parties') {
      const { data } = await supabase.from('parties').select('code, gstin').limit(10000)
      existing.codes = new Set(((data as { code: string }[]) ?? []).map((r) => r.code.toUpperCase()))
      existing.gstins = new Set(((data as { gstin: string | null }[]) ?? []).filter((r) => r.gstin).map((r) => r.gstin!.toUpperCase()))
    } else if (entity === 'bookings') {
      const { data } = await supabase.from('parties').select('code').limit(10000)
      existing.customerCodes = new Set(((data as { code: string }[]) ?? []).map((r) => r.code.toUpperCase()))
    } else {
      const [b, i] = await Promise.all([
        supabase.from('bookings').select('booking_ref').limit(10000),
        supabase.from('invoices').select('zoho_invoice_id').limit(10000),
      ])
      existing.bookingRefs = new Set(((b.data as { booking_ref: string }[]) ?? []).map((r) => r.booking_ref))
      existing.zohoNos = new Set(((i.data as { zoho_invoice_id: string | null }[]) ?? []).filter((r) => r.zoho_invoice_id).map((r) => r.zoho_invoice_id!))
    }
    const r = checkRows(entity, table, existing)
    setReport({ results: r.results, headerProblems: r.headerProblems })
    setBusy(false)
  }

  const ok = report?.results.filter((r) => r.problems.length === 0).length ?? 0
  const bad = report?.results.filter((r) => r.problems.length > 0) ?? []

  return (
    <div className="space-y-5">
      <div>
        <Link to="/admin/users" className="text-xs text-link hover:underline">← Users and roles</Link>
        <h1 className="mt-1 text-2xl font-bold">Import check (dry run)</h1>
        <p className="mt-1 text-sm text-muted">Check a file before it is ever loaded. Nothing is written to the system from this page.</p>
      </div>
      <Card className="space-y-3 p-5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-muted">What is in the file
            <Select className="mt-1" value={entity} onChange={(e) => { setEntity(e.target.value as Entity); setReport(null) }}>
              {(Object.keys(SPECS) as Entity[]).map((k) => <option key={k} value={k}>{SPECS[k].label}</option>)}
            </Select>
          </label>
          <Button size="sm" variant="secondary" onClick={downloadTemplate}><Download size={13} /> Download template</Button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-btn border border-line px-3 py-2 text-xs font-medium text-body hover:bg-surface-2">
            <Upload size={13} /> {busy ? 'Checking…' : 'Choose CSV to check'}
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void check(f) }} />
          </label>
        </div>
        <p className="text-[11px] text-muted">Required columns: {SPECS[entity].required.join(', ')}. Dates are YYYY-MM-DD.</p>
      </Card>

      <Card className="space-y-2 p-5">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-semibold">Test data ({testRows.length})</h3>
          <Button size="sm" variant="secondary" disabled={testRows.length === 0} className="disabled:opacity-50" onClick={() => downloadCsv('test-data-to-delete', testRows.map((r) => ({ kind: r.kind, label: r.label, id: r.id })))}>
            <Download size={13} /> Download list
          </Button>
        </div>
        <p className="text-xs text-muted">Records marked as test data. They are left out of the Tracker and Home counts. This list is for deleting them later; nothing is deleted from here.</p>
        <div className="max-h-48 overflow-y-auto text-xs">
          {testRows.map((r) => <p key={r.kind + r.id} className="flex gap-3 border-b border-line py-1"><span className="w-28 text-muted">{r.kind}</span><span className="font-mono">{r.label}</span></p>)}
        </div>
      </Card>

      {report && (
        <Card className="space-y-3 p-5">
          <p className="text-sm font-medium text-heading">{fileName}</p>
          {report.headerProblems.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-accent-coral">{report.headerProblems.map((p) => <li key={p}>{p}</li>)}</ul>
          )}
          <div className="flex flex-wrap gap-6 text-sm">
            <span>Rows read <span className="font-semibold text-heading">{report.results.length}</span></span>
            <span>Would be accepted <span className="font-semibold text-primary">{ok}</span></span>
            <span>Rejected <span className={`font-semibold ${bad.length ? 'text-accent-coral' : 'text-heading'}`}>{bad.length}</span></span>
          </div>
          {bad.length > 0 && (
            <>
              <Button size="sm" variant="secondary" onClick={() => downloadCsv(`${entity}-rejected`, bad.map((r) => ({ line: r.line, reasons: r.problems.join(' | '), ...r.values })))}>
                <Download size={13} /> Download rejected rows with reasons
              </Button>
              <div className="max-h-80 overflow-y-auto text-xs">
                {bad.slice(0, 200).map((r) => (
                  <p key={r.line} className="border-b border-line py-1.5"><span className="font-mono text-muted">line {r.line}</span> {r.problems.join(' ')}</p>
                ))}
                {bad.length > 200 && <p className="py-2 text-muted">…and {bad.length - 200} more in the download.</p>}
              </div>
            </>
          )}
          <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-muted">
            Nothing has been written. Loading a file is switched on after the counts above are signed off against the source.
          </p>
        </Card>
      )}
    </div>
  )
}
