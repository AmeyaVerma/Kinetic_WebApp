import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'
import { Button } from '../ui/Button'
import { PageHeader } from '../ui/PageHeader'
import { fmtDate, fmtDateTime } from '../../lib/dates'
// RKS motion 71: a saved rate rolls from its old figure to the new one (300 ms)
import { RollFigure } from '../ff/RollFigure'
import { useAuthStore } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { Loading } from '../ui/Loading'
import { inputCls, isWeekend, thCls, todayIst, useIsAdmin } from './shared'
import { fxSisterName } from '../../lib/fxShared'
import { useCompanyKind } from '../../lib/company'
import { Hint } from '../ui/Hint'
import { fxJump } from '../../lib/typedChecks'

/**
 * Screen 18, Exchange rates: a rate for today in USD, EUR, AED, GBP and SGD, with its source and proof, and a history with the real name of
 * whoever entered each rate. At RKS and Kinetic only the people on the server's list (fx_rate_editors, SQL 2803: Siddharth and Sudarshan) enter;
 * everyone else reads. Fedrex keeps Admin and the "Daily exchange rate on Home" tick.
 * Weekends show a dash. A missing weekday rate is flagged here, and Home raises the alert from the same table.
 */
const CURRENCIES = ['USD', 'EUR', 'AED', 'GBP', 'SGD'] as const
const SOURCES = ['RBI reference rate', 'Bank rate', 'Other']
const PROOF_TYPES = ['application/pdf', 'image/png', 'image/jpeg']

interface Rate { id: string; rate_date: string; currency: string; rate_inr: number | string; entered_by: string | null; created_at: string | null; source?: string | null; proof_path: string | null; proof_name: string | null; proof_uploaded_by?: string | null }

/** #105: the person who entered a rate, by name. A bare role word ("staff", "admin") from older rows is not a name. */
const ROLE_WORDS = new Set(['staff', 'admin', 'finance', 'ops', 'documentation', 'accounts', 'management'])
export function whoEntered(r: Pick<Rate, 'entered_by' | 'proof_uploaded_by'>): string {
  for (const v of [r.entered_by, r.proof_uploaded_by]) { const t = (v ?? '').trim(); if (t && !ROLE_WORDS.has(t.toLowerCase())) return t }
  return 'Name not recorded'
}

