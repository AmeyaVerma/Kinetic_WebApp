import { useAuthStore } from '../store/useAuthStore'

/** W5: money differences in history, approvals and audit lists. Same word list as the server's is_money_key() (migration 0656). */
export const isMoneyKey = (k: string): boolean => /(sell|buy|rate|rebate|cost|profit|margin|commission|amount|price|total|fee|charge|tariff|balance|payable|receivable|revenue|gst|tax)/i.test(k)
export const MONEY_LINE = 'Changed rates · Admin only'

/** True for an Admin who is not previewing someone else (the same rule as useIsAdminView, readable outside a component). */
export function isAdminViewNow(): boolean {
  const s = useAuthStore.getState()
  return String(s.previewAs?.role ?? s.viewAsRole ?? s.profile?.role ?? '') === 'admin'
}

/** Keeps the non-money differences and, if any money field moved, adds the single line "Changed rates · Admin only". Admin view: unchanged. */
export function hideMoneyDiffs<T>(diffs: T[], keyOf: (d: T) => string, make: (line: string) => T): T[] {
  if (isAdminViewNow()) return diffs
  const kept = diffs.filter((d) => !isMoneyKey(keyOf(d)))
  return kept.length === diffs.length ? kept : [...kept, make(MONEY_LINE)]
}
