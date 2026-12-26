import { useState } from 'react'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'

/** A payment the database stopped, and the reason that lets it through (SQL 3302). The reason stays on the payment. Someone who may not give one sees why only. */
export function PayReason({ text, ask, isAdmin, onGo, onCancel }: { text: string; ask: '' | 'anyone' | 'admin'; isAdmin: boolean; onGo: (reason: string) => Promise<unknown>; onCancel: () => void }) {
  const [why, setWhy] = useState('')
  const may = ask === 'anyone' || (ask === 'admin' && isAdmin)
  return (
    <div role="alert" className="rounded-btn border border-amber-300 bg-amber-50 px-3 py-2.5 text-[13px] text-amber-900 dark:bg-surface-2 dark:text-amber-200" data-testid="pay-reason">
      <p className="font-medium">{text}</p>
      {may && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="min-w-[12rem] flex-1"><TextInput autoFocus value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} placeholder="Reason" aria-label="Reason" /></div>
          <Button size="sm" className="min-h-10 sm:min-h-0" disabled={why.trim().length < 4} why="Type the reason first" onClick={() => onGo(why)}>Record with this reason</Button>
          <Button size="sm" variant="ghost" className="min-h-10 sm:min-h-0" onClick={onCancel}>Cancel</Button>
        </div>
      )}
    </div>
  )
}
