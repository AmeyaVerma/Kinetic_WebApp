import { CATALOGUE } from './accessCatalogue'

/** One changed field from rks_activity (SQL 3391). `kind` 'more' marks that older changes exist: the next page starts before its `at`. */
export interface ActivityRow { id: string | null; at: string; who_id: string | null; who: string; kind: string; ref: string | null; link: string | null; what: string; before: string | null; after: string | null }
export interface ActivityGroup { id: string; at: string; who: string; kind: string; ref: string | null; link: string | null; lines: { what: string; before: string | null; after: string | null }[] }

/** The fields saved together stand together; the same change on many containers in one save is one line. Newest first. */
export function groupActivity(rows: ActivityRow[]): ActivityGroup[] {
  const by = new Map<string, ActivityGroup>()
  for (const r of rows) {
    const key = `${r.at}|${r.who_id ?? ''}|${r.kind}|${r.ref ?? ''}`
    const g = by.get(key) ?? { id: key, at: r.at, who: r.who, kind: r.kind, ref: r.ref, link: r.link, lines: [] }
    g.lines.push({ what: r.what, before: r.before, after: r.after })
    by.set(key, g)
  }
  const out = [...by.values()]
  for (const g of out) {
    const same = new Map<string, { n: number; first: string; what: string; before: string | null; after: string | null }>()
    for (const l of g.lines) {
      const m = /^([A-Z]{4}\d{7}): (.*)$/.exec(l.what), k = JSON.stringify([m ? m[2] : l.what, l.before, l.after])
      const x = same.get(k)
      if (x) x.n++; else same.set(k, { n: 1, first: l.what, what: m ? m[2] : l.what, before: l.before, after: l.after })
    }
    g.lines = [...same.values()].map((x) => ({ what: x.n > 1 ? `${x.n}${g.kind === 'Container' ? ' containers' : ' ×'}: ${x.what}` : x.first, before: x.before, after: x.after }))
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

const RIGHTS = new Map(CATALOGUE.map((k) => [k.key, `${k.page}: ${k.label}`]))
/** A saved value the way a person reads it: dates as 24/12/2026, yes and no, a right by its name on the Permissions page. */
export function readable(v: string | null | undefined): string {
  const t = String(v ?? '')
  const d = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(t)
  if (d) return `${d[3]}/${d[2]}/${d[1]}`
  if (t === 'true') return 'Yes'
  if (t === 'false') return 'No'
  return RIGHTS.get(t) ?? t
}
