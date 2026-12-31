import { create } from 'zustand'
import { featureOn } from './features'
import { motionOn } from './motionKit'
import { ripple } from './touches'

/**
 * The short scenes of an RKS booking (Siddharth, 25 Dec: "okay add all"): the DO going out through the gate, empties landing on the stack. They are started
 * only by the code that has just saved this person's own entry, never by a page that loads. SceneHost (components/rks-booking) draws them.
 * Kinetic has them with its new booking tops (SQL 3680, 3682). Nothing starts at Fedrex or with Reduce motion on; the message on the page says the same in words.
 */
export type Scene = { kind: 'do' } | { kind: 'empties'; added: number; back: number; total: number }
interface SceneState { scene: Scene | null; at: number; /** the booking closed by this person in this visit: its ship may raise the flag */ closed: string | null }
export const useScenes = create<SceneState>(() => ({ scene: null, at: 0, closed: null }))

const on = () => motionOn() && (featureOn('booking_top') || featureOn('nv_booking_top'))
const play = (scene: Scene) => { if (on()) useScenes.setState((s) => ({ scene, at: s.at + 1 })) }

export const playDoReleased = () => play({ kind: 'do' })
export const markClosedHere = (ffId: string | null | undefined) => {
  useScenes.setState({ closed: ffId ?? null })
  if (ffId) ripple(document.querySelector('section.rks-hero')) // kr/133: a ripple crosses the top of the page as the booking is put away
}

export const EMPTY_FIELD = 'empty_dropoff_on'
export interface DateChange { id: string; d: string | null; old: string | null }
/** What a save of empty-return dates did: how many containers came back with it, and how many are back in all. A date still to come is a plan, not a return. */
export function emptiesAfter(rows: { id: string; back: string | null }[], changes: DateChange[], today: string): { added: number; back: number; total: number } {
  const next = new Map(changes.map((c) => [c.id, c.d]))
  const isBack = (d: string | null | undefined) => !!d && d.slice(0, 10) <= today
  let added = 0, back = 0
  for (const r of rows) {
    const now = isBack(next.has(r.id) ? next.get(r.id) : r.back)
    if (now) back += 1
    if (now && !isBack(r.back)) added += 1
  }
  return { added, back, total: rows.length }
}
export function playEmpties(rows: { id: string; back: string | null }[], changes: DateChange[], today: string) {
  const r = emptiesAfter(rows, changes, today)
  if (r.added > 0) play({ kind: 'empties', ...r })
}
