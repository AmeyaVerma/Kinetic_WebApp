import { useSyncExternalStore } from 'react'
/**
 * F201: something the person did (a save, a tick, a payment, an upload) did not get through because the connection dropped. The bar at the top says so until
 * they press Try again. Nothing is ever sent again from here: a payment whose answer was lost may be saved already, so the person looks first.
 * `certain`: the browser was offline, so it surely did not arrive. Otherwise only the answer may be missing.
 */
export interface LostAction { certain: boolean; /** kr/025: only a read that took too long twice: part of the page may be missing */ slow?: boolean }
let lost: LostAction | null = null
const subs = new Set<() => void>()
const tell = () => subs.forEach((f) => f())
export function actionLost(certain: boolean) { lost = { certain: certain && (lost && !lost.slow ? lost.certain : true) }; tell() }
/** kr/025: a list or page did not load in time. Never covers the word about something the person did. */
export function tookTooLong() { if (!lost) { lost = { certain: false, slow: true }; tell() } }
export function clearLost() { if (lost) { lost = null; tell() } }
export const useLostAction = (): LostAction | null => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => lost, () => null)

/** The words of the bar. Pure; tested in tests/health/run.mjs. */
export function connectionWords(offline: boolean, l: LostAction | null, back: boolean): string {
  if (l?.slow) return offline ? 'No connection. Nothing you change now will be saved.' : 'This is taking too long.'
  if (back) return l ? (l.certain ? 'Back online. Your last action was not saved: please do it again.' : 'Back online. Check whether your last action was saved before you do it again.') : 'Back online'
  if (!l) return 'No connection. Nothing you change now will be saved.'
  return `${offline ? 'No connection. ' : 'The connection dropped. '}${l.certain ? 'Your last action was not saved.' : 'Your last action may not have been saved.'}`
}
