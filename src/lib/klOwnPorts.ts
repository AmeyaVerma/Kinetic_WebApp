/**
 * "Ports where we are the agent" (Kinetic, owner's rule of 26 Dec: "we will be the agent at nhava sheva and mundra always"; SQL 3545).
 * At these ports no outside agent is asked for, chosen or shown as missing. The list lives in the database; reading a port's name works here exactly
 * as in _kl_own_port_is, so the screen and the database never disagree. Pure, so the tests can load it.
 */
export interface OwnPort {
  id: string; port_id: string | null; name: string; code: string | null; spellings: string[]; /** null = always */ from: string | null; to: string | null; live: boolean
  added_by: string | null; added_at: string; ended_by: string | null; ended_at: string | null; reason: string | null
}
export const portKey = (v: string | null | undefined) => (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^port of /, '')
export const portIs = (v: string | null | undefined, p: Pick<OwnPort, 'spellings' | 'code'>) => {
  const k = `${portKey(v)} `, code = p.code?.toLowerCase()
  return p.spellings.some((s) => !!s && k.startsWith(`${s} `)) || (!!code && (` ${k}`.includes(` ${code} `) || ` ${k}`.includes(` ${code}1 `)))
}
/** The entry of the list that makes us the agent at this port on that day (yyyy-mm-dd), or undefined. */
export const ownPortAt = (list: OwnPort[], port: string | null | undefined, day: string) => list.find((p) => (!p.from || p.from <= day) && (!p.to || p.to >= day) && portIs(port, p))
/** Is any day from `from` to `to` (empty: no end) one on which we are the agent there ourselves? */
export const ownPortIn = (list: OwnPort[], port: string, from: string, to: string) => list.find((p) => (!p.to || !p.from || p.to >= p.from) && (!p.to || p.to >= from) && (!p.from || !to || p.from <= to) && portIs(port, p))
/** What stands in place of the agent's name. */
export const WE_ARE_AGENT = 'Kinetic (we are the agent here)'
