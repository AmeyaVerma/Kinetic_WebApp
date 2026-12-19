/** Words for the RKS bank feed page (BankFeed.tsx), kept apart so tests/zoho/bank-feed.test.mjs can check them. */

export interface FeedStatusLike {
  set_up: boolean; enabled: boolean; connected: boolean; busy_minutes: number; daily_call_cap: number; calls_today: number
  last_ok_at: string | null; running: boolean; last_error: string | null; last_error_at: string | null
}

export const STATUS_LABEL: Record<string, string> = {
  uncategorized: 'Unmatched', categorized: 'Categorised', manually_added: 'Added by hand', matched: 'Matched', excluded: 'Excluded',
}

/** "just now", "4 min ago", "2 h ago", or the date for anything older than a day. */
export function sinceText(iso: string | null, now: number): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`
  return new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10)
}

/** The one line beside Sync now: whether the feed is running, when it last brought Zoho in, and any problem in plain words. */
export function feedLine(s: FeedStatusLike, now: number): { text: string; tone: 'ok' | 'quiet' | 'bad' } {
  if (!s.set_up) return { text: 'The bank feed is not set up for this company.', tone: 'quiet' }
  if (!s.connected) return { text: 'Zoho is not connected (Settings > Zoho).', tone: 'bad' }
  const last = s.last_ok_at ? `Last synced ${sinceText(s.last_ok_at, now)}.` : 'Not synced yet.'
  if (s.last_error && s.last_error_at && (!s.last_ok_at || Date.parse(s.last_error_at) > Date.parse(s.last_ok_at))) {
    return { text: `${last} The last try failed: ${s.last_error}`, tone: 'bad' }
  }
  if (s.calls_today >= s.daily_call_cap) return { text: `${last} Paused until midnight: today's ${s.daily_call_cap} Zoho calls for the feed are used.`, tone: 'bad' }
  if (!s.enabled) return { text: `${last} Automatic sync is off; Sync now still works.`, tone: 'quiet' }
  if (s.running) return { text: `${last} Reading Zoho now…`, tone: 'ok' }
  return { text: `${last} Live: Zoho is read every ${s.busy_minutes === 1 ? 'minute' : `${s.busy_minutes} minutes`} while this page is open.`, tone: 'ok' }
}
