import { useNavigate } from 'react-router-dom'

/**
 * Final decisions (Reports): a tile opens the bookings list filtered to exactly what it counts. The booking ids go in the
 * session (a long list does not fit an address) and the list reads them as /freight?kpi=report, like the Home numbers do.
 */
export const REPORT_IDS_KEY = 'rks-report-ids'

export function useOpenBookings() {
  const nav = useNavigate()
  return (rows: { id: string }[], label: string) => {
    try { sessionStorage.setItem(REPORT_IDS_KEY, JSON.stringify({ label, ids: rows.map((r) => r.id) })) } catch { /* private mode: the list opens unfiltered */ }
    nav('/freight?kpi=report')
  }
}

export function readReportIds(): { label: string; ids: string[] } | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(REPORT_IDS_KEY) ?? 'null') as { label?: unknown; ids?: unknown } | null
    return v && Array.isArray(v.ids) ? { label: String(v.label ?? 'From Reports'), ids: v.ids.map(String) } : null
  } catch { return null }
}
