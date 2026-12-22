/** How long a sign-in lasts (Siddharth, 22 Dec: "staff should be signed out after 15 days, admins after 30 days thats it"). The server decides
    (SQL 2680); these are the app's own rules on its answer, without a browser, so tests/signin can run them. */
export interface SignInLimit {
  /** 30 for an Admin, 15 for staff, null when the rule is not about this person (customers, agents) or the server has not said. */
  days: number | null
  /** When this sign-in ends (ms on this computer's clock), null when days is null. */
  endsAt: number | null
  /** The server has already ended this sign-in (Log out everywhere, a new password). */
  gone: boolean
}
export const NO_LIMIT: SignInLimit = { days: null, endsAt: null, gone: false }

/** Reads the server's answer strictly: anything unexpected is "no limit known", and the 8-hour idle rule then stands. It counts seconds left, not a
    date, so a computer with a wrong clock still signs out on time. */
export function readLimit(data: unknown, now: number): SignInLimit {
  const d = (data ?? {}) as { days?: unknown; left?: unknown; gone?: unknown }
  if (d.gone === true) return { days: null, endsAt: null, gone: true }
  if (typeof d.days === 'number' && typeof d.left === 'number' && Number.isFinite(d.left)) return { days: d.days, endsAt: now + d.left * 1000, gone: false }
  return NO_LIMIT
}

/** Ask again this often, so a changed role or a sign-in ended elsewhere is noticed. A failed check is retried after a minute, five times, then this often. */
export const RECHECK_MS = 10 * 60_000
export const RETRY_MS = 60_000
export function shouldAsk(l: SignInLimit, answered: boolean, failures: number, sinceAsk: number): boolean {
  if (failures > 0) return sinceAsk >= (failures <= 5 ? RETRY_MS : RECHECK_MS)
  return answered && l.days !== null && sinceAsk >= RECHECK_MS
}

/** 30 or 15 while that many minutes or fewer are left. */
export const warnFor = (leftMs: number): 30 | 15 | null => (leftMs <= 0 ? null : leftMs <= 15 * 60_000 ? 15 : leftMs <= 30 * 60_000 ? 30 : null)
