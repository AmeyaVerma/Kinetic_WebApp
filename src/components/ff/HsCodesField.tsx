import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { TextInput } from '../ui/Field'
import { supabase } from '../../lib/supabaseClient'

interface Hit { code: string; code_dotted: string | null; description: string }

/** The booking's HS codes (spec B8): one or more, searched by number or by words from the HS master. Stored as "8517.12, 8471.30". */
export const splitHs = (v: string | null | undefined): string[] => (v ?? '').split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean)

export function HsCodesField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const codes = splitHs(value)

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setHits([]); return }
    let live = true
    const t = setTimeout(() => {
      const digits = term.replace(/\D/g, '')
      const safe = term.replace(/[%_,()]/g, ' ')
      const filter = digits.length >= 2 && digits.length === term.replace(/[\s.]/g, '').length ? `code.like.${digits}%` : `description.ilike.%${safe}%`
      void supabase.from('hs_codes').select('code, code_dotted, description').eq('status', 'Active').or(filter).order('code').limit(8).then(({ data }) => { if (live) setHits((data as Hit[]) ?? []) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [q])

  const add = (h: Hit) => {
    const label = h.code  // 12 Dec: HS codes are stored and shown without the dot
    if (!codes.includes(label)) onChange([...codes, label].join(', '))
    setQ(''); setHits([])
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {codes.map((c) => (
          <span key={c} className="inline-flex items-center gap-1 rounded-badge bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
            {c}
            <button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(codes.filter((x) => x !== c).join(', '))}><X size={11} /></button>
          </span>
        ))}
      </div>
      <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by number or words, e.g. 8517 or mobile phones" />
      {hits.length > 0 && (
        <ul className="max-h-48 overflow-auto rounded-btn border border-line bg-surface text-xs shadow-card">
          {hits.map((h) => (
            <li key={h.code}>
              <button type="button" className="block w-full px-3 py-1.5 text-left hover:bg-surface-2" onClick={() => add(h)}>
                <span className="font-mono font-semibold text-heading">{h.code}</span> <span className="text-body">{h.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
