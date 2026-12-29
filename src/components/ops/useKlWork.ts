import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { useAccess } from '../../lib/access'
import { klBookings, type KlBooking } from '../../lib/klBoxes'
import { readKlBoxes } from '../../lib/klBoxesRead'
import type { MyLanes } from '../../lib/deliveryOrders'
import type { KlFacts, NvBoxes, NvJob, NvProforma, NvRepair, NvUnbilled } from '../../lib/klWork'
import { docsMissingFor } from '../../lib/docsMissing'
import { loadUnbilled } from '../../lib/unbilled'
import { useAuthStore } from '../../store/useAuthStore'
import { loadKlCutoffAlerts } from '../../pages/kinetic/klCutoffs'
import { loadDndBoard } from '../../pages/kinetic/klDnd'
import { loadSurrenderBoard } from '../../pages/kinetic/klRelease'

/** What klWork needs of one booking's containers, from MNR's own rows, so this Home and MNR never differ. */
export function boxesFor(b: KlBooking): NvBoxes {
  const out = b.boxes.filter((x) => !x.back && x.left !== null), left = out.length ? Math.min(...out.map((x) => x.left!)) : null
  return { ref: b.ref, customer: b.head.customer, n: b.boxes.length, left, due: left === null ? 0 : out.filter((x) => (left < 0 ? x.left! < 0 : x.left === left)).length,
    notChecked: b.boxes.filter((x) => !x.back && x.start && !x.free_checked).length, missing: b.missing }
}
export type KlWorkRead = Omit<KlFacts, 'me' | 'billed'>
type Answer = { today: string; people: KlFacts['people']; rows: NvJob[]; repairs: NvRepair[]; to_tax?: KlFacts['toTax'] }

/**
 * The NVOCC half of My work today (SQL 3700). undefined while it loads. `failed`: one of the lists did not answer, so an empty list may not be called done.
 * Each job reads only what its own lines need, and no amount is kept.
 */
export function useKlWork(on: boolean, lanes: MyLanes & { loaded: boolean }): { data: KlWorkRead | undefined; failed: boolean; err: string; reload: () => void } {
  const company = useAuthStore((s) => s.activeCompanyId)
  const access = useAccess()
  const mayDnd = access.can('kl.dnd.view')
  const [got, setGot] = useState<{ data: KlWorkRead; failed: boolean; err: string } | undefined>(undefined)
  const { documents: docs, accounts: money, containers: box, loaded } = lanes
  const turn = useRef(0)
  const reload = useCallback(() => {
    if (!on || !loaded) return
    const me = ++turn.current
    void (async () => {
      const none = <T,>(rows: T) => Promise.resolve({ rows, bad: false })
      const safe = <T,>(p: Promise<{ rows: T; bad: boolean }>, empty: T) => p.catch(() => ({ rows: empty, bad: true }))
      const [main, boxes, cuts, sur, unb, det, pfs] = await Promise.all([
        Promise.resolve(supabase.rpc('kl_my_work')).then(({ data, error }) => ({ data: data as Answer | null, err: error?.message ?? '' }), (e) => ({ data: null, err: String(e) })),
        docs || box ? safe(readKlBoxes().then((r) => ({ rows: klBookings(r.rows ?? []).filter((b) => !b.allBack).map(boxesFor), bad: !r.rows })), []) : none([] as NvBoxes[]),
        docs || box ? safe(loadKlCutoffAlerts(company).then((r) => ({ rows: r.alerts.map((a) => ({ ref: a.ref, party: a.party, kind: a.kind, due: a.due, missing: a.missing })), bad: !!r.error })), []) : none([]),
        docs ? safe(loadSurrenderBoard().then((r) => ({ rows: r.rows.map((s) => ({ ref: s.bookingRef, bl: s.blNumber, state: s.state, eta: s.eta })), bad: !!r.error })), []) : none([]),
        money ? safe(loadUnbilled().then((r) => ({ rows: (r ?? []) as NvUnbilled[], bad: r === null })), []) : none([] as NvUnbilled[]),
        money && mayDnd ? safe(loadDndBoard(false).then((r) => {
          const by = new Map<string, { ref: string; customer: string | null; n: number; raised: boolean }>()
          // a container still running is billed when it is back; the days before are on the detention page
          // days charged on the detention page but on no invoice yet still stand on that page, so the line stays until the invoice is made
          for (const x of r.rows) if (x.clockEnd && x.over > 0) {
            const raised = x.unbilledDays <= 0, key = `${x.bookingRef}:${raised}`, o = by.get(key) ?? { ref: x.bookingRef, customer: x.customer, n: 0, raised }
            o.n++; by.set(key, o)
          }
          return { rows: [...by.values()], bad: !!r.error }
        }), []) : none([]),
        // SQL 4037; without it the lines read as before
        money ? Promise.resolve(supabase.rpc('unbilled_proformas')).then(({ data, error }) => (error ? undefined : (data as NvProforma[] | null) ?? []), () => undefined) : undefined,
      ])
      const a = main.data
      // a paid proforma whose papers are not in cannot be made a Tax Invoice yet: the line says so
      const wait = a?.to_tax?.length ? await docsMissingFor(a.to_tax.map((x) => x.id)).catch(() => null) : null
      if (me !== turn.current) return
      setGot({ data: { today: a?.today ?? '', people: a?.people ?? {}, jobs: a?.rows ?? [], repairs: a?.repairs ?? [], toTax: (a?.to_tax ?? []).map((x) => ({ ...x, missing: wait?.get(x.id)?.missing })), boxes: boxes.rows, cuts: cuts.rows, surrenders: sur.rows, unbilled: unb.rows, proformas: pfs, detention: det.rows },
        failed: !a || [boxes, cuts, sur, unb, det].some((x) => x.bad), err: main.err })
    })()
  }, [on, loaded, docs, money, box, mayDnd, company])
  useEffect(() => {
    reload()
    const again = () => { if (document.visibilityState === 'visible') reload() }
    document.addEventListener('visibilitychange', again)
    return () => { turn.current++; document.removeEventListener('visibilitychange', again) }
  }, [reload])
  return useMemo(() => ({ data: got?.data, failed: !!got?.failed, err: got?.err ?? '', reload }), [got, reload])
}
