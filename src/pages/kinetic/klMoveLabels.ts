import { TRANSITIONS } from '../../lib/klDomain'

/** Plain label for an event code (first matching transition), for history tables. */
export const EVENT_LABEL: Record<string, string> = Object.fromEntries(
  [...TRANSITIONS].reverse().map((t) => [t.event, t.label]),
)
EVENT_LABEL.gate_in_depot = 'Empty returned to depot'
export const eventLabel = (e: string) => EVENT_LABEL[e] ?? e.replace(/_/g, ' ')

/** K10 tabs. */
export const MOVE_TABS: { key: string; label: string; events: string[] }[] = [
  { key: 'today', label: 'Today', events: [] },
  { key: 'out', label: 'Gate out empty', events: ['gate_out_depot', 'cancel_pickup'] },
  { key: 'in_empty', label: 'Gate in empty', events: ['gate_in_depot', 'lease_return', 'survey_sound', 'survey_damaged'] },
  { key: 'in_full', label: 'Gate in full', events: ['gate_in_port'] },
  { key: 'vessel', label: 'Discharge and load', events: ['load', 'discharge', 'ts_discharge', 'ts_load', 'gate_out_port'] },
  { key: 'exceptions', label: 'Exceptions', events: [] },
]
