import { useState } from 'react'
import { Button } from '../ui/Button'
import { supabase } from '../../lib/supabaseClient'
import { useAuthStore } from '../../store/useAuthStore'
import type { StaffTermsAsk } from '../../lib/staffTerms'

/** The staff terms, in place of the whole ERP until they are ticked. */
export function StaffTermsScreen({ ask, onDone }: { ask: StaffTermsAsk; onDone: () => void }) {
  const signOut = useAuthStore((s) => s.signOut)
  const [tick, setTick] = useState(false)
  const [error, setError] = useState('')
  const [title, ...rest] = ask.body.split('\n')
  const accept = async () => {
    setError('')
    const { error: e } = await supabase.rpc('accept_staff_terms', { p_id: ask.id })
    if (e) { setError(e.message); return }
    onDone()
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-bg p-4 font-sans text-text max-md:p-0" data-testid="staff-terms">
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col gap-4 rounded-card bg-surface p-6 shadow-[var(--sh)] max-md:max-h-dvh max-md:min-h-dvh max-md:rounded-none max-md:p-4">
        <div>
          <h1 className="text-xl font-bold text-heading">{title}</h1>
          {ask.changed && <p className="mt-1 text-sm text-muted">The terms have changed since you last accepted them.</p>}
        </div>
        {/* the text scrolls by keyboard too */}
        <div tabIndex={0} role="region" aria-label="Terms" className="min-h-0 flex-1 overflow-y-auto whitespace-pre-line rounded-btn border border-line bg-surface-2 p-4 text-sm leading-relaxed text-body">{rest.join('\n').trim()}</div>
        <label className="flex min-h-10 cursor-pointer items-center gap-3 text-sm font-medium text-heading">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={tick} onChange={(e) => setTick(e.target.checked)} /> I have read and accept these terms
        </label>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled={!tick} why="Tick the box first" onClick={accept}>Continue</Button>
          <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
        </div>
      </div>
    </main>
  )
}
