/**
 * "Release DO" on Booking at a glance (the MD view, 25 Dec 2026). Pure rules, no database, so the window and the test agree. The database decides again
 * on every release (ff_do_payment_guard): this only says when the button shows and what the window asks for.
 */
/** An Admin's reason counts from this many letters, the same number the database asks for. */
export const REASON_MIN = 10

/** The button: an import whose DO came in, or whose booking has arrived, and which is neither released nor closed. */
export const canReleaseDo = (s: { type: string; stage: string; doIn: string | null; doOut: string | null }): boolean =>
  s.type === 'Import' && !s.doOut && s.stage !== 'closed' && (!!s.doIn || s.stage === 'arrived')

export interface ReleaseForm { block: string; date: string; reason: string; today: string; doIn: string | null; needNote: boolean }
/** Why a release now needs a reason: what the database says about the payment, and that the line's DO was never marked received. '' when nothing stands in the way. */
export const releaseBlock = (money: string, doIn: string | null): string => [doIn ? '' : 'The DO is not received from the line yet.', money].filter(Boolean).join(' ')
/** What still has to be filled, in words, or '' when it can be released. */
export function releaseNeeds(f: ReleaseForm): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) return 'Enter the date of release.'
  if (f.date > f.today) return 'The date of release cannot be after today.'
  if (f.doIn && f.date < f.doIn.slice(0, 10)) return 'The date of release cannot be before the DO was received.'
  const n = f.reason.trim().length
  if (f.block && n < REASON_MIN) return n ? `Reason: ${REASON_MIN - n} more ${REASON_MIN - n === 1 ? 'letter' : 'letters'} needed.` : `Give a reason of ${REASON_MIN} letters or more.`
  if (!f.block && f.needNote && !n) return 'Write why the date is earlier.'
  return ''
}
/** The database asks for a note when the date is earlier than the step before it. */
export const asksForNote = (refusal: string): boolean => /write the reason in the note/i.test(refusal)
