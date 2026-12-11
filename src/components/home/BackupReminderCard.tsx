import { useState } from 'react'
import { Card } from '../ui/Card'
import { Button } from '../ui/Button'
import { fmtDate } from '../../lib/dates'

const KEY = 'rks.backup.checked'

/** S13 (Admin only): a monthly reminder to look at the database backups. It only remembers the last date it was ticked on this browser. */
export function BackupReminderCard() {
  const [last, setLast] = useState<string | null>(() => localStorage.getItem(KEY))
  const days = last ? Math.floor((Date.now() - new Date(last).getTime()) / 86400000) : null
  const due = days === null || days >= 30
  return (
    <Card className="p-4">
      <div className="text-xs font-medium text-mut">Backups</div>
      <div className={`my-1.5 text-sm font-semibold ${due ? 'text-wa' : 'text-heading'}`}>{due ? 'Check the backups this month' : 'Checked recently'}</div>
      <div className="text-xs text-mut">{last ? `Last marked checked ${fmtDate(last)}` : 'Never marked as checked here'}. Open the database dashboard, Backups, and confirm the latest daily backup exists.</div>
      <div className="mt-2"><Button size="sm" variant="secondary" onClick={() => { const d = new Date().toISOString(); localStorage.setItem(KEY, d); setLast(d) }}>Mark as checked today</Button></div>
    </Card>
  )
}
