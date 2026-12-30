import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

/**
 * The counter card over a list can fold to one line, so the list itself starts higher. Every count stays on the line and still opens its list.
 * Until the person has chosen, it is folded on a short computer screen (768 px high or less: a 1366 x 768 laptop, or a bigger one zoomed in) and open on
 * every other; what they press is remembered on that computer, for all these lists. Phones keep their own short card (phone-view.css). Look: styles/fold-counts.css.
 */
const KEY = 'sd-counts-folded'
export const SHORT_SCREEN = '(min-width: 768px) and (max-height: 768px)'

/** What to show: the person's own choice first, else folded only on a short screen. */
export const foldedNow = (chosen: string | null, shortScreen: boolean): boolean => (chosen === '1' ? true : chosen === '0' ? false : shortScreen)

const read = () => { try { return localStorage.getItem(KEY) } catch { return null } }

export function useFoldedCounts(): { folded: boolean; foldButton: ReactNode } {
  const [folded, setFolded] = useState(() => foldedNow(read(), window.matchMedia(SHORT_SCREEN).matches))
  const flip = () => { setFolded(!folded); try { localStorage.setItem(KEY, folded ? '0' : '1') } catch { /* private window: this visit only */ } }
  const words = folded ? 'Show the counts as cards' : 'Fold the counts to one line'
  return { folded, foldButton: <button type="button" className="bkj-fold" data-testid="fold-counts" aria-expanded={!folded} aria-label={words} title={words} onClick={flip}>{folded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}</button> }
}
