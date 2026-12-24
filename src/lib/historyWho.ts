/**
 * F200: who made a change, for the screens that read the history table themselves. A test run or a data fix that used a person's login is not that person's work:
 * "By system (Chitra Lad's login)". The same rule as _audit_by_system in SQL 3411. Pure; tested in tests/health/run.mjs.
 */
export interface HistoryLine { actor_id: string | null; action: string; changed_at: string; device?: string | null; old_data?: unknown; new_data?: Record<string, unknown> | null }
const MACHINE = /^By system|-Agent\/\d|HeadlessChrome|Playwright|Puppeteer|^curl\/|^python|^node/i
/** The device has been noted on every line since this day; before it, its absence says nothing. */
const SINCE = Date.parse('2026-12-14T00:00:00+05:30')

export function bySystem(l: HistoryLine): boolean {
  if (l.device) return MACHINE.test(l.device)
  if (Date.parse(l.changed_at) < SINCE || !['INSERT', 'UPDATE', 'DELETE'].includes(l.action)) return false
  if (l.action !== 'INSERT' && l.old_data === null) return false // written by one of our own functions, which keeps no old values
  return !(l.new_data && typeof l.new_data === 'object' && 'event' in l.new_data) // our own functions name what they did
}
export function historyWho(l: HistoryLine, name: string | undefined): string {
  if (!l.actor_id) return 'By system'
  const who = name || 'A person outside this company view'
  return bySystem(l) ? `By system (${name ? `${name}'s` : 'someone\'s'} login)` : who
}
/** A sign-in made by the automated test browser. */
export const testBrowser = (userAgent: string | null | undefined): boolean => !!userAgent && MACHINE.test(userAgent)
