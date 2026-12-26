/** Container number: 4 letters and 7 digits, any spacing or case when typed. */
export const CONTAINER_RE = /^[A-Z]{4}\d{7}$/
export const cleanContainer = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')
export const validContainer = (s: string) => CONTAINER_RE.test(cleanContainer(s))
