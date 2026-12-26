/**
 * What to call the final place of an import that goes on after its port of discharge. ICD TUMB is an ICD; Hazira is another port, and is not called an ICD
 * (Siddharth, 25 Dec). The rules are the same for both: free days start on arrival there, and there is no job order.
 */
export const isIcd = (name: string | null | undefined): boolean => /\bicd\b|\binland\b|\bdry\s*port\b|\bconcor\b/i.test(name ?? '')
/** One word for a list of final places: "ICD" when every one is an ICD, "final place" as soon as another port is among them. */
export const placeWord = (names: (string | null | undefined)[]): string => (names.some((n) => (n ?? '').trim() && !isIcd(n)) ? 'final place' : 'ICD')
