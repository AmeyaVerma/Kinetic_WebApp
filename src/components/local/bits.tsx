import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '../ui/Button'
import { DIR, type Dir } from '../../lib/localCharges'
import './local.css'

export function DirSeg({ dir, onChange }: { dir: Dir; onChange: (d: Dir) => void }) {
  return (
    <div className="lc-seg" role="group" aria-label="Export or import">
      {(['Export', 'Import'] as Dir[]).map((d) => <button key={d} type="button" aria-pressed={dir === d} onClick={() => dir !== d && onChange(d)}>{DIR[d]}</button>)}
    </div>
  )
}
export const OwnPill = ({ own }: { own: boolean }) => <span className={`inline-block whitespace-nowrap rounded-badge px-2.5 py-0.5 text-[12px] font-semibold ${own ? 'bg-infs text-inf' : 'bg-surface-head text-text-2'}`}>{own ? 'Own rate' : 'Standard'}</span>
export const NoItem = () => <span className="mt-1 inline-block rounded-badge bg-was px-2 py-px text-[12px] font-semibold text-wa" title="Add an Invoice item with the same name and it is linked by itself">Not linked to an item yet</span>
export const Say = ({ bad, children }: { bad?: boolean; children: ReactNode }) => <p role={bad ? 'alert' : 'status'} className={`rounded-btn border px-3 py-2 text-[14px] ${bad ? 'border-danger/40 text-danger' : 'border-border text-text'}`}>{children}</p>
/** A phone-sized button in the look of the page */
export const Act = ({ children, onClick, main, disabled, why, id }: { children: ReactNode; onClick: () => unknown; main?: boolean; disabled?: boolean; why?: string; id?: string }) =>
  <Button type="button" variant={main ? 'primary' : 'secondary'} disabled={disabled} why={why} data-testid={id} onClick={onClick as never} className="lc-btn justify-center disabled:opacity-60">{children}</Button>
/** Phone width: the edit form is drawn once, as a table or as cards, so no field is in the page twice. */
export function usePhone(): boolean {
  const [on, setOn] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => { const m = window.matchMedia('(max-width: 767px)'); const f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return on
}
