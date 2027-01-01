import { readKlBoxes } from './klBoxesRead'

let flight: ReturnType<typeof readKlBoxes> | null = null
/** Home asks for the containers of the open NVOCC bookings for more than one card at the same moment: one request answers them all. Never kept after it answers. */
export const readKlBoxesTogether = (): ReturnType<typeof readKlBoxes> => (flight ??= readKlBoxes().finally(() => { flight = null }))
