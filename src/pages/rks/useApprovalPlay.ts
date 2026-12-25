import { useCallback, useEffect, useRef, useState } from 'react'
import { APPROVAL_MS, LEAVE_MS, pressedSteps, rksMotion, type ApprovalPlay } from '../../lib/doneMotion'
import { useSlide } from '../../components/ui/doneMotion'
import type { ApprovalRequest } from '../../lib/invoiceApprovals'

export interface RowPlay { kind: ApprovalPlay; steps: number[]; leaving: boolean }
type Playing = { list: string; at: number; r: ApprovalRequest; play: RowPlay }

/**
 * The row of the invoice this person has just approved (RKS, 25 Dec): it stays in the list for about a second while its circle turns green (or the three join
 * into one tick), then slides out and the next ones move up. The decision is saved before it starts, and the next invoice opens at once.
 */
export function useApprovalPlay() {
  const slide = useSlide<HTMLUListElement>()
  const [now, setNow] = useState<Playing | null>(null)
  const timer = useRef(0), here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false; window.clearTimeout(timer.current) } }, [])
  const { arm } = slide
  /** `before` as it was pressed, `after` the list as it is now. Call it together with showing `after`. `then` runs when
      the row has gone, not before, however long the list took to read; false: nothing plays here. */
  const start = useCallback((list: string, at: number, before: ApprovalRequest, after: ApprovalRequest[], kind: ApprovalPlay, then?: () => void): boolean => {
    if (!here.current) return true // the page was left meanwhile: nothing pops up on the next one
    if (!rksMotion() || at < 0) return false
    const r = after.find((x) => x.id === before.id), steps = kind === 'pre' ? [3] : r ? pressedSteps(before, r) : []
    if (!r || (kind !== 'final' && !steps.length)) return false
    window.clearTimeout(timer.current)
    arm() // an earlier row still on its way gives its place now
    setNow({ list, at, r, play: { kind, steps, leaving: false } })
    timer.current = window.setTimeout(() => {
      setNow((n) => n && { ...n, play: { ...n.play, leaving: true } })
      timer.current = window.setTimeout(() => { arm(); setNow(null); then?.() }, LEAVE_MS)
    }, APPROVAL_MS[kind])
    return true
  }, [arm])
  /** The rows of a list, with the one that is on its way out still in its place. */
  const rowsOf = (list: string, rows: ApprovalRequest[]): { r: ApprovalRequest; play?: RowPlay }[] => {
    if (!now || now.list !== list) return rows.map((r) => ({ r }))
    const stays = rows.some((r) => r.id === now.r.id), play = stays ? { ...now.play, leaving: false } : now.play
    if (stays) return rows.map((r) => (r.id === now.r.id ? { r, play } : { r }))
    const out: { r: ApprovalRequest; play?: RowPlay }[] = rows.map((r) => ({ r }))
    out.splice(Math.min(now.at, out.length), 0, { r: now.r, play })
    return out
  }
  return { start, rowsOf, box: slide.box }
}
