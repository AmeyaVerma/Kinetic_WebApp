import { useBackState } from '../../lib/backState'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { Button } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/Field'
import { supabase } from '../../lib/supabaseClient'
import { useCurrentUser } from '../../store/useAuthStore'
import { useAccess } from '../../lib/access'
import { BackLink } from '../../components/ui/BackLink'

interface PartyOpt { id: string; name: string; is_test: boolean }
interface Preview { keep: { id: string; name: string; roles: string[]; is_test: boolean }; drops: { id: string; name: string; roles: string[]; is_test: boolean; bookings: number; invoices: number; linked_rows: number; mixed_test: boolean }[] }

interface Pair { a_id: string; a_name: string; a_test: boolean; b_id: string; b_name: string; b_test: boolean; reason: string }



interface PartyRow { id: string; code: string | null; legal_name: string | null; display_name: string | null; roles: string[] | null; city: string | null; state: string | null; country: string | null; pan: string | null; gstin: string | null; iec: string | null; email: string | null; phone: string | null; status: string | null; created_at: string | null }
interface Counts { bookings: number; invoices: number }

/** S16: the two records side by side. A row that differs is marked, so the person sees at a glance which one to keep. Read only. */
function SideBySide({ aId, bId }: { aId: string; bId: string }) {
  const [rows, setRows] = useState<PartyRow[] | null>(null)
  const [counts, setCounts] = useState<Record<string, Counts>>({})
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await supabase.from('parties').select('id, code, legal_name, display_name, roles, city, state, country, pan, gstin, iec, email, phone, status, created_at').in('id', [aId, bId])
      const [pa, pb] = await Promise.all([
        supabase.rpc('party_merge_preview', { p_keep: bId, p_drops: [aId] }),
        supabase.rpc('party_merge_preview', { p_keep: aId, p_drops: [bId] }),
      ])
      if (!live) return
      const take = (r: { data: unknown }, id: string): Counts => { const d = (r.data as Preview | null)?.drops.find((x) => x.id === id); return { bookings: d?.bookings ?? 0, invoices: d?.invoices ?? 0 } }
      setCounts({ [aId]: take(pa, aId), [bId]: take(pb, bId) })
      setRows((data as PartyRow[] | null) ?? [])
    })()
    return () => { live = false }
  }, [aId, bId])
  if (!rows) return <p className="text-xs text-muted">Loading both records…</p>
  const a = rows.find((r) => r.id === aId), b = rows.find((r) => r.id === bId)
  if (!a || !b) return <p className="text-xs text-muted">Could not read both records.</p>
  const lines: { label: string; get: (r: PartyRow) => string }[] = [
    { label: 'Legal name', get: (r) => r.legal_name ?? '' }, { label: 'Display name', get: (r) => r.display_name ?? '' }, { label: 'Code', get: (r) => r.code ?? '' },
    { label: 'Roles', get: (r) => (r.roles ?? []).join(', ') }, { label: 'GSTIN', get: (r) => r.gstin ?? '' }, { label: 'PAN', get: (r) => r.pan ?? '' }, { label: 'IEC', get: (r) => r.iec ?? '' },
    { label: 'City', get: (r) => [r.city, r.state, r.country].filter(Boolean).join(', ') }, { label: 'Email', get: (r) => r.email ?? '' }, { label: 'Phone', get: (r) => r.phone ?? '' },
    { label: 'Status', get: (r) => r.status ?? '' }, { label: 'Added', get: (r) => (r.created_at ?? '').slice(0, 10) },
    { label: 'Bookings', get: (r) => String(counts[r.id]?.bookings ?? 0) }, { label: 'Invoices', get: (r) => String(counts[r.id]?.invoices ?? 0) },
  ]
  return (
    <table className="w-full text-left text-xs">
      <thead><tr className="text-muted"><th className="w-28 py-1 font-medium" /><th className="py-1 font-medium">Record 1</th><th className="py-1 font-medium">Record 2</th></tr></thead>
      <tbody>
        {lines.map((l) => {
          const x = l.get(a), y = l.get(b), diff = x !== y
          return <tr key={l.label} className={diff ? 'bg-wa/10' : ''}><td className="py-1 pr-2 text-muted">{l.label}</td><td className="py-1 pr-2 text-heading">{x || '—'}</td><td className="py-1 text-heading">{y || '—'}</td></tr>
        })}
      </tbody>
    </table>
  )
}

