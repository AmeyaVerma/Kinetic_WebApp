import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabaseClient'
import { spanOf, us, type CompanyFigures, type Figures, type Span } from '../../lib/companyFigures'
import { pct } from '../../lib/customerFigures'
import { concentrationOf, customerTargets, invoicesRaised, ofTarget, saysOf, scopeOf, scopeWords, targetFor, type AdminFigure, type CustomerTarget, type Part, type Parts, type TargetKey } from '../../lib/targets'
import { spanLine } from '../../components/figures/FigCard'
import { FigTable } from '../../components/figures/FigTable'
import { Card } from '../../components/ops/ui'
import { plural } from '../../components/ops/format'
import { TextInput } from '../../components/ui/Field'
import { toastError, toastOk } from '../../components/ui/Toast'
import { useAuthStore } from '../../store/useAuthStore'
import '../../components/figures/customers.css'
import '../../components/figures/targets.css'

/** Targets and Concentration, opened from Profit (January changes 37 and 38). Admins only: SQL 4084 and 4092 refuse everyone else. */
const num = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-US'), clean = (s: string) => s.replace(/[,\s]/g, '')

function useAdminFigures() {
  const company = useAuthStore((s) => s.activeCompanyId), [l, setL] = useState<AdminFigure[] | null | undefined>(undefined)
  const read = useCallback(async () => { const { data, error } = await supabase.rpc('admin_figures_read'); setL(error ? null : (data as AdminFigure[]).map((x) => ({ ...x, value: Number(x.value) }))) }, [company]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setL(undefined); void read() }, [read])
  return { l, read }
}

const CARDS: { key: TargetKey; name: string; unit: string; done: (f: Figures) => number; say: (done: number, t: number) => string }[] = [
  { key: 'target_teu', name: 'TEUs', unit: 'TEUs', done: (f) => f.teuBooked, say: (a, t) => `${num(a)} of ${num(t)}` },
  { key: 'target_profit', name: 'Freight profit, closed', unit: 'USD', done: (f) => f.usd, say: (a, t) => `${us(a)} of ${Math.round(t).toLocaleString('en-US')}` },
  { key: 'target_invoices', name: 'Invoices raised', unit: 'invoices', done: invoicesRaised, say: (a, t) => `${num(a)} of ${num(t)}` },
]
export function Targets({ d, f, span: asked }: { d: CompanyFigures; f: Figures; span: Span }) {
  const { l, read } = useAdminFigures(), span = asked.key === 'month' || asked.key === 'quarter' ? asked : spanOf('fy', d.today), scope = scopeOf(span)
  const [typed, setTyped] = useState<Record<string, string> | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { setTyped(null); setErr('') }, [scope])
  if (l === null) return <p className="ops-err" role="alert">The targets could not be read just now. Reload to try again.</p>
  if (!l) return <Card><div className="space-y-3 p-5" aria-busy="true">{[0, 1, 2].map((i) => <span key={i} className="shimmer block h-10 rounded-chip" />)}</div></Card>
  const rows = customerTargets(d.bookings, l, span, !!typed), ownOf = (k: TargetKey) => (scope === null ? null : l.find((x) => x.key === k && x.scope === scope)?.value ?? null), str = (v: number | null) => (v === null ? '' : String(v)), word = scope ? scopeWords(scope) : ''
  const val = (k: string, own: number | null) => typed?.[k] ?? str(own), put = (k: string, v: string) => { setErr(''); setTyped((t) => ({ ...t, [k]: v })) }
  const save = async () => {
    const list = [...CARDS.map((c) => ({ key: c.key as string, who: null as string | null, own: ownOf(c.key), name: c.name, id: c.key as string })), ...rows.map((r) => ({ key: 'target_customer_teu', who: r.key, own: r.own, name: r.name, id: r.key }))]
      .filter((x) => typed?.[x.id] !== undefined && clean(typed[x.id]) !== str(x.own)).map((x) => ({ ...x, value: clean(typed![x.id]) }))
    const bad = list.find((x) => x.value && !/^\d{1,9}(\.\d{1,2})?$/.test(x.value))
    if (bad) { setErr(`${bad.name}: type the target as a number.`); return }
    if (!list.length) { setTyped(null); return }
    setBusy(true)
    const { error } = await supabase.rpc('targets_save', { p_period: scope, p_rows: list.map(({ key, who, value }) => ({ key, who, value })) })
    if (error) { setBusy(false); toastError(error.message); return }
    await read(); setBusy(false); setTyped(null); toastOk(`Targets saved for ${word}.`)
  }
  const box = (id: string, own: number | null, label: string) => <TextInput className="oex-box tg-box" inputMode="decimal" aria-label={label} value={val(id, own)} placeholder="Not set" onChange={(e) => put(id, e.target.value)} />
  const parts = CARDS.some((c) => targetFor(l, c.key, span).part) || rows.some((r) => r.part)
  return <>
    <div className="cf-row cf-3" data-testid="target-cards">{CARDS.map((c) => { const t = targetFor(l, c.key, span), done = c.done(f), of = ofTarget(done, t.v); return <div key={c.key} className="tg-card" data-testid={c.key}>
      {of === null ? <span className="tg-pct none">No target set</span> : <><span className="tg-pct">{pct(Math.max(0, of))}</span><span className="tg-of">of target</span></>}
      <span className="tg-name">{c.name}</span><span className="tg-sum">{t.v === null ? (c.key === 'target_profit' ? us(done) : num(done)) : c.say(done, t.v)}</span>
      {typed && <label>Target for {word}, {c.unit}{box(c.key, ownOf(c.key), `${c.name}, target for ${word}`)}</label>}</div> })}</div>
    <div className="flex flex-wrap items-center justify-end gap-2">{err && <p className="ops-err mr-auto" role="alert">{err}</p>}
      {!err && parts && !typed && <p className="mr-auto text-[12.5px] text-text-muted">{span.key === 'quarter' ? 'A month of this quarter without a target of its own counts as a twelfth of the year’s target.' : 'Where this month has no target of its own, a twelfth of the year’s target is used.'}</p>}
      {typed ? <><span className="mr-auto text-[12.5px] text-text-muted">{err ? '' : `Targets for ${word}. An empty box takes the target away.`}</span><button type="button" className="ops-btn" disabled={busy} onClick={() => { setTyped(null); setErr('') }}>Cancel</button><button type="button" className="ops-btn ops-btn-primary" disabled={busy} onClick={() => void save()} data-testid="targets-save">{busy ? 'Saving…' : 'Save targets'}</button></>
        : scope ? <button type="button" className="ops-btn ops-btn-primary" onClick={() => setTyped({})} data-testid="targets-edit">Set targets</button> : <span className="text-[12.5px] text-text-muted">Targets are typed for a month or the financial year.</span>}</div>
    <FigTable<CustomerTarget> title="Target per customer, TEUs" testId="customer-targets" period={[spanLine(span)]} rows={rows} id={(r) => r.key} to={typed ? undefined : (r) => `/customers?c=${encodeURIComponent(r.key)}${span.key === 'fy' ? '' : `&period=${span.key}`}`} max={typed ? 9999 : 15} empty="No booking in this period."
      cols={[{ head: 'Customer', v: (r) => r.name, wrap: true }, { head: 'Of target', num: true, sum: false, strong: true, v: (r) => r.of, file: (r) => (r.of === null ? '' : pct(r.of)), show: (r) => (r.of === null ? <span className="oex-mut font-normal">No target</span> : pct(r.of)) },
        { head: 'Actual', num: true, strong: true, v: (r) => r.teu, fmt: num }, { head: 'Target', num: true, v: (r) => r.target, fmt: num, file: (r) => (r.target === null ? '' : num(r.target)), ...(typed ? { show: (r: CustomerTarget) => box(r.key, r.own, `${r.name}, TEU target for ${word}`) } : {}) }]}
      foot="TEUs count by the day the booking came in, as on Home." />
  </>
}

