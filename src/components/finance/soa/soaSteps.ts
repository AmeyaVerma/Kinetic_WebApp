/** SOA option B: the five steps a month moves through. */
export const STEPS = ['Draft', 'Matched', 'Approved', 'Sent', 'Settled'] as const
export type Step = (typeof STEPS)[number]

/**
 * Agent month -> step. Existing statuses carry over: Draft/Reopened = Draft (Matched once every line is matched or accepted),
 * Finalised = Approved (Sent once "Mark as sent" was pressed), Completed = Settled.
 */
export function agentStep(m: { status: string; sent_at?: string | null }, unmatched: number, lineCount: number): Step {
  if (m.status === 'Completed') return 'Settled'
  if (m.status === 'Finalised') return m.sent_at ? 'Sent' : 'Approved'
  return lineCount > 0 && unmatched === 0 ? 'Matched' : 'Draft'
}

export const stepIndex = (s: Step) => STEPS.indexOf(s)
export const STEP_TONE: Record<Step, string> = {
  Draft: 'bg-surface-2 text-body', Matched: 'bg-infs text-inf', Approved: 'bg-accs text-accink', Sent: 'bg-was text-wa', Settled: 'bg-oks text-ok',
}
export const ymOf = (d: string) => d.slice(0, 7)
