import { fmtDate } from './dates'

export interface BoxDate { id: string; no: string | null; old: string | null }

/**
 * "Apply to all" on container dates fills the blank boxes (RKS audit F128). Dates already in are replaced only after a yes that names them;
 * before, they were overwritten without a word. `ask` is window.confirm on screen.
 */
export function applyAll(boxes: BoxDate[], d: string, label: string, ask: (text: string) => boolean): { id: string; d: string; old: string | null }[] {
  const blank = boxes.filter((b) => !b.old), other = boxes.filter((b) => b.old && b.old !== d)
  const one = other.length === 1, them = one ? 'it' : 'them'
  const names = other.slice(0, 8).map((b) => `${b.no ?? 'a container'} (${fmtDate(b.old)})`).join(', ') + (other.length > 8 ? ` and ${other.length - 8} more` : '')
  const replace = other.length > 0 && ask(`${other.length} container${one ? '' : 's'} already ha${one ? 's' : 've'} another ${label} date: ${names}.\n\nReplace ${them} with ${fmtDate(d)}? Cancel keeps ${them}${blank.length ? ' and fills only the blank ones' : ''}.`)
  return [...blank, ...(replace ? other : [])].map(({ id, old }) => ({ id, d, old }))
}
