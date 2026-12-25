/**
 * 177: read every page of a list. The database hands back at most 1000 rows per request whatever .limit() asks for, so a single read
 * quietly dropped rows once a list passed 1000 (bookings, containers, ticks, document files), and Home, Bookings and Reports disagreed.
 * The query must have a stable order (the caller adds .order(...)). Stops at `max` rows as a guard.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readAll<T = Record<string, unknown>>(build: (from: number, to: number) => any, max = 200000): Promise<{ data: T[]; error: { message: string } | null }> {
  const out: T[] = []
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) return { data: out, error }
    const chunk = (data as T[] | null) ?? []
    out.push(...chunk)
    if (chunk.length < 1000) break
  }
  return { data: out, error: null }
}
