import { istDay } from '../../../lib/dates'
import { downloadCsv } from '../../../lib/csv'
import { downloadPdf, downloadXlsx, sheetBrand, type SheetSpec } from '../../../lib/dsrDownload'

/**
 * One way out for every report table: formatted Excel (company band, logo, the filters used, a totals row), PDF (same layout)
 * and plain CSV. The headers are counts only (bookings, containers, TEU), so the export money rules never have anything to cut.
 */
export interface ExportTable {
  title: string
  /** Lines under the title: the period, the filters used. */
  subtitle?: string[]
  headers: string[]
  rows: (string | number)[][]
  /** Totals line printed at the foot of Excel and PDF (left out of the CSV so the file stays one row per line). */
  total?: (string | number)[]
}

export type ExportKind = 'xlsx' | 'pdf' | 'csv'

export async function exportTable(kind: ExportKind, t: ExportTable, brand: { company: string; logoUrl: string | null }): Promise<string> {
  const file = `${t.title.replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${istDay(new Date())}`
  // Excel keeps plain digits so the counts land as real numbers (sortable, summable); the PDF shows them grouped.
  const str = (v: string | number) => (typeof v === 'number' ? (kind === 'xlsx' ? String(v) : new Intl.NumberFormat('en-IN').format(v)) : v)
  if (kind === 'csv') {
    await downloadCsv(file, t.rows.map((r) => Object.fromEntries(t.headers.map((h, i) => [h, r[i] ?? '']))))
    return ''
  }
  const rows = t.rows.map((r) => r.map(str))
  const spec: SheetSpec = {
    title: t.title.slice(0, 31),
    ...sheetBrand(brand.company, brand.logoUrl),
    heading: [t.title, `Prepared ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`],
    subtitle: t.subtitle,
    cols: t.headers.map((h) => ({ label: h, group: t.title })),
    noGroups: true,
    rows: t.total ? [...rows, t.total.map(str)] : rows,
    rowKinds: t.total ? [...rows.map(() => 'row' as const), 'total' as const] : undefined,
  }
  return kind === 'xlsx' ? downloadXlsx(spec, file) : downloadPdf(spec, file)
}
