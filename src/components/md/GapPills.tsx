import type { RatesGap } from '../../lib/mdHome'
import { Pill } from '../ops/UrgentList'

/** What a booking still needs: Buy and Sell in red, Terms (Collect or Prepaid) in amber. A reminder for the MD view only. */
export function GapPills({ gap }: { gap: RatesGap }) {
  return <>{(gap.buy || gap.sell) && <Pill tone="danger">{gap.buy && gap.sell ? 'Buy, sell' : gap.buy ? 'Buy' : 'Sell'}</Pill>}{gap.terms && <Pill tone="warn">Terms</Pill>}</>
}
