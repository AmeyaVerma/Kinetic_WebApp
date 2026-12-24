/** Where a sailing's new dates came from (RKS audit F171). Kept as typed here in each booking's History. */
export const DATE_SOURCES = ["Line's website", 'Email from the line', 'Email from the agent', 'Vessel tracking', 'BL or arrival notice', 'Typing mistake corrected', 'Other'] as const
export const sourceProblem = (source: string, note: string): string | null =>
  !source ? 'Choose where the new dates came from.' : source === 'Other' && !note.trim() ? 'Say where the new dates came from.' : null
/** "3 days later", "1 day earlier" */
export const moveWords = (days: number): string => (days === 0 ? '' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days > 0 ? 'later' : 'earlier'}`)