/** F5 (K16): Admin picks a survivor and one or more duplicates, sees a was/now preview with counts, then approves. Nothing moves before that. */
function ManualMerge({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useBackState('party-merge-page.q', '')
  const [opts, setOpts] = useState<PartyOpt[]>([])
  const [keep, setKeep] = useState<PartyOpt | null>(null)
  const [drops, setDrops] = useState<PartyOpt[]>([])
  const [prev, setPrev] = useState<Preview | null>(null)
  const [why, setWhy] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => {
      if (q.trim().length < 2) { setOpts([]); return }
      void supabase.from('parties').select('id, legal_name, display_name, is_test').contains('roles', ['Customer']).is('merged_into', null)
        .or(`legal_name.ilike.%${q.trim().replace(/[%,]/g, ' ')}%,display_name.ilike.%${q.trim().replace(/[%,]/g, ' ')}%`).limit(8).then(({ data }) => {
          setOpts(((data as { id: string; legal_name: string | null; display_name: string | null; is_test: boolean }[] | null) ?? []).map((r) => ({ id: r.id, name: r.display_name || r.legal_name || r.id, is_test: r.is_test })))
        })
    }, 250)
    return () => clearTimeout(t)
  }, [q])
  const pick = (o: PartyOpt) => {
    setPrev(null); setMsg('')
    if (!keep) setKeep(o)
    else if (o.id !== keep.id && !drops.some((d) => d.id === o.id)) setDrops([...drops, o])
    setQ(''); setOpts([])
  }
  const preview = async () => {
    if (!keep || drops.length === 0) return
    setBusy(true); setMsg('')
    const { data, error } = await supabase.rpc('party_merge_preview', { p_keep: keep.id, p_drops: drops.map((d) => d.id) })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setPrev(data as Preview)
  }
  const approve = async () => {
    if (!keep || !prev) return
    setBusy(true); setMsg('')
    for (const d of drops) {
      const { error } = await supabase.rpc('merge_parties', { p_keep: keep.id, p_drop: d.id, p_reason: why })
      if (error) { setBusy(false); setMsg(`${d.name}: ${error.message}`); return }
    }
    setBusy(false)
    setMsg('Merged. The duplicates are kept as Inactive and marked merged; nothing was deleted.')
    setKeep(null); setDrops([]); setPrev(null); setWhy('')
    onDone()
  }
  const mixed = !!prev?.drops.some((d) => d.mixed_test)
  return (
    <Card className="space-y-3 p-4">
      <p className="text-sm font-semibold text-heading">Merge customers you pick</p>
      <p className="text-xs text-muted">Search a customer: the first one you pick is kept, the next ones are the duplicates. Then preview, and approve.</p>
      <div className="relative max-w-md">
        <TextInput placeholder="Search customers by name" value={q} onChange={(e) => setQ(e.target.value)} />
        {opts.length > 0 && (
          <div className="absolute z-10 mt-1 w-full rounded-btn border border-line bg-surface shadow">
            {opts.map((o) => <button key={o.id} type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-surface-2" onClick={() => pick(o)}>{o.name}{o.is_test ? ' (test)' : ''}</button>)}
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        {keep && <span className="rounded-badge bg-oks px-2 py-1 font-semibold text-ok">Keep: {keep.name}</span>}
        {drops.map((d) => <button key={d.id} type="button" className="rounded-badge bg-was px-2 py-1 font-semibold text-wa" title="Remove" onClick={() => { setDrops(drops.filter((x) => x.id !== d.id)); setPrev(null) }}>Duplicate: {d.name} ×</button>)}
        {keep && <button type="button" className="text-link hover:underline" onClick={() => { setKeep(null); setDrops([]); setPrev(null) }}>Start again</button>}
      </div>
      <Button size="sm" variant="secondary" disabled={busy || !keep || drops.length === 0} className="disabled:opacity-50" onClick={() => void preview()}>Preview the merge</Button>
      {prev && (
        <div className="space-y-2 rounded-btn bg-surface-2/50 p-3 text-sm">
          <p className="font-semibold text-heading">Was → now</p>
          <p>Kept: <b>{prev.keep.name}</b> ({prev.keep.roles.join(', ')})</p>
          {prev.drops.map((d) => (
            <p key={d.id}>{d.name} ({d.roles.join(', ')}) → archived into {prev.keep.name}: {d.bookings} booking{d.bookings === 1 ? '' : 's'}, {d.invoices} invoice{d.invoices === 1 ? '' : 's'} and {d.linked_rows} linked record{d.linked_rows === 1 ? '' : 's'} (notes, receipts, SOA lines…) will move.{d.mixed_test ? ' One is a test party and one is real: this cannot be merged.' : ''}</p>
          ))}
          <TextInput placeholder="Reason for the merge (required)" value={why} onChange={(e) => setWhy(e.target.value)} />
          <Button size="sm" disabled={busy || mixed || !why.trim()} className="disabled:opacity-50" onClick={() => void approve()}>Approve and merge</Button>
        </div>
      )}
      {msg && <p className="text-xs text-body">{msg}</p>}
    </Card>
  )
}

/**
 * Duplicate parties (C2, E1.13). The list below is only a PROPOSAL from the database (same GSTIN, same PAN, same or similar name). Nothing
 * changes until an Admin picks which record to keep and writes the reason. The record that is not kept stays, Inactive and marked merged,
 * and everything that pointed at it (bookings, invoices, contacts) now points at the kept one. A test party is never merged with a real one.
 */
export function PartyMergePage() {
  const user = useCurrentUser()
  const access = useAccess()
  const isAdmin = user?.role === 'admin' || access.can('master.parties.merge.use') // Admin always; Staff only with the tick
  const [pairs, setPairs] = useState<Pair[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [why, setWhy] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    const { data, error } = await supabase.rpc('party_merge_proposals')
    if (error) { setMsg(error.message); setPairs([]); return }
    setPairs((data as Pair[]) ?? [])
  }
  useEffect(() => { if (isAdmin) void load(); else setPairs([]) }, [isAdmin])

  const merge = async (keep: string, drop: string) => {
    setBusy(true); setMsg('')
    const { error } = await supabase.rpc('merge_parties', { p_keep: keep, p_drop: drop, p_reason: why })
    setBusy(false)
    if (error) { setMsg(error.message); return }
    setMsg('Merged. The other record is kept as Inactive and marked merged.')
    setOpen(null); setWhy('')
    await load()
  }

  return (
    <div className="space-y-4">
      <HeroTitle><BackLink to="/master/parties" className="inline-flex items-center gap-1 text-xs font-medium text-link hover:underline"><ArrowLeft size={13} /> Parties</BackLink>
      <div>
        <h1 className="text-2xl font-bold">Duplicate parties</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">The system only proposes pairs. Open each pair, choose the record to keep and write the reason. Nothing is merged on its own and nothing is deleted.</p>
      </div></HeroTitle>
      {!isAdmin && <p className="rounded-btn bg-surface-2 px-3 py-2 text-sm text-muted">Only an Admin, or someone an Admin has ticked, can look for and merge duplicate parties.</p>}
      {msg && <p className="rounded-btn bg-surface-2 px-3 py-2 text-xs text-body">{msg}</p>}
      {isAdmin && <ManualMerge onDone={() => void load()} />}
      {pairs && isAdmin && (
        <Card className="divide-y divide-line">
          {pairs.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted">No duplicates found.</p>}
          {pairs.map((p) => {
            const key = p.a_id + p.b_id
            const mixed = p.a_test !== p.b_test
            return (
              <div key={key} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="rounded-badge bg-was px-2 py-0.5 text-[11px] font-semibold text-wa">{p.reason}</span>
                  <span className="text-sm text-heading">{p.a_name}{p.a_test ? ' (test)' : ''}</span>
                  <span className="text-muted">and</span>
                  <span className="text-sm text-heading">{p.b_name}{p.b_test ? ' (test)' : ''}</span>
                  <Button size="sm" variant="secondary" className="ml-auto" onClick={() => { setOpen(open === key ? null : key); setWhy('') }}>{open === key ? 'Close' : 'Review'}</Button>
                </div>
                {open === key && (
                  <div className="mt-3 space-y-2 rounded-btn bg-surface-2/50 p-3">
                    <SideBySide aId={p.a_id} bId={p.b_id} />
                    {mixed && <p className="text-xs text-accent-coral">One is a test party and one is real. They cannot be merged.</p>}
                    <TextInput placeholder="Reason for the merge (required)" value={why} onChange={(e) => setWhy(e.target.value)} />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={busy || mixed || !why.trim()} className="disabled:opacity-50" onClick={() => void merge(p.a_id, p.b_id)}>Keep “{p.a_name}”</Button>
                      <Button size="sm" disabled={busy || mixed || !why.trim()} className="disabled:opacity-50" onClick={() => void merge(p.b_id, p.a_id)}>Keep “{p.b_name}”</Button>
                    </div>
                    <p className="text-[11px] text-muted">Everything linked to the other record moves to the one you keep. If a linked record cannot move (for example an issued invoice), the merge is refused and nothing changes.</p>
                  </div>
                )}
              </div>
            )
          })}
        </Card>
      )}
    </div>
  )
}
