import { Download } from 'lucide-react'
import { Button } from './Button'
import { downloadCsv } from '../../lib/csv'
import { useAccess } from '../../lib/access'
import { useCompanyKind, rksLook } from '../../lib/company'

interface Props {
  filename: string
  rows: Record<string, unknown>[]
  label?: string
  /** RKS: the export key the person must hold to see this button (hidden otherwise). */
  needs?: string
}

/** Small secondary button that exports the given rows as a CSV file — sits beside a table/dashboard. */
export function CsvButton({ filename, rows, label = `Download ${filename.replace(/[-_]/g, ' ')} (CSV)`, needs }: Props) {
  const access = useAccess()
  const kind = useCompanyKind()
  if (needs && rksLook(kind) && !access.can(needs)) return null
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={rows.length === 0}
      className="disabled:opacity-50"
      onClick={() => downloadCsv(filename, rows)}
    >
      <Download size={13} /> {label}
    </Button>
  )
}
