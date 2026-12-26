import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * F198: a screen left open keeps working after a new version goes live. A page opened from an older version asks for that version's own files, which a new
 * release used to take away. So a release brings along the files of the versions of the last 24 hours. Run by vite.config.ts at the end of a live build:
 *  - every build writes /build-files.json: its own files, and the older ones it carries with the time each may go;
 *  - it reads that list from the site that is live now and copies the files it does not have itself.
 * It only ever adds files, and it never stops or delays a release for long: any problem, or 25 seconds, and the release goes on without the rest.
 */
export const KEEP_MS = 24 * 3600_000
export const MAX_FILES = 1500
export const MAX_BYTES = 60 * 1024 * 1024
export interface FileList { at: number; files: string[]; kept: Record<string, number> }

/** Only our own hashed code and style files, never a path that could leave the folder. */
export const safeName = (f: unknown): f is string => typeof f === 'string' && /^assets\/[\w.-]+\.(js|css|woff2?|png|svg|webp|jpg|wasm|mjs)$/.test(f) && !f.includes('..')

/** Which old files to bring and until when. The live version's own files stay a day from now; what it carried keeps the time it had. Newest first. */
export function plan(live: FileList, own: Set<string>, now: number): [string, number][] {
  const out = new Map<string, number>()
  for (const [f, until] of Object.entries(live.kept ?? {})) if (safeName(f) && !own.has(f) && until > now) out.set(f, Math.min(until, now + KEEP_MS))
  for (const f of live.files ?? []) if (safeName(f) && !own.has(f)) out.set(f, now + KEEP_MS)
  return [...out].sort((a, b) => b[1] - a[1]).slice(0, MAX_FILES)
}

const list = (dist: string): string[] => existsSync(join(dist, 'assets')) ? readdirSync(join(dist, 'assets')).map((f) => `assets/${f}`).filter(safeName) : []

export async function keepOldAssets(dist: string, site: string | null, limitMs = 25_000): Promise<{ kept: number; note: string }> {
  const now = Date.now(), files = list(dist), own = new Set(files), kept: Record<string, number> = {}
  let note = site ? 'ok' : 'not a live build'
  if (site) {
    const stop = AbortSignal.timeout(limitMs)
    try {
      const res = await fetch(`${site}/build-files.json?t=${now}`, { signal: stop })
      // the first release with this finds no list: the site answers with its start page
      if (!res.ok || !/json/.test(res.headers.get('content-type') ?? '')) throw new Error('the live site has no file list yet')
      const todo = plan((await res.json()) as FileList, own, now)
      let bytes = 0
      const one = async () => {
        for (let next = todo.shift(); next && bytes < MAX_BYTES; next = todo.shift()) {
          const [f, until] = next
          try {
            const r = await fetch(`${site}/${f}`, { signal: stop })
            if (!r.ok || /text\/html/.test(r.headers.get('content-type') ?? '')) continue
            const body = Buffer.from(await r.arrayBuffer())
            bytes += body.length
            mkdirSync(dirname(join(dist, f)), { recursive: true })
            writeFileSync(join(dist, f), body, { flag: 'wx' }) // never over a file of this build
            kept[f] = until
          } catch (e) { if (stop.aborted) throw e }
        }
      }
      await Promise.all(Array.from({ length: 12 }, one))
    } catch (e) { note = (e as Error).message }
  }
  writeFileSync(join(dist, 'build-files.json'), JSON.stringify({ at: now, files, kept } satisfies FileList))
  return { kept: Object.keys(kept).length, note }
}
