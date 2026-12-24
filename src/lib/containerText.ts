/** Container numbers as typed and as shown. No imports, so rules and tests can use it alone. */
export const cleanContainerNo = (v: string): string => v.toUpperCase().replace(/[\s-]/g, '')
/** A blank container kept with a stand-in number (see containerSlots). */
const STAND_IN = /^TBAZ9\d{6}$/
export const isStandInNo = (no: string | null | undefined): boolean => !!no && STAND_IN.test(no.trim().toUpperCase())
/** The number to show: blank (null) for no number or a stand-in. */
export const shownNo = (no: string | null | undefined): string | null => (no && no.trim() && !isStandInNo(no) ? no : null)
