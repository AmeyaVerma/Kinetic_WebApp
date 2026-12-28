import { NoItem, OwnPill } from './bits'
import { amt, curList, curOf, oneBox, PER, type LcSheet, type LcType } from '../../lib/localCharges'

/** The rates of one port, as on the mockups. `own`: a customer's sheet, with the standard beside his own (blue). A phone gets one card per charge. */
export function RateView({ s, own: whose }: { s: LcSheet; own: boolean }) {
  // Siddharth, 28 Dec: at a port abroad only the agents have rates, so there is no standard one to stand beside
  const alone = whose && s.rows.every((r) => r.own && r.std_amount == null && !Object.keys(r.std_amounts).length), own = whose && !alone
  const types: (LcType | null)[] = s.types.length ? s.types : [null]
  const sum = s.types.map((t) => curList(oneBox(s.rows, t.id)))
  const none = s.rows.length > 0 && s.rows.every((r) => !r.item_id) // said once instead of on every row
  const rate = (n: number | null | undefined, mine: boolean, cur = 'INR') => (n == null ? <span className="text-text-muted" title="No rate for this container type"><span aria-hidden="true">–</span><span className="sr-only">No rate</span></span>
    : <span className={mine && !alone ? 'lc-own' : ''}>{Number(n) === 0 ? 'Free' : `${own && cur !== 'INR' ? `${cur} ` : ''}${amt(n)}`}</span>)
  const std = (r: LcSheet['rows'][number]) => (r.std_currency && r.std_currency !== 'INR' ? `${r.std_currency} ` : '') + (r.per === 'container' ? (s.types.some((t) => r.std_amounts[t.id] != null) ? s.types.map((t) => amt(r.std_amounts[t.id]) || '–').join(' / ') : '–') : amt(r.std_amount) || '–') 
  return (
    <>
      {none && !own && !alone && <p className="text-[14px] text-text"><span className="rounded-badge bg-was px-2 py-0.5 text-[12px] font-semibold text-wa">Not linked to an item yet</span> Add these charges to the Invoice items list with the same names; they are then linked by themselves.</p>}
      <div className="overflow-x-auto max-md:hidden">
        <table className="lc-table" data-testid="lc-table">
          <thead><tr><th scope="col">Charge</th><th scope="col">Per</th>{types.map((t, i) => <th scope="col" key={t?.id ?? i} className="r">{t?.name ?? 'Rate'}</th>)}{own ? <><th scope="col" className="r">Standard</th><th scope="col">Rate used</th></> : <><th scope="col">Currency</th>{!alone && <th scope="col" className="r">GST</th>}</>}</tr></thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={r.charge_id}>
                <th scope="row" className="!whitespace-normal !text-[14px] !font-semibold !text-text">{r.name}{r.sac && <span className="block text-[12px] font-normal text-text-muted">SAC {r.sac}</span>}{!r.item_id && !none && <span className="block"><NoItem /></span>}</th>
                <td>{PER[r.per]}</td>
                {r.per === 'container' ? types.map((t, i) => <td key={t?.id ?? i} className="r">{rate(t ? r.amounts[t.id] : null, !!t && r.own_types.includes(t.id), t ? curOf(r, t.id) : r.currency)}</td>)
                  : <td className="r" colSpan={types.length}>{rate(r.amount, r.own, r.currency)} per {PER[r.per]}</td>}
                {own ? <><td className="r text-text-muted">{std(r)}</td><td><OwnPill own={r.own} /></td></> : <><td>{r.currency}</td>{!alone && <td className="r">{Number(r.gst)}%</td>}</>}
              </tr>
            ))}
            {s.types.length > 0 && <tr className="lc-sum"><td>One container, one BL</td><td />{sum.map((v, i) => <td key={s.types[i].id} className="r">{v}</td>)}{own ? <><td /><td className="!font-medium">Before GST</td></> : <><td>{s.rows.every((r) => r.currency === 'INR') ? 'INR' : ''}</td>{!alone && <td className="r !font-medium">Before GST</td>}</>}</tr>}
          </tbody>
        </table>
      </div>
      <ul className="space-y-2.5 md:hidden" data-testid="lc-cards">
        {s.rows.map((r) => (
          <li key={r.charge_id} className="rounded-card border border-border px-3 py-2.5">
            <div className="flex items-start justify-between gap-2"><p className="min-w-0 break-words text-[15px] font-semibold text-text">{r.name}</p>{own ? <OwnPill own={r.own} /> : !alone && <span className="shrink-0 text-[13px] text-text-muted">GST {Number(r.gst)}%</span>}</div>
            <p className="text-[13px] text-text-muted">Per {PER[r.per]}, {r.currency}{r.sac ? `, SAC ${r.sac}` : ''}</p>
            {!r.item_id && !none && !alone && <NoItem />}
            {r.per === 'container' ? <dl className="mt-1 grid grid-cols-2 gap-x-6">{s.types.map((t) => <div key={t.id} className="flex justify-between gap-2 py-0.5 text-[14px]"><dt className="text-text-muted">{t.name}</dt><dd className="tabular-nums text-text">{rate(r.amounts[t.id], r.own_types.includes(t.id), curOf(r, t.id))}</dd></div>)}</dl>
              : <p className="mt-1 text-right text-[14px] tabular-nums text-text">{rate(r.amount, r.own, r.currency)} per {PER[r.per]}</p>}
            {own && r.own && <p className="text-[13px] text-text-muted">Standard: {std(r)}</p>}
          </li>
        ))}
        {s.types.length > 0 && <li className="rounded-card border border-border bg-accent-tint px-3 py-2.5"><p className="text-[15px] font-semibold text-text">One container, one BL</p><p className="text-[13px] text-text-2">{alone ? 'Per currency' : 'INR before GST'}{!alone && s.rows.some((r) => r.currency !== 'INR') ? ', other currencies beside it' : ''}</p>
          <dl className="mt-1 grid grid-cols-1 gap-x-6">{s.types.map((t, i) => <div key={t.id} className="flex justify-between gap-2 py-0.5 text-[14px]"><dt>{t.name}</dt><dd className="font-semibold tabular-nums">{sum[i]}</dd></div>)}</dl></li>}
      </ul>
    </>
  )
}
