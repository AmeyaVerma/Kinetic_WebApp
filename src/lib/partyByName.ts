/** One name written two ways is one company: capitals, dots, commas, brackets and spaces do not count ("LITCO SDN BHD" and "Litco Sdn. Bhd."), and Private Limited is Pvt Ltd. */
export const sameName = (a?: string | null, b?: string | null): boolean => { const n = (s?: string | null) => (s ?? '').toLowerCase().replace(/\bprivate\b/g, 'pvt').replace(/\blimited\b/g, 'ltd').replace(/[^\p{L}\p{N}]/gu, ''); return !!n(a) && n(a) === n(b) }

type Named = { id: string; legal_name: string | null; display_name: string | null }
/** Every party with this name. */
export const partiesNamed = <P extends Named>(rows: P[], name: string): P[] => rows.filter((p) => sameName(p.legal_name, name) || sameName(p.display_name, name))

/** The one party with this name; null when none has it, or more than one. */
export function onlyParty<P extends Named>(rows: P[], name: string): P | null {
  const hit = partiesNamed(rows, name)
  return hit.length === 1 ? hit[0] : null
}
