/** The TDR (terminal departure report) of one vessel call, for one POD agent: what stands on it. Pure, so the tests can load it. The paper is lib/pdf/kinetic/klTdrPdf.tsx. */
export interface TdrBl { /** the House BL number on the booking, when the BL was made outside the ERP */ hbl_no?: string | null; booking_id: string; ref: string; bl_id: string | null; bl_no: string | null; bl_status: string | null; boxes: number; box_text: string | null; /** an approved change is not re-issued yet */ amending?: boolean; /** issued, and our invoice for the booking is not made or not paid */ held?: boolean }
export interface TdrCall {
  key: unknown; vessel: string | null; voyage: string | null; pol: string | null; pod: string | null; etd: string | null; sailed_on?: string | null
  agent_id: string | null; agent: string | null; email: string | null; bls: TdrBl[]
  sent: { id: string; version: number; sent_at: string; by: string | null; mail: 'queued' | 'not sent' } | null; /** something on it is not as it was sent */ changed: boolean; /** BLs held back when it was sent, whose copy may go now */ paid_since?: string | null
}
export const callId = (c: Pick<TdrCall, 'key'>) => (typeof c.key === 'string' ? c.key : JSON.stringify(c.key))
export const sailed = (c: Pick<TdrCall, 'etd' | 'sailed_on'>) => (c.sailed_on ?? c.etd ?? '').slice(0, 10)
export const isIssued = (b: TdrBl) => !!b.bl_id && (b.bl_status === 'Issued' || b.bl_status === 'Released')
/** Its copy goes to the agent. */
export const copyGoes = (b: TdrBl) => isIssued(b) && !b.amending && !b.held
/** On the paper and in the mail a BL has its number once it is issued. */
const blNo = (b: TdrBl) => (isIssued(b) && b.bl_no ? b.bl_no : !b.bl_id && b.hbl_no ? b.hbl_no : 'BL not issued yet')
export const blCount = (c: Pick<TdrCall, 'bls'>) => c.bls.filter((b) => b.bl_id || b.hbl_no).length
export const callState = (c: Pick<TdrCall, 'sent' | 'changed'>): 'send' | 'changed' | 'sent' => (!c.sent ? 'send' : c.changed ? 'changed' : 'sent')

/** "2X20GP, 1X40HC" as counts per type. null when it is written another way: then the words are printed as they are. */
export function countTypes(text: string | null): Map<string, number> | null {
  const out = new Map<string, number>()
  for (const part of (text ?? '').split(/[,+;]/).map((x) => x.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*[xX×]\s*(.+)$/.exec(part)
    if (!m) return null
    const type = m[2].trim().toUpperCase()
    out.set(type, (out.get(type) ?? 0) + Number(m[1]))
  }
  return out
}
/** One column per container type (at most five, or the words in one column), then the total. */
export function tdrTable(bls: TdrBl[]): { types: string[]; rows: { bl: string; ref: string; cells: string[]; total: number }[]; totals: string[]; boxes: number } {
  const counts = bls.map((b) => countTypes(b.box_text)), types = [...new Set(counts.flatMap((c) => [...(c?.keys() ?? [])]))].sort()
  const split = types.length > 0 && types.length <= 5 && counts.every((c, i) => !!c && [...c.values()].reduce((a, n) => a + n, 0) === bls[i].boxes)
  const heads = split ? types : ['Containers']
  return {
    types: heads,
    rows: bls.map((b, i) => ({ bl: blNo(b), ref: b.ref, cells: split ? types.map((t) => String(counts[i]!.get(t) ?? '')) : [b.box_text ?? ''], total: b.boxes })),
    totals: split ? types.map((t) => String(counts.reduce((a, c) => a + (c!.get(t) ?? 0), 0))) : [''],
    boxes: bls.reduce((a, b) => a + b.boxes, 0),
  }
}
export const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** The same words for the staff member's own mail program, when the ERP cannot mail. */
export function tdrMailLink(c: TdrCall, to: string, portal: string, day: (d: string) => string): string {
  const t = tdrTable(c.bls)
  const body = [`Dear ${c.agent ?? 'Sir or Madam'},`, '', `Vessel: ${[c.vessel, c.voyage].filter(Boolean).join(' ')}`, `Port of loading: ${c.pol ?? ''}`, `Port of discharge: ${c.pod ?? ''}`, `Sailed: ${day(sailed(c))}`, '',
    ...c.bls.map((b) => `${blNo(b)}, booking ${b.ref}: ${b.box_text || many(b.boxes, 'container')}`), '', `Total: ${many(blCount(c), 'BL')}, ${many(t.boxes, 'container')}`, '', `${c.bls.some(copyGoes) ? 'The TDR and the BL copies are' : 'The TDR is'} on the portal: https://${portal}`,
    ...(c.bls.some((b) => b.held) ? [`The BL copy of ${c.bls.filter((b) => b.held).map((b) => b.bl_no).join(', ')} follows.`] : [])]
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?subject=${encodeURIComponent(`TDR ${[c.vessel, c.voyage].filter(Boolean).join(' ')}, ${c.pol ?? ''} to ${c.pod ?? ''}`)}&body=${encodeURIComponent(body.join('\r\n'))}`
}