export function FxRatesPage() {
  const tenant = useAuthStore((s) => s.activeCompanyId)
  const access = useAccess()
  const admin = useIsAdmin()
  const sister = fxSisterName(tenant)
  // Access plan, 22 Dec (SQL 2803): "only Sudarshan sir and me can edit". At RKS and Kinetic the server's list decides (fx_can_edit), for Admins too.
  const kind = useCompanyKind()
  const sharedCo = kind === 'rks' || kind === 'kinetic'
  const [listed, setListed] = useState<boolean | null>(null)
  useEffect(() => {
    if (!sharedCo) return
    let live = true
    void Promise.resolve(supabase.rpc('fx_can_edit')).then(({ data, error }) => { if (live) setListed(!error && data === true) }, () => { if (live) setListed(false) })
    return () => { live = false }
  }, [sharedCo, tenant])
  const canEdit = sharedCo ? listed === true : admin || access.can('home.fx_rate.use')
  const [rows, setRows] = useState<Rate[] | null>(null)
  const [cur, setCur] = useState<(typeof CURRENCIES)[number]>('USD')
  const [draft, setDraft] = useState<Record<string, { rate: string; source: string; proof: File | null }>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState('')
  const today = todayIst()

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 75 * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    const { data } = await supabase.from('fx_rates').select('*').gte('rate_date', since).order('rate_date', { ascending: false }).limit(600)
    setRows((data as unknown as Rate[]) ?? [])
  }, [])
  useEffect(() => { void load() }, [load])

  const openProof = async (path: string, name: string | null) => {
    const { data, error } = await supabase.storage.from('ff-doc-files').createSignedUrl(path, 120, name ? { download: name } : undefined)
    if (error || !data) { setMsg(error?.message ?? 'Could not open the proof.'); return }
    window.open(data.signedUrl, '_blank')
  }

  const todayOf = (c: string) => rows?.find((r) => r.rate_date === today && r.currency === c)
  // #104: the rate actually used today is the latest on or before today (rows come newest first)
  const usedFor = (c: string) => rows?.find((r) => r.currency === c && r.rate_date <= today) ?? null
  const weekday = (ymd: string) => new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })
  const patch = (c: string, p: Partial<{ rate: string; source: string; proof: File | null }>) =>
    setDraft((d) => ({ ...d, [c]: { ...{ rate: '', source: SOURCES[0], proof: null as File | null }, ...d[c], ...p } }))

  /** A rate far from the last one (9.55 for 95.59) is pointed out, and saved on a second press only. */
  const jumpOf = (c: string) => { const u = usedFor(c); return fxJump(u && { rate: Number(u.rate_inr), day: fmtDate(u.rate_date) }, Number(draft[c]?.rate)) }
  const [sure, setSure] = useState('')
  const askedFor = (c: string) => !!jumpOf(c) && sure === `${c} ${draft[c]?.rate}`

  const save = async (c: string) => {
    const d = draft[c]
    setMsg('')
    if (!d || !(Number(d.rate) > 0)) { setMsg(`Type the ${c} rate (INR for 1 ${c}).`); return }
    if (!d.proof) { setMsg('Attach the proof of the rate (PDF, JPG or PNG).'); return }
    if (!PROOF_TYPES.includes(d.proof.type)) { setMsg('The proof must be a PDF, JPG or PNG.'); return }
    if (d.proof.size > 10 * 1024 * 1024) { setMsg('The proof must be under 10 MB.'); return }
    if (jumpOf(c) && !askedFor(c)) { setSure(`${c} ${d.rate}`); return }
    const existing = todayOf(c)
    if (existing && !askedFor(c) && !window.confirm(`A ${c} rate for today already exists (${Number(existing.rate_inr)}). Replace it? The old rate and proof stay in the history.`)) return
    setBusy(c)
    const ext = d.proof.name.split('.').pop()?.toLowerCase() ?? 'pdf'
    const proof_path = `${tenant}/fx/${today}-${c}-${Date.now().toString(36)}.${ext}`
    const up = await supabase.storage.from('ff-doc-files').upload(proof_path, d.proof, { contentType: d.proof.type, upsert: false })
    if (up.error) { setBusy(''); setMsg(up.error.message); return }
    // entered_by is stamped by the server with the person's real name (never "staff").
    const row = { rate_date: today, currency: c, rate_inr: Number(d.rate), proof_path, proof_name: d.proof.name, source: d.source }
    let { error } = await supabase.from('fx_rates').upsert(row, { onConflict: 'tenant_id,rate_date,currency' })
    // Until migration 0630 adds the source column, save without it.
    if (error && /source/i.test(error.message)) {
      const { source: _s, ...rest } = row; void _s
      ;({ error } = await supabase.from('fx_rates').upsert(rest, { onConflict: 'tenant_id,rate_date,currency' }))
    }
    setBusy('')
    setMsg(error ? error.message : `${c} rate saved.`)
    if (!error) { setDraft((x) => ({ ...x, [c]: { rate: '', source: SOURCES[0], proof: null } })); await load() }
  }

  // History for the chosen currency: every day from today back 30 days; weekends are a dash, a missing weekday says so.
  const history = useMemo(() => {
    const byDate = new Map((rows ?? []).filter((r) => r.currency === cur).map((r) => [r.rate_date, r]))
    const out: { date: string; rate: Rate | null; weekend: boolean }[] = []
    for (let i = 0; i < 31; i++) {
      const date = new Date(Date.now() - i * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
      out.push({ date, rate: byDate.get(date) ?? null, weekend: isWeekend(date) })
    }
    return out
  }, [rows, cur])

  if (!rows) return <Loading />
  const weekendToday = isWeekend(today)
  const missingToday = !weekendToday ? CURRENCIES.filter((c) => !todayOf(c)) : []

  return (
    <div className="space-y-5" data-testid="fx-rates">
      <PageHeader title="Exchange rates" subtitle={<>Daily rates to INR. The latest rate on or before a date is the one used. {sister ? `Shared with ${sister}: rates, proofs and history entered in either company show in both. ` : ''}{canEdit ? 'You can enter and change rates.' : (sharedCo ? 'Read only: only Siddharth and Sudarshan enter the rate.' : 'Read only: only Admin and people ticked for it can enter a rate.')}</>} />

      {missingToday.length > 0 && (
        <div className="rounded-card border border-border bg-chip-customs-bg px-4 py-2.5 text-[13px] text-warning">No rate yet for today: {missingToday.join(', ')}.</div>
      )}

      <section className="rounded-card border border-border bg-surface">
        <h2 className="border-b border-border px-4 py-3 text-[14px] font-semibold text-text">Rate for today, {fmtDate(today)}</h2>
        {weekendToday && (() => {
          const u = usedFor('USD')
          return <p className="px-4 pt-3 text-[12px] text-text-muted">Today is a weekend: no rate is needed. {u ? `The latest rate carries over: USD ${Number(u.rate_inr)} of ${weekday(u.rate_date)} ${fmtDate(u.rate_date)}.` : 'No earlier USD rate is saved yet.'}</p>
        })()}
        <div className="divide-y divide-row-line">
          {CURRENCIES.map((c) => {
            const have = todayOf(c)
            const d = draft[c] ?? { rate: '', source: SOURCES[0], proof: null }
            return (
              <div key={c} className="flex flex-wrap items-end gap-3 px-4 py-3">
                <div className="w-16"><p className="text-[11px] uppercase tracking-wide text-text-muted">Currency</p><p className="font-mono text-[14px] font-semibold text-text">{c}</p></div>
                <div className="w-40">
                  <p className="text-[11px] uppercase tracking-wide text-text-muted">Rate (₹ for 1 {c})</p>
                  {canEdit && !weekendToday
                    ? <input type="number" step="any" min={0} placeholder={have ? String(Number(have.rate_inr)) : 'Rate'} value={d.rate} onChange={(e) => patch(c, { rate: e.target.value })} className={`${inputCls} w-full font-mono`} />
                    : <p className="font-mono text-[14px] text-text">{have ? <RollFigure value={Number(have.rate_inr)} /> : '—'}</p>}
                </div>
                {canEdit && !weekendToday && (
                  <>
                    <label className="text-[11px] uppercase tracking-wide text-text-muted">Source
                      <select value={d.source} onChange={(e) => patch(c, { source: e.target.value })} className={`${inputCls} mt-1 block`}>{SOURCES.map((s) => <option key={s}>{s}</option>)}</select>
                    </label>
                    <div className="text-[11px] uppercase tracking-wide text-text-muted">Proof (PDF, JPG, PNG)
                      <label className="mt-1 flex max-w-[220px] cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] normal-case tracking-normal text-text hover:bg-accent-tint focus-within:ring-2 focus-within:ring-accent">
                        <span className="shrink-0 font-medium text-accent">{d.proof ? 'Change file' : 'Choose file'}</span>
                        <span className="truncate text-text-muted">{d.proof ? d.proof.name : 'No file yet'}</span>
                        <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="sr-only" onChange={(e) => patch(c, { proof: e.target.files?.[0] ?? null })} />
                      </label>
                    </div>
                    <Button size="sm" disabled={!d.rate || !d.proof || busy === c} className="disabled:opacity-50" onClick={() => void save(c)}>{busy === c ? 'Saving…' : askedFor(c) ? `Yes, save ${d.rate}` : 'Save rate'}</Button>
                  </>
                )}
                <div className="ml-auto text-right text-[12px] text-text-muted">
                  {have ? <>Today: <span className="font-mono text-text"><RollFigure value={Number(have.rate_inr)} /></span> · {whoEntered(have)}</> : (() => {
                    const u = usedFor(c)
                    const lead = isWeekend(today) ? '' : 'Not entered today. '
                    return u ? <>{lead}Using <span className="font-mono text-text"><RollFigure value={Number(u.rate_inr)} /></span> of {fmtDate(u.rate_date)}</> : <>{lead}No earlier rate saved</>
                  })()}
                </div>
                {canEdit && jumpOf(c) && <div className="basis-full"><Hint text={askedFor(c) ? `${jumpOf(c)} Save ${d.rate}?${sister ? ` It goes to ${sister} too.` : ''}${have ? ' The old rate stays in the history.' : ''}` : jumpOf(c)} /></div>}
              </div>
            )
          })}
        </div>
        {msg && <p className="border-t border-border px-4 py-2 text-[12px] text-text">{msg}</p>}
      </section>

      <section className="rounded-card border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <h2 className="text-[14px] font-semibold text-text">History</h2>
          <div className="ml-auto flex gap-1">
            {CURRENCIES.map((c) => (
              <button key={c} onClick={() => setCur(c)} className={`rounded px-2.5 py-1 text-[12px] font-medium ${cur === c ? 'bg-accent-tint text-accent' : 'text-text-muted hover:bg-accent-tint'}`}>{c}</button>
            ))}
          </div>
        </div>
        <table className="w-full text-[12px]">
          <thead><tr className="bg-surface-head"><th className={thCls}>Date</th><th className={`${thCls} text-right`}>Rate</th><th className={thCls}>Source</th><th className={thCls}>Entered by</th><th className={thCls}>Time</th><th className={thCls}>Proof</th></tr></thead>
          <tbody>
            {history.map(({ date, rate, weekend }) => (
              <tr key={date} className="h-11 border-t border-border">
                <td className="px-3 text-text">{fmtDate(date)}</td>
                <td className="px-3 text-right font-mono text-text">{rate ? Number(rate.rate_inr) : '—'}</td>
                {rate ? (
                  <>
                    <td className="px-3 text-text-2">{rate.source ?? 'RBI reference rate'}</td>
                    <td className="px-3 text-text-2">{whoEntered(rate)}</td>
                    <td className="px-3 text-text-muted">{rate.created_at ? fmtDateTime(rate.created_at) : '—'}</td>
                    <td className="px-3">{rate.proof_path ? <button className="text-link hover:underline" onClick={() => void openProof(rate.proof_path as string, rate.proof_name)}>View proof</button> : <span className="text-text-muted">—</span>}</td>
                  </>
                ) : (
                  <td colSpan={4} className="px-3 text-text-muted">{weekend ? '—' : date === today ? 'Not entered yet' : 'Missing'}</td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}
