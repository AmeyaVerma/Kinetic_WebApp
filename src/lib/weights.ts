/** RKS audit F64: a net weight above the gross weight is a slip. Null while either is blank. */
export const netOverGross = (net: unknown, gross: unknown): string | null => {
  const kg = (v: unknown) => { const t = String(v ?? '').replace(/[^0-9.]/g, ''); return t && Number.isFinite(Number(t)) ? Number(t) : null }
  const n = kg(net), g = kg(gross)
  return n !== null && g !== null && n > g ? `the net weight (${n} kg) cannot be more than the gross weight (${g} kg).` : null
}