type What = 'customer' | 'profit' | 'line' | 'agent'
export function Concentration({ f, link }: { f: Figures; link: (by: What, key: string) => string }) {
  const go = useNavigate(), c = concentrationOf(f), says = saysOf(c), teu = (v: number) => num(v)
  const lists: { id: What; title: string; head: string; p: Parts; show: (v: number) => string; none: string; empty: string }[] = [
    { id: 'customer', title: 'TEUs by customer', head: 'Customer', p: c.teu, show: teu, none: 'customer', empty: 'No booking in this period.' }, { id: 'profit', title: 'Closed freight profit by customer', head: 'Customer', p: c.profit, show: us, none: 'customer', empty: 'No booking closed in this period has its rates in.' },
    { id: 'line', title: 'TEUs by line', head: 'Line', p: c.line, show: teu, none: 'line', empty: 'No booking in this period.' }, { id: 'agent', title: 'TEUs by agent', head: 'Agent', p: c.agent, show: teu, none: 'agent', empty: 'No booking in this period has an agent.' }]
  return <>
    <p className={`cs-note ${says ? 'bad' : 'ok'}`} data-testid="conc-says">{says ?? (c.teu.total ? 'No one customer, line or agent carries more than half of the business in this period.' : 'No booking in this period.')}</p>
    <div className="cf-row cf-2">{lists.map((l) => <Card key={l.id} title={l.title}><div data-testid={`conc-${l.id}`}>
      {!l.p.rows.length ? <p className="cf-foot" style={{ paddingTop: 10 }}>{l.empty}</p> : <div className="cf-table"><table className="oex-table keep"><thead><tr><th scope="col">{l.head}</th><th scope="col" className="r">{l.id === 'profit' ? 'Profit' : 'TEUs'}</th><th scope="col" className="r">Share</th></tr></thead><tbody>
        {l.p.rows.map((r: Part) => { const href = r.of ? null : link(l.id, r.key); return <tr key={r.key || 'others'} className={href ? 'cf-row-link' : undefined} onClick={href ? (e) => { if (!(e.target as HTMLElement).closest('a')) go(href) } : undefined}>
          <td className="cf-wrap">{href ? <a className="oex-link" href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(href) }}>{r.name}</a> : <>Others <span className="oex-mut">({r.of})</span></>}</td><td className="r cf-strong">{l.show(r.v)}</td><td className="r">{pct(r.share)}</td></tr> })}</tbody></table></div>}
      {l.p.none !== 0 && <p className="cf-foot">{l.id === 'profit' ? us(l.p.none) : plural(l.p.none, 'TEU')} without {l.none === 'agent' ? 'an agent' : `a ${l.none}`}, not in these shares.</p>}
      {l.id === 'profit' && f.noRates.length > 0 && <p className="cf-foot">{plural(f.noRates.length, 'closed booking')} without rates {f.noRates.length === 1 ? 'is' : 'are'} not in this profit.</p>}
    </div></Card>)}</div>
  </>
}
