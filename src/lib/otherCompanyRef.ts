/** Whose booking a number is, from how it starts: RKSF… is RKS; KLF… is a Kinetic freight job and KLNVO… a Kinetic NVOCC booking. Null when it is this company's own, or nobody's. */
export function otherCompanyOf<C extends { id: string; name: string }>(ref: string, here: string, others: C[]): { word: string; path: string; company: C | null } | null {
  const r = ref.trim().toUpperCase()
  const hit = /^RKSF?\d/.test(r) ? { word: 'RKS', path: '/freight', name: /^rks/i } : /^KLF\d/.test(r) ? { word: 'Kinetic', path: '/freight', name: /^kinetic/i } : /^KLNVO\d/.test(r) ? { word: 'Kinetic', path: '/nvocc', name: /^kinetic/i } : null
  if (!hit || hit.name.test(here)) return null
  return { word: hit.word, path: hit.path, company: others.find((c) => hit.name.test(c.name)) ?? null }
}
