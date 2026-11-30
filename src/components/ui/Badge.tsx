/**
 * A status badge that shows the word the record actually uses.
 *
 * Every module used to reuse the shipment badge, mapping its own statuses
 * onto shipment words to borrow the colour. An Active employee came out as
 * "Delivered", a suspended user as "Cancelled" and an on-hire container as
 * "In Transit". The colour was right; the word was somebody else's.
 *
 * So a module now picks a tone and supplies its own label. The tones stay
 * shared, which is what kept the colours consistent in the first place.
 */

export type BadgeTone =
  /** Live, healthy, in good standing. */
  | 'success'
  /** Finished successfully. */
  | 'done'
  /** Moving, in progress. */
  | 'info'
  /** Being worked on, needs attention soon. */
  | 'warn'
  /** Waiting on someone. */
  | 'attention'
  /** Stopped, rejected, cancelled. */
  | 'danger'
  /** Late — worse than danger. */
  | 'critical'
  /** Not started, inactive, nothing to say. */
  | 'neutral'

/** The colours live in index.css (.badge-<tone>), light and dark, so every chip in the app comes from one place. */
export function Badge({ tone, label }: { tone: BadgeTone; label: string }) {
  return (
    <span className={`badge-${tone} inline-flex items-center whitespace-nowrap rounded-badge px-2.5 py-1 text-xs font-medium`}>
      {label}
    </span>
  )
}
