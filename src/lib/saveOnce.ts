/**
 * A save repeated after a dropped line never makes a second record. A form gets a key when it opens and sends it with every save; the database gives the first
 * record back when the same key comes again (SQL 4039), so the save can also be sent again here by itself, once. Kinetic's NVOCC booking uses its own id as the key.
 */
type Err = { message?: string; code?: string } | null | undefined
type Reply<T> = { data: T | null; error: Err }

export const newFormKey = (): string => crypto.randomUUID()

/** The answer did not come: the line dropped or it took too long, so nobody knows here whether it was saved. A refusal by the database always carries a code. */
export const answerLost = (e: Err): boolean => !!e && !e.code && /failed to fetch|fetch failed|networkerror|network request failed|load failed|connection was lost|aborted|taking too long/i.test(e.message ?? '')
/** The website is live before the database file: the function is not there yet. */
export const notThereYet = (e: Err): boolean => !!e && (e.code === 'PGRST202' || /could not find the function/i.test(e.message ?? ''))

export const notConfirmed = (button: string): string => `We could not confirm the save. When the connection is back, press ${button} again: it will not be made twice.`
export const LOOK_FIRST = 'We could not confirm the save. Look in the list whether it is there before you try again.'
export const alreadySaved = (what: string): string => `${what} was already saved by your first press. What you changed after that is not in it: correct it there.`

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Sends it once more by itself when the answer was lost. Only for a call that gives the same record back the second time. */
export async function sendTwice<T>(send: () => PromiseLike<Reply<T>>, pause = 2000): Promise<Reply<T>> {
  const first = await send()
  if (!answerLost(first.error)) return first
  await wait(pause)
  return send()
}

/** `once` with the key; `plain`, the save as it was, until the database knows the new one. `safe` says whether a second press can make a second record. */
export async function saveOnce<T>(once: () => PromiseLike<Reply<T>>, plain: () => PromiseLike<Reply<T>>, pause?: number): Promise<Reply<T> & { lost: boolean; safe: boolean }> {
  let r = await sendTwice(once, pause), safe = true
  if (notThereYet(r.error)) { r = await plain(); safe = false }
  return { ...r, lost: answerLost(r.error), safe }
}
