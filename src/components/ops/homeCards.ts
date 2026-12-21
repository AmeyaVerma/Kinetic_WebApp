import { useAccess } from '../../lib/access'
import { useOpsRole } from './role'

/**
 * Who sees which RKS Home card (Ameya, 21 Dec; SQL 2430). One tick per card, `home.card.<id>.view`. A real Admin sees every card.
 * A staff login holding any of these ticks gets the Admin Home with only its ticked cards; every other staff login keeps the staff Home.
 * The ticks are the usual access ticks, so an Admin can change a person's cards in the access screen without new code.
 */
export const HOME_CARDS = ['todo', 'week', 'freight', 'odex', 'joborders', 'containers', 'pendency', 'money', 'zoho', 'fx', 'missing'] as const
export type HomeCard = (typeof HOME_CARDS)[number]
export const homeCardKey = (c: HomeCard) => `home.card.${c}.view`

export interface HomeCards { admin: boolean; loaded: boolean; has: (c: HomeCard) => boolean; any: boolean }

export function useHomeCards(): HomeCards {
  const { admin } = useOpsRole()
  const access = useAccess()
  const has = (c: HomeCard) => admin || access.can(homeCardKey(c))
  return { admin, loaded: admin || access.loaded, has, any: admin || HOME_CARDS.some((c) => access.can(homeCardKey(c))) }
}
