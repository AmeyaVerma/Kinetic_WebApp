import { useMemo } from 'react'
import { useAccess } from './access'
import { useIsAdminView } from '../components/ui/AdminOnlyTag'
import type { MoneySight } from './klDomain'

/**
 * Kinetic money sight (P1), the screen side of kl_sees_profit() / kl_sees_amounts() in 1000.
 * - seesProfit: Admin only, never a tick. Sell, buy, quoted sell, rebate, profit, commission, agent share, per diem,
 *   lease rate, SOA, credit days, exchange-rate entry, sales owner.
 * - seesAmounts: Admin, or the kl.amounts.view tick. Invoice, D&D and M&R amounts, never profit.
 * The database refuses the data regardless; this only decides what a screen, export or PDF draws.
 * The returned object is memoised so it is safe in effect deps.
 */
export function useKlMoney(): MoneySight {
  const admin = useIsAdminView()
  const access = useAccess()
  const amounts = admin || access.can('kl.amounts.view')
  return useMemo(() => ({ seesProfit: admin, seesAmounts: amounts }), [admin, amounts])
}
