import { Lock } from 'lucide-react'
import { Card } from '../ui/Card'

/** The Admin only page staff see in place of Users and Roles (spec 5, rows 36, 40, 43 staff frame). */
export function AdminLock({ title = 'Users and Roles', what = 'who can see and do what' }: { title?: string; what?: string }) {
  return (
    <Card className="mx-auto mt-10 flex max-w-md flex-col items-center gap-2 p-8 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-muted"><Lock size={18} /></span>
      <p className="text-base font-semibold text-heading">{title} is Admin only</p>
      <p className="text-sm text-muted">Only an Admin can change {what}. Ask an Admin if you need something changed.</p>
    </Card>
  )
}
