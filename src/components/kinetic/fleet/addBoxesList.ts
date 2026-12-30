/** The numbers typed or pasted, each with what is wrong with it. */
export function boxesToAdd(text: string, inFleet: ReadonlySet<string>, check: (no: string) => string | null): { no: string; problem: string | null }[] {
  const seen = new Set<string>()
  // "ABCU 123456-7" is one number; a new line, comma, semicolon or tab ends it, and so does a space after the seventh digit
  const parts = text.toUpperCase().replace(/([A-Z]{4})[\s-]*(\d{6})[\s-]*(\d)(?!\d)/g, '$1$2$3 ').split(/[\s,;]+/).filter(Boolean)
  return parts.map((no) => {
    const problem = check(no) ?? (inFleet.has(no) ? 'Already in the fleet.' : seen.has(no) ? 'Listed twice.' : null)
    seen.add(no)
    return { no, problem }
  })
}
