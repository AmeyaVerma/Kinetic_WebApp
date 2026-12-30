import { useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useFfKind } from '../../lib/company'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useAuthStore } from '../../store/useAuthStore'
import { exportTable } from '../reports/ops/exportReport'

/** Columns that mean nothing in a sheet: ids, tenant, audit stamps and test flags. */
const SKIP = /^(id|tenant_id|created_at|updated_at|created_by|updated_by|deleted_at|deleted_by|is_test|pending_by|review_status|review_note)$|_id$/
const header = (k: string) => k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
const cell = (v: unknown): string | number => v == null ? '' : typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)

/**
 * Part E (final decisions): "Download Excel on every master list". Reads the whole list the person may see (in pages of 1,000)
 * and saves it as an Excel file with the company's name and logo. Shows only at the RKS company.
 */
export function MasterTableExcel({ title, table, order = 'name', className = '' }: { title: string; table: string; order?: string; className?: string }) {
  const rks = useFfKind() === 'rks'
  const { logoUrl } = useCompanyBrand()
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (!rks) return null
  const run = async () => {
    setBusy(true); setMsg('')
    const all: Record<string, unknown>[] = []
    for (let from = 0; from < 100000; from += 1000) {
      let q = supabase.from(table).select('*').range(from, from + 999)
      if (order) q = q.order(order)
      let { data, error } = await q
      if (error && order) ({ data, error } = await supabase.from(table).select('*').range(from, from + 999))
      if (error) { setMsg('The list could not be read for the download.'); setBusy(false); return }
      const rows = (data as Record<string, unknown>[] | null) ?? []
      all.push(...rows.filter((r) => r.is_test !== true && r.deleted_at == null))
      if (rows.length < 1000) break
    }
    const keys = [...new Set(all.flatMap((r) => Object.keys(r)))].filter((k) => !SKIP.test(k))
    try {
      const why = await exportTable('xlsx', { title, headers: keys.map(header), rows: all.map((r) => keys.map((k) => cell(r[k]))) }, { company, logoUrl })
      if (why) setMsg(why)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'The download did not work.') } finally { setBusy(false) }
  }
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <Button data-own-excel size="sm" variant="secondary" disabled={busy} onClick={() => void run()}><Download size={13} /> {busy ? 'Preparing…' : 'Download Excel'}</Button>
      {msg && <span className="text-xs text-accent-coral">{msg}</span>}
    </span>
  )
}
