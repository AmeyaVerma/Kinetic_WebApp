import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { Button } from '../ui/Button'
import { useAccess } from '../../lib/access'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { useCompanyKind, rksLook } from '../../lib/company'
import { exportTable } from '../reports/ops/exportReport'

interface Props {
  /** Sheet title and file name ("Agents", "Parties", "Lines"…). */
  title: string
  headers: string[]
  /** Built (or read) when pressed, so a long list is only walked once. */
  rows: () => (string | number | null | undefined)[][] | Promise<(string | number | null | undefined)[][]>
  label?: string
  /** RKS: the export key the person must hold to see this button (hidden otherwise). */
  needs?: string
  disabled?: boolean
}

/** Part E (final decisions): "Download Excel" on every master list, in the company's formatted sheet (band, logo, date). */
export function MasterExcelButton({ title, headers, rows, label = 'Download Excel', needs, disabled }: Props) {
  const access = useAccess()
  const kind = useCompanyKind()
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const { logoUrl } = useCompanyBrand()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  if (needs && rksLook(kind) && !access.can(needs)) return null
  const run = async () => {
    setBusy(true); setMsg('')
    try {
      const why = await exportTable('xlsx', { title, headers, rows: (await rows()).map((r) => r.map((v) => (v == null ? '' : v))) }, { company, logoUrl })
      if (why) setMsg(why)
    } catch (e) { setMsg(e instanceof Error ? e.message : 'The download did not work.') } finally { setBusy(false) }
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Button data-own-excel={label === 'Download Excel' ? '' : undefined} size="sm" variant="secondary" disabled={busy || disabled} className="disabled:opacity-50" onClick={() => void run()}>
        <FileSpreadsheet size={13} /> {busy ? 'Preparing…' : label}
      </Button>
      {msg && <span className="text-[11px] text-danger">{msg}</span>}
    </span>
  )
}
