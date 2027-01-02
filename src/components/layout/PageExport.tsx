import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import './pageExport.css'
import { useLocation } from 'react-router-dom'
import { FileSpreadsheet, FileText } from 'lucide-react'
import { usePageActions } from '../../lib/pageActions'
import { useAccess } from '../../lib/access'
import { useIsAdminView } from '../ui/AdminOnlyTag'
import { isFx } from '../finance/section/fxFinance'
import { useAuthStore } from '../../store/useAuthStore'
import { useCompanyBrand } from '../../lib/useCompanyBrand'
import { withAllRows } from '../../lib/exportAll'
import { cutNotes, cutPageMoney, joinTables, pageNotes, readPage } from '../../lib/pageSheet'
import { exportMoneyDrop } from '../../lib/exportLog'
import { numberColumns } from '../../lib/sheetNumbers'
import { downloadPdf, downloadXlsx, sheetBrand } from '../../lib/dsrDownload'
import { todayIso } from '../ops/format'
import { toast, toastError } from '../ui/Toast'

/** Settings, help and the maker of one paper hold no list to take along. */
const NO_LIST = /^\/(settings|my-settings|help|my-kyc|quick-booking|freight\/new|master\/[^?]+\/new|nvocc\/[^/]+\/bl)(\/|$)/

/**
 * Siddharth, 30 Dec: "some pages in md view and normal view cannot take the data export on excel or pdf ... make sure all pages have this feature".
 * Excel and PDF stand in the title row of every page, the same two buttons in the same place. They take what the page shows, with the filters and
 * search in use, and all rows of a list, not only the page of it on the screen. Who may export, and which money columns come along, is as for every other export.
 */
export function PageExport() {
  const row = usePageActions(), { pathname } = useLocation(), access = useAccess(), admin = useIsAdminView(), { logoUrl } = useCompanyBrand()
  const company = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const [busy, setBusy] = useState<'xlsx' | 'pdf' | null>(null)
  // a page without a title row gets the two buttons in a slim row of its own; a moment later, so they do not jump while a page opens
  const [late, setLate] = useState(false)
  useEffect(() => { setLate(false); if (row) return; const t = setTimeout(() => setLate(true), 500); return () => clearTimeout(t) }, [row, pathname])
  if ((!row && !late) || NO_LIST.test(pathname) || !(access.can('rep.bookings.export.use') || access.can('acc.export.use') || (isFx() && admin))) return null
  const run = async (kind: 'xlsx' | 'pdf') => {
    // the page has a fuller Excel or PDF of its own: this button gives that one
    const own = document.querySelector<HTMLButtonElement>(`button[data-own-${kind === 'xlsx' ? 'excel' : 'pdf'}]:not(:disabled)`)
    if (own) { own.click(); return }
    const main = document.getElementById('page')
    if (!main) return
    const read = withAllRows(() => readPage(main))
    const head = row?.closest('.page-header') ?? main.querySelector('.page-header')
    const notes = pageNotes(main, head)
    const title = ((head ?? main).querySelector('h1')?.textContent ?? '').trim()
    const name = !title || /^good (morning|afternoon|evening)/i.test(title) ? 'Home' : title
    setBusy(kind)
    try {
      const drop = await exportMoneyDrop(['Amount', 'Profit'])
      const tables = cutPageMoney(read, { amount: !drop.has(0), profit: !drop.has(1) })
      if (!tables.length) { toast(read.length ? 'This page holds only amounts, which you may not export.' : 'There is no list on this page to download.'); return }
      const { spans, ...j } = joinTables(tables)
      const rowNums = j.rows.map(() => [] as ReturnType<typeof numberColumns>)
      if (j.repeatHead) spans.forEach(([a, b], i) => { const k = numberColumns(j.cols.map((_, c) => tables[i].headers[c] ?? ''), j.rows.slice(a, b), j.rowKinds.slice(a, b)); for (let r = a; r < b; r++) rowNums[r] = k })
      const spec = {
        ...j, title: name.slice(0, 31), ...sheetBrand(company, logoUrl), noGroups: true, rowNums: j.repeatHead ? rowNums : undefined,
        heading: [name, `Prepared ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`],
        subtitle: cutNotes(notes, { amount: !drop.has(0), profit: !drop.has(1) }),
      }
      const file = `${name.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}-${todayIso()}`
      const why = await (kind === 'xlsx' ? downloadXlsx(spec, file) : downloadPdf(spec, file))
      if (why) toastError(why)
    } catch (e) { toastError(e instanceof Error ? e.message : 'The download did not work.') } finally { setBusy(null) }
  }
  const cls = 'inline-flex min-h-9 items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-[13px] font-medium text-text hover:bg-surface-head disabled:opacity-60 max-sm:min-h-10'
  const pair = (
    <span className="page-export order-last inline-flex items-center gap-2 print:hidden" data-testid="page-export" data-no-export>
      <button type="button" className={`${cls} page-export-xlsx`} disabled={!!busy} aria-label="Download this page as Excel" onClick={() => void run('xlsx')}><FileSpreadsheet size={15} aria-hidden="true" />{busy === 'xlsx' ? 'Preparing…' : 'Excel'}</button>
      <button type="button" className={`${cls} page-export-pdf`} disabled={!!busy} aria-label="Download this page as PDF" onClick={() => void run('pdf')}><FileText size={15} aria-hidden="true" />{busy === 'pdf' ? 'Preparing…' : 'PDF'}</button>
    </span>)
  return row ? createPortal(pair, row) : <div className="page-export-row mb-3 flex justify-end print:hidden" data-no-export>{pair}</div>
}
