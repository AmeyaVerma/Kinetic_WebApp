import { useState } from 'react'
import { Download } from 'lucide-react'
import { downloadPdf, downloadXlsx, sheetBrand } from '../../../lib/dsrDownload'
import { useAuthStore } from '../../../store/useAuthStore'
import { useCompanyBrand } from '../../../lib/useCompanyBrand'
import { useIsAdminView } from '../../../components/ui/AdminOnlyTag'
import { istToday, lastMonths } from './klStrategy'
import { meetingPack, monthName } from './klPacks'
import { Errors, Section, useStrategy } from './StrategyUi'

/**
 * Monthly meeting pack (19 Dec, Admin only): pick a month, download one Excel or PDF with the summary, enquiries, top 10 customers,
 * lanes, agents, service speed, fleet, detention, M&R, money and alerts. Made when you press the button; nothing is sent.
 */
export function MeetingPack() {
  const admin = useIsAdminView()
  const { data } = useStrategy(admin)
  const today = istToday()
  const months = lastMonths(today, 12).reverse()
  const [month, setMonth] = useState(months[1] ?? months[0])
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const companyName = useAuthStore((s) => s.companies.find((c) => c.id === s.activeCompanyId)?.name ?? '')
  const logo = useCompanyBrand().logoUrl
  if (!admin) return null
  const make = async (kind: 'xlsx' | 'pdf') => {
    if (!data || busy) return
    setBusy(true); setMsg('')
    const spec = meetingPack(data, month, today, sheetBrand(companyName, logo))
    const name = `Kinetic_meeting_pack_${month}`
    const err = kind === 'xlsx' ? await downloadXlsx(spec, `${name}.xlsx`) : await downloadPdf(spec, `${name}.pdf`)
    setBusy(false)
    setMsg(err || `${kind === 'xlsx' ? 'Excel' : 'PDF'} for ${monthName(month)} downloaded.`)
  }
  const btn = 'inline-flex items-center gap-1.5 rounded-btn border border-border px-3 py-1.5 text-fs-caption font-semibold text-text hover:bg-surface-head disabled:opacity-50'
  return (
    <div className="space-y-4" data-testid="kl-meeting-pack">
      {data && <Errors list={data.errors} />}
      <Section title="Monthly meeting pack" admin note="Everything for one month on one sheet: summary, enquiries, top 10 customers with share of wallet, lanes, agents, service speed, fleet, detention, M&R, money and alerts.">
        <div className="flex flex-wrap items-center gap-2 px-5 pb-5">
          <select aria-label="Month" className="rounded-input border border-border bg-surface px-2 py-1.5 text-fs-caption text-text" value={month} onChange={(e) => setMonth(e.target.value)}>
            {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          </select>
          <button type="button" className={btn} disabled={!data || busy} onClick={() => void make('xlsx')}><Download size={13} aria-hidden="true" />Excel</button>
          <button type="button" className={btn} disabled={!data || busy} onClick={() => void make('pdf')}><Download size={13} aria-hidden="true" />PDF</button>
          <span className="text-fs-caption text-text-muted" role="status">{!data ? 'Reading…' : busy ? 'Making the pack…' : msg}</span>
        </div>
      </Section>
    </div>
  )
}
